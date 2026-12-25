import { randomBytes, randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import {
  OwnerLogResponseSchema,
  OwnerOrderViewSchema,
  type OwnerLogResponse,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Bestellungen im Protokoll des Inhabers ueber die Routen: Storno mit Grund und Person und ein Gesamtpreis von Hand
// stehen im Bereich „Bestellungen“ und im Abschnitt der Annahme; eine gewoehnliche Anlage nicht. Eine Zeile traegt
// nur ID und Nummer der Bestellung, nie Kundendaten. `GET /owner-log/orders/:id` zeigt die Bestellung nur zum Lesen:
// Detail und Verlauf wie in der Annahme, je Schritt die Person. Nur der Inhaber, nur das eigene Restaurant; fremd,
// unbekannt und ungueltig sind dasselbe 404 ohne Inhalt. Erfundene Testdaten.

const NOW = new Date('2026-10-16T17:30:00.000Z');
const CONTACT_NAME = 'Protokoll Kundin Storno (erfunden)';
const CONTACT_PHONE = '+49 30 23125 419';
const POSTAL = '99P10';
const STREET = 'Probeweg Protokoll (erfunden)';
const HOUSE = '7P';
const ORDER_NOTE = 'Bitte zweimal klingeln (erfunden)';
const ITEM_NOTE = 'Ohne Oliven bitte (erfunden)';
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

type App = ReturnType<typeof buildApp>;

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('orders in the owner log', () => {
  let migrator: DbClient;
  let app: App;
  const logLines: string[] = [];
  let ownerA: SessionFixture;
  let annahmeA: SessionFixture;
  let ownerB: SessionFixture;
  let cancelledA: string;
  let manualA: string;
  let plainA: string;
  let orderB: string;
  let deliveryA: string;
  let numberOf: Map<string, string>;

  async function rename(session: SessionFixture, name: string): Promise<void> {
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(`update users set display_name = $1 where id = $2`, [
        name,
        session.userId,
      ]);
    });
  }

  function get(url: string, cookie?: string) {
    return app.inject({
      method: 'GET',
      url,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
    });
  }

  async function log(url: string, cookie = ownerA.cookie): Promise<OwnerLogResponse> {
    const res = await get(url, cookie);
    expect(res.statusCode).toBe(200);
    return OwnerLogResponseSchema.parse(res.json());
  }

  async function create(
    session: SessionFixture,
    item: { itemId: string; variantId: string },
    extra: Record<string, unknown> = {},
  ): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: session.cookie },
      payload: {
        order_type: 'pickup',
        idempotency_key: `owner-log-orders-${randomUUID()}`,
        contact_name: CONTACT_NAME,
        contact_phone: CONTACT_PHONE,
        items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
        ...extra,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json<{ order_id: string }>().order_id;
  }

  async function cancel(session: SessionFixture, orderId: string): Promise<void> {
    const res = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/cancel`,
      headers: { cookie: session.cookie },
      payload: { reason: 'kunde_abgesagt' },
    });
    expect(res.statusCode).toBe(200);
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    annahmeA = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: ownerA.tenant,
      now: NOW,
    });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    await rename(ownerA, 'Sven (erfunden)');
    await rename(annahmeA, 'Jana (erfunden)');
    await rename(ownerB, 'Fremder Inhaber (erfunden)');
    const treeA = await seedMenuTree(migrator, ownerA.tenantId);
    const itemA = await seedOrderableItem(migrator, ownerA.tenantId, treeA.categoryId, {
      name: 'Pizza Salami (erfunden)',
    });
    const treeB = await seedMenuTree(migrator, ownerB.tenantId);
    const itemB = await seedOrderableItem(migrator, ownerB.tenantId, treeB.categoryId, {
      name: 'Fremde Pizza (erfunden)',
    });

    app = buildApp({ deps, log: collectingLog(logLines) });

    plainA = await create(annahmeA, itemA);
    cancelledA = await create(annahmeA, itemA);
    await cancel(annahmeA, cancelledA);
    manualA = await create(annahmeA, itemA, { manual_total_cents: 1000 });
    orderB = await create(ownerB, itemB);
    await cancel(ownerB, orderB);

    // Eine Lieferung mit Adresse, Notiz und Positionsnotiz: nichts davon darf beim Lesen ins Log.
    await seedDeliveryZone(migrator, ownerA.tenantId, {
      name: 'Zone Protokoll (erfunden)',
      postalCode: POSTAL,
      deliveryFeeCents: 0,
      minOrderCents: 0,
    });
    const delivery = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: annahmeA.cookie },
      payload: {
        order_type: 'delivery',
        idempotency_key: `owner-log-orders-${randomUUID()}`,
        contact_name: CONTACT_NAME,
        contact_phone: CONTACT_PHONE,
        note: ORDER_NOTE,
        delivery_address: { street: STREET, house_number: HOUSE, postal_code: POSTAL },
        items: [
          { item_id: itemA.itemId, variant_id: itemA.variantId, quantity: 1, note: ITEM_NOTE },
        ],
      },
    });
    expect(delivery.statusCode).toBe(201);
    deliveryA = delivery.json<{ order_id: string }>().order_id;

    numberOf = await runAsTenant(migrator, ownerA.tenantId, async () => {
      const res = await migrator.query<{ id: string; order_number: string }>(
        `select id, order_number from orders where tenant_id = $1`,
        [ownerA.tenantId],
      );
      return new Map(res.rows.map((r) => [r.id, r.order_number]));
    });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  it('shows the cancellation with reason and person and the price set by hand, not a plain order', async () => {
    const page = await log('/api/owner-log?area=orders');

    expect(page.entries.map((e) => e.change)).toEqual([
      {
        type: 'order.created',
        order: { id: manualA, number: numberOf.get(manualA) },
        manual_total: true,
        combos: [],
      },
      {
        type: 'order.cancelled',
        order: { id: cancelledA, number: numberOf.get(cancelledA) },
        reason: 'kunde_abgesagt',
      },
    ]);
    expect(page.entries.every((e) => e.area === 'orders')).toBe(true);
    expect(page.entries.map((e) => e.actor)).toEqual([
      { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
      { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    ]);
    // Die Zeilen sind oben vollstaendig verglichen; dazu kein Feld fuer Betrag oder Kundendaten. Ziffernfolgen werden
    // nicht gesucht, sie koennten zufaellig in einer UUID stehen.
    const text = JSON.stringify(page);
    for (const forbidden of [CONTACT_NAME, CONTACT_PHONE, plainA, orderB, deliveryA]) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).not.toMatch(/"(\w*_cents|total|contact_\w+|note)"\s*:/);
  });

  it('shows them to the overview section of the annahme and with all areas', async () => {
    const annahme = await log('/api/owner-log?role=annahme&limit=3');
    expect(annahme.entries.map((e) => e.change.type)).toEqual(['order.created', 'order.cancelled']);
    const all = await log('/api/owner-log');
    expect(all.entries.map((e) => e.change.type)).toEqual(['order.created', 'order.cancelled']);
    expect((await log('/api/owner-log?area=menu')).entries).toEqual([]);
  });

  it('opens the order only to read: detail with sum from the server, a name only at the cancellation', async () => {
    const res = await get(`/api/owner-log/orders/${cancelledA}`, ownerA.cookie);
    expect(res.statusCode).toBe(200);
    const view = OwnerOrderViewSchema.parse(res.json());

    expect(view.order.id).toBe(cancelledA);
    expect(view.order.order_number).toBe(numberOf.get(cancelledA));
    expect(view.order.status).toBe('cancelled');
    expect(view.order.reason_code).toBe('kunde_abgesagt');
    expect(view.order.positions.map((p) => [p.item_name, p.quantity])).toEqual([
      ['Pizza Salami (erfunden)', 2],
    ]);
    expect(view.order.total_cents).toBe(view.order.subtotal_cents);
    expect(view.history.entries.map((e) => [e.step.type, e.actor.name, e.actor.role])).toEqual([
      ['order.created', null, 'annahme'],
      ['order.cancelled', 'Jana (erfunden)', 'annahme'],
    ]);
    expect(res.body).not.toContain(annahmeA.userId);

    const manual = OwnerOrderViewSchema.parse(
      (await get(`/api/owner-log/orders/${manualA}`, ownerA.cookie)).json(),
    );
    expect(manual.order.total_cents).toBe(1000);
    expect(manual.order.manual_total).not.toBeNull();
    expect(manual.history.entries.map((e) => e.actor.name)).toEqual(['Jana (erfunden)']);
  });

  it('two-tenant: a foreign, unknown or invalid order is the same 404 without content', async () => {
    for (const id of [orderB, randomUUID(), 'keine-id']) {
      const res = await get(`/api/owner-log/orders/${id}`, ownerA.cookie);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    }
    const own = await get(`/api/owner-log/orders/${orderB}`, ownerB.cookie);
    expect(own.statusCode).toBe(200);
    const asB = await log('/api/owner-log', ownerB.cookie);
    expect(asB.entries.map((e) => e.change)).toEqual([
      expect.objectContaining({
        type: 'order.cancelled',
        order: expect.objectContaining({ id: orderB }),
      }),
    ]);
    expect(JSON.stringify(asB)).not.toContain(cancelledA);
  });

  it('answers 403 for the annahme role and 401 without a session', async () => {
    expect((await get(`/api/owner-log/orders/${cancelledA}`, annahmeA.cookie)).statusCode).toBe(
      403,
    );
    expect((await get(`/api/owner-log/orders/${cancelledA}`)).statusCode).toBe(401);
  });

  it('logs no customer data, no address, no note and no name while reading', async () => {
    logLines.length = 0;
    await log('/api/owner-log');
    await get(`/api/owner-log/orders/${cancelledA}`, ownerA.cookie);
    const delivery = await get(`/api/owner-log/orders/${deliveryA}`, ownerA.cookie);
    expect(delivery.statusCode).toBe(200);
    // Die Lese-Ansicht zeigt die Lieferung wie das Detail der Annahme.
    expect(delivery.body).toContain(STREET);
    expect(delivery.body).toContain(ITEM_NOTE);
    const scanned = logLines
      .map((line) => line.replace(/"responseTime":[0-9.e+-]+/g, ''))
      .join('\n');
    for (const forbidden of [
      CONTACT_NAME,
      CONTACT_PHONE,
      STREET,
      HOUSE,
      POSTAL,
      ORDER_NOTE,
      ITEM_NOTE,
      'Jana',
      'Sven',
      'Pizza',
    ]) {
      expect(scanned).not.toContain(forbidden);
    }
  });

  it('answers 200 without a name when the price set by hand of the creation cannot be read', async () => {
    const orderId = randomUUID();
    await runAsTenant(migrator, ownerA.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, '0777', 'pickup', 'received', '2026-10-16'::date, 'manual', 0, 0)`,
        [orderId, ownerA.tenantId],
      );
      // `manual_total: true` ohne berechnete Summe.
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor)
         values ($1, 1, $2, 'order.created', '{"channel":"manual","manual_total":true}'::jsonb, $3)`,
        [ownerA.tenantId, orderId, annahmeA.actor],
      );
    });
    logLines.length = 0;

    const res = await get(`/api/owner-log/orders/${orderId}`, ownerA.cookie);

    expect(res.statusCode).toBe(200);
    const view = OwnerOrderViewSchema.parse(res.json());
    expect(view.history.entries.map((e) => [e.step.type, e.actor])).toEqual([
      ['order.created', { kind: 'staff', name: null, role: 'annahme' }],
    ]);
    const degraded = logLines.filter((line) => line.includes('history entry degraded'));
    expect(degraded).toHaveLength(1);
    expect(degraded[0]).toContain(ownerA.tenantId);
    expect(degraded[0]).toContain('"field":"manual_total"');
    expect(degraded.join(' ')).not.toContain('Jana');
  });
});
