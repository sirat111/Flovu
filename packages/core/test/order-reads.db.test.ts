import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  createOrder,
  readOrderDetail,
  readTodayOrders,
} from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedItem,
  seedMenuTree,
  seedOpeningHours,
  seedTenant,
  seedVariant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Kern-Leser der Bestelluebersicht (ADR 0016/0033, K3/K5):
//  - readTodayOrders(tx, 'open'|'done', now): Bestellungen des Geschaeftstags (Serveruhr +
//    Restaurant-Zeitzone). „open" nur offene Zustaende, „done" nur Endzustaende. Endzeit und
//    Grund-Code kommen aus dem JUENGSTEN Endereignis in order_events (nur lesen). Der eigene
//    Grund-Freitext (end_reason_note) steht NIE im Ergebnis.
//  - readOrderDetail(tx, orderId): die AKTUELLE Fassung mit Positionen (Artikelnummer, Notiz),
//    Kundendaten mit Adresse, Liefergebuehr mit Zonenname, Summen vom Server. Fremde und unbekannte
//    ID geben dasselbe typisierte `not_found`.
// Zwei Tenants: A sieht nie B — Liste und Einzelabruf per ID. Uhr/ID hereingereicht.

// Dienstag 2026-10-06, 12:00 Europe/Berlin → Geschaeftstag 2026-10-06 (im Fenster 11:00–22:00).
const TODAY_NOON = new Date('2026-10-06T10:00:00.000Z');
// Montag 2026-10-05, 12:00 Europe/Berlin → Geschaeftstag 2026-10-05 (Vortag).
const YESTERDAY_NOON = new Date('2026-10-05T10:00:00.000Z');
const deps = fixedDeps(TODAY_NOON);
const depsYesterday = fixedDeps(YESTERDAY_NOON);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000028';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const IN_ZONE = '99901';
const ADDRESS_IN_ZONE = {
  street: 'Musterstraße (erfunden)',
  house_number: '12',
  postal_code: IN_ZONE,
  city_district: 'Testviertel-Nord (erfunden)',
  floor: '2. OG (erfunden)',
} as const;
const SECRET_NOTE = 'Kunde war nicht da (erfunden)';

interface OrderableTenant {
  readonly tenant: SeededTenant;
  readonly itemId: string;
  readonly variantId: string;
  readonly zoneName: string;
}

describe('readTodayOrders / readOrderDetail — order overview read paths', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedTenantForOrders(label: string): Promise<OrderableTenant> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const { categoryId } = await seedMenuTree(migrator, tenant.id);
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza Salami (erfunden)',
      itemNumber: '23',
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, { priceCents: 795 });
    const zoneName = 'Testviertel-Nord (erfunden)';
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: zoneName,
      deliveryFeeCents: 200,
      minOrderCents: 0,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: IN_ZONE });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
    return { tenant, itemId, variantId, zoneName };
  }

  async function placePickup(
    t: OrderableTenant,
    opts: { readonly clock?: typeof deps; readonly note?: string } = {},
  ): Promise<string> {
    const r = await withTenant<CreateOrderResult>(t.tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          contact_name: 'Testkunde (erfunden)',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `rd-${randomUUID()}`,
          items: [
            {
              item_id: t.itemId,
              variant_id: t.variantId,
              quantity: 1,
              ...(opts.note !== undefined ? { note: opts.note } : {}),
            },
          ],
        },
        opts.clock ?? deps,
      ),
    );
    if (!r.ok) throw new Error(`setup pickup failed: ${r.error}`);
    return r.order_id;
  }

  async function placeDelivery(t: OrderableTenant, note?: string): Promise<string> {
    const r = await withTenant<CreateOrderResult>(t.tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          contact_name: 'Testkunde A (erfunden)',
          contact_phone: '+49 30 23125 017',
          channel: 'voice',
          actor: ANNAHME,
          idempotency_key: `rd-${randomUUID()}`,
          delivery_address: ADDRESS_IN_ZONE,
          items: [
            {
              item_id: t.itemId,
              variant_id: t.variantId,
              quantity: 2,
              ...(note !== undefined ? { note } : {}),
            },
          ],
        },
        deps,
      ),
    );
    if (!r.ok) throw new Error(`setup delivery failed: ${r.error}`);
    return r.order_id;
  }

  // Die DB stempelt `occurred_at` mit der echten Uhr; „erledigt heute" vergleicht genau diese Zeit.
  // Darum liest der Test die Endzeit des juengsten Endereignisses zurueck und uebergibt sie als `now`
  // (deterministisch, ohne `new Date()`).
  async function latestEndOccurredAt(tenantId: string, orderId: string): Promise<Date> {
    return runAsTenant(migrator, tenantId, async () => {
      const r = await migrator.query<{ occurred_at: Date | string }>(
        `select occurred_at from order_events
          where order_id = $1
            and type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')
          order by seq desc limit 1`,
        [orderId],
      );
      const at = r.rows[0]?.occurred_at;
      if (at === undefined) throw new Error('latestEndOccurredAt: kein Endereignis');
      return at instanceof Date ? at : new Date(at);
    });
  }

  it('open list shows only open-state orders of today, done list only end states', async () => {
    const t = await seedTenantForOrders('A-lists');
    const openId = await placePickup(t);
    const doneId = await placePickup(t);
    await withTenant(t.tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: doneId, role: 'annahme', actor: ANNAHME, to: 'handed_over' },
        deps,
      ),
    );

    const openList = (
      await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'open', TODAY_NOON))
    ).orders;
    // „erledigt heute" = Endereignis im heutigen Geschaeftstag (Decision C); mit der realen Endzeit
    // des Ereignisses als `now` gelesen (zurueckgelesen aus der DB).
    const endedAt = await latestEndOccurredAt(t.tenant.id, doneId);
    const doneList = (await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'done', endedAt)))
      .orders;
    const openIds = openList.map((o) => o.id);
    const doneIds = doneList.map((o) => o.id);
    expect(openIds).toContain(openId);
    expect(openIds).not.toContain(doneId);
    expect(doneIds).toContain(doneId);
    expect(doneIds).not.toContain(openId);
    // Jedes Element der erledigt-Liste traegt einen Endzustand und eine Endzeit.
    for (const o of doneList) {
      expect(['delivered', 'handed_over', 'ended_unpaid', 'cancelled']).toContain(o.status);
      expect(typeof o.ended_at).toBe('string');
    }
  });

  it("open list shows ALL open days with each order's business_date, oldest day first (Decision A)", async () => {
    const t = await seedTenantForOrders('A-days');
    const yesterdayOpenId = await placePickup(t, { clock: depsYesterday });
    const todayOpenId = await placePickup(t);

    const openList = (
      await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'open', TODAY_NOON))
    ).orders;
    const open = new Map(openList.map((o) => [o.id, o]));
    // Beide offenen Tage sind da; jeder Eintrag trägt seinen Geschäftstag.
    expect(open.has(todayOpenId)).toBe(true);
    expect(open.has(yesterdayOpenId)).toBe(true);
    expect(open.get(yesterdayOpenId)?.business_date).toBe('2026-10-05');
    expect(open.get(todayOpenId)?.business_date).toBe('2026-10-06');
    // Ältester Geschäftstag zuerst: der Vortag steht vor dem heutigen.
    const positions = openList.map((o) => o.id);
    expect(positions.indexOf(yesterdayOpenId)).toBeLessThan(positions.indexOf(todayOpenId));
  });

  it('done list takes end time and reason from the latest terminal event (owner cancels a delivered order)', async () => {
    const t = await seedTenantForOrders('A-latest');
    const orderId = await placeDelivery(t);
    await withTenant(t.tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: ANNAHME, to: 'delivered' },
        deps,
      ),
    );
    await withTenant(t.tenant.id, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'owner', actor: OWNER, reason: 'reklamation' },
        deps,
      ),
    );
    const endedAt = await latestEndOccurredAt(t.tenant.id, orderId);
    const doneList = (await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'done', endedAt)))
      .orders;
    const row = doneList.find((o) => o.id === orderId);
    expect(row).toBeDefined();
    // Status und Grund stammen aus dem juengsten Endereignis (cancelled/reklamation), nicht aus
    // dem frueheren order.delivered.
    expect(row?.status).toBe('cancelled');
    expect(row?.reason_code).toBe('reklamation');
    expect(typeof row?.ended_at).toBe('string');
  });

  it('never leaks the free-text end reason note into the done list or the detail', async () => {
    const t = await seedTenantForOrders('A-note');
    const orderId = await placePickup(t);
    await withTenant(t.tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          to: 'ended_unpaid',
          reason: 'sonstiges',
          note: SECRET_NOTE,
        },
        deps,
      ),
    );
    const endedAt = await latestEndOccurredAt(t.tenant.id, orderId);
    const doneList = (await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'done', endedAt)))
      .orders;
    expect(JSON.stringify(doneList)).not.toContain(SECRET_NOTE);
    const detail = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, orderId));
    expect(JSON.stringify(detail)).not.toContain(SECRET_NOTE);
  });

  it('detail shows the current revision with item number/note, address, zone name and server sums', async () => {
    const t = await seedTenantForOrders('A-detail');
    const orderId = await placeDelivery(t, 'ohne Zwiebeln (erfunden)');
    // Aendern: neue Fassung (revision 2) mit anderer Menge und Notiz.
    const amended = await withTenant(t.tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `rd-amn-${randomUUID()}`,
          items: [
            {
              item_id: t.itemId,
              variant_id: t.variantId,
              quantity: 3,
              note: 'extra scharf (erfunden)',
            },
          ],
        },
        deps,
      ),
    );
    expect(amended).toMatchObject({ ok: true, revision: 2, changed: true });

    const result = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, orderId));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const d = result.detail;
    expect(d.current_revision).toBe(2);
    // Positionen der aktuellen Fassung: Menge 3, neue Notiz, Artikelnummer eingefroren.
    expect(d.positions).toHaveLength(1);
    expect(d.positions[0]?.quantity).toBe(3);
    expect(d.positions[0]?.item_number).toBe('23');
    expect(d.positions[0]?.note).toBe('extra scharf (erfunden)');
    // Kundendaten mit Adresse.
    expect(d.customer?.address?.street).toBe(ADDRESS_IN_ZONE.street);
    expect(d.customer?.address?.floor).toBe(ADDRESS_IN_ZONE.floor);
    // Liefergebuehr mit Zonenname.
    expect(d.delivery?.zone_name).toBe(t.zoneName);
    expect(d.delivery?.fee_cents).toBe(200);
    // Summen vom Server: 3 × 795 = 2385 Warenwert, + 200 Gebuehr.
    expect(d.subtotal_cents).toBe(2385);
    expect(d.total_cents).toBe(2385 + 200);
  });

  it('unknown id and foreign id both return the same typed not_found', async () => {
    const a = await seedTenantForOrders('A-iso');
    const b = await seedTenantForOrders('B-iso');
    const bOrder = await placePickup(b);

    const unknown = await withTenant(a.tenant.id, (tx) => readOrderDetail(tx, randomUUID()));
    const foreign = await withTenant(a.tenant.id, (tx) => readOrderDetail(tx, bOrder));
    expect(unknown).toEqual({ ok: false, reason: 'not_found' });
    expect(foreign).toEqual({ ok: false, reason: 'not_found' });
  });

  it('two-tenant: A never sees B orders in the lists', async () => {
    const a = await seedTenantForOrders('A-list-iso');
    const b = await seedTenantForOrders('B-list-iso');
    const aOrder = await placePickup(a);
    const bOrder = await placePickup(b);
    const aOpen = (await withTenant(a.tenant.id, (tx) => readTodayOrders(tx, 'open', TODAY_NOON)))
      .orders;
    const ids = aOpen.map((o) => o.id);
    expect(ids).toContain(aOrder);
    expect(ids).not.toContain(bOrder);
  });

  it('Decision D: one broken order does not take down the list — it is marked incomplete', async () => {
    const t = await seedTenantForOrders('A-incomplete');
    const intactA = await placePickup(t);
    const intactB = await placePickup(t);
    // Inkonsistenter Beleg direkt: offene Lieferung ohne Kundendaten/Adresse.
    const brokenId = randomUUID();
    await runAsTenant(migrator, t.tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'delivery', 'received', '2026-10-06'::date, 'manual', 795, 795)`,
        [brokenId, t.tenant.id, brokenId],
      );
    });

    const page = await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'open', TODAY_NOON));
    const orderIds = page.orders.map((o) => o.id);
    // Die intakten Bestellungen sind vollständig da ...
    expect(orderIds).toContain(intactA);
    expect(orderIds).toContain(intactB);
    expect(orderIds).not.toContain(brokenId);
    // ... und der kaputte Beleg erscheint markiert, ohne Personendaten.
    const marked = page.incomplete.find((i) => i.id === brokenId);
    expect(marked?.problem).toBe('delivery_without_address');
    expect(marked?.order_number).toBe(brokenId);
    expect(JSON.stringify(page.incomplete)).not.toContain('contact');
  });

  it('truncated is true only when more than the (injected) limit is hit', async () => {
    const t = await seedTenantForOrders('A-trunc');
    await placePickup(t);
    await placePickup(t);
    const limited = await withTenant(t.tenant.id, (tx) =>
      readTodayOrders(tx, 'open', TODAY_NOON, 1),
    );
    expect(limited.orders).toHaveLength(1);
    expect(limited.truncated).toBe(true);
    const full = await withTenant(t.tenant.id, (tx) => readTodayOrders(tx, 'open', TODAY_NOON, 2));
    expect(full.orders).toHaveLength(2);
    expect(full.truncated).toBe(false);
  });
});
