import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import {
  clockAt,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// `POST /api/orders` mit `manual_total_cents` (Q62, ADR 0046): Die Annahme und der Inhaber legen eine
// Bestellung mit einem gesetzten Gesamtpreis an. Das Feld laeuft durch den Body; der Akteur kommt nur
// aus der Sitzung, nie aus dem Body. Die Antwort bleibt dieselbe, der zahlbare Betrag steht in der
// Bestellung, das Ereignis traegt den berechneten Betrag dazu.

const CONTACT_NAME = 'Erika Beispiel (erfunden)';
const CONTACT_PHONE = '+49 30 23125 078';
const STREET = 'Erfundene Gasse';

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return { level: 'info', stream: { write: (line: string) => void lines.push(line) } };
}

describe('POST /api/orders — a manually set total', () => {
  let migrator: DbClient;
  // Nachlesen nur mit der Laufzeitrolle, damit RLS greift; gesaet wird als Eigentuemer.
  let reader: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;
  let ownerOfA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedPreviewFixture(migrator, 'Preis Route A', TUESDAY_NOON_BERLIN);
    b = await seedPreviewFixture(migrator, 'Preis Route B', TUESDAY_NOON_BERLIN);
    ownerOfA = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: a.session.tenant,
      now: TUESDAY_NOON_BERLIN,
    });
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Eine Pizza zu 1200 Cent.
  function pickup(f: PreviewFixture): Record<string, unknown> {
    return {
      order_type: 'pickup',
      idempotency_key: `api-manual-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
    };
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → berechnet 2650.
  function delivery(f: PreviewFixture): Record<string, unknown> {
    return {
      order_type: 'delivery',
      idempotency_key: `api-manual-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      delivery_address: { street: STREET, house_number: '1', postal_code: PREVIEW_POSTAL.centre },
    };
  }

  async function post(
    cookie: string,
    payload: Record<string, unknown>,
    lines?: string[],
  ): Promise<{ readonly statusCode: number; readonly json: unknown }> {
    const app = buildApp({
      deps: clockAt(TUESDAY_NOON_BERLIN),
      ...(lines === undefined ? {} : { log: collectingLog(lines) }),
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie },
        payload,
      });
      return { statusCode: res.statusCode, json: res.json() };
    } finally {
      await app.close();
    }
  }

  async function createdEvents(
    f: PreviewFixture,
  ): Promise<ReadonlyArray<{ order_id: string; actor: string; payload: Record<string, unknown> }>> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{
        order_id: string;
        actor: string;
        payload: Record<string, unknown>;
      }>(`select order_id, actor, payload from order_events where type = 'order.created'`);
      return res.rows;
    });
  }

  async function orderTotals(
    f: PreviewFixture,
    orderId: string,
  ): Promise<
    | {
        readonly subtotal_cents: number;
        readonly total_cents: number;
        readonly delivery_fee_cents: number | null;
        readonly manual_total_cents: number | null;
      }
    | undefined
  > {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{
        subtotal_cents: number;
        total_cents: number;
        delivery_fee_cents: number | null;
        manual_total_cents: number | null;
      }>(
        `select subtotal_cents::int as subtotal_cents, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents,
                manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  function orderIdOf(json: unknown): string {
    if (typeof json !== 'object' || json === null || !('order_id' in json)) {
      throw new Error('orderIdOf: Antwort ohne order_id');
    }
    const id = json.order_id;
    if (typeof id !== 'string') throw new Error('orderIdOf: order_id ist kein Text');
    return id;
  }

  it('a reception session creates a pickup with a set total (201); the actor is the session person', async () => {
    const res = await post(a.session.cookie, { ...pickup(a), manual_total_cents: 1000 });
    expect(res.statusCode).toBe(201);
    const orderId = orderIdOf(res.json);

    expect(await orderTotals(a, orderId)).toEqual({
      subtotal_cents: 1200,
      total_cents: 1000,
      delivery_fee_cents: null,
      manual_total_cents: 1000,
    });
    const events = (await createdEvents(a)).filter((e) => e.order_id === orderId);
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toBe(a.session.actor);
    expect(events[0]?.payload).toMatchObject({
      total_cents: 1000,
      manual_total: true,
      computed_total_cents: 1200,
    });
    expect(events[0]?.payload).not.toHaveProperty('role');
  });

  it('an owner session creates a delivery with a set total that includes the fee (201)', async () => {
    const res = await post(ownerOfA.cookie, { ...delivery(a), manual_total_cents: 2000 });
    expect(res.statusCode).toBe(201);
    const orderId = orderIdOf(res.json);

    expect(await orderTotals(a, orderId)).toEqual({
      subtotal_cents: 2400,
      total_cents: 2000,
      delivery_fee_cents: 250,
      manual_total_cents: 2000,
    });
    const events = (await createdEvents(a)).filter((e) => e.order_id === orderId);
    expect(events.map((e) => e.actor)).toEqual([ownerOfA.actor]);
    expect(events[0]?.payload).toMatchObject({
      total_cents: 2000,
      manual_total: true,
      computed_total_cents: 2650,
    });
  });

  it.each([
    ['actor', { actor: 'voice' }],
    ['channel', { channel: 'voice' }],
    ['computed_total_cents', { computed_total_cents: 1200 }],
    ['manual_total', { manual_total: true }],
  ])(
    'a body carrying %s next to the set total is rejected with 400 and writes nothing',
    async (_l, extra) => {
      const before = await writeState(migrator, a.tenantId);
      const res = await post(a.session.cookie, {
        ...pickup(a),
        manual_total_cents: 1000,
        ...extra,
      });
      expect(res.statusCode).toBe(400);
      expect(await writeState(migrator, a.tenantId)).toEqual(before);
    },
  );

  it.each([
    ['negative', -1],
    ['a fraction of a cent', 12.5],
    ['a euro string', '12,50'],
  ] as const)(
    'a set total that is %s is rejected with 400 and writes nothing',
    async (_l, amount) => {
      const before = await writeState(migrator, a.tenantId);
      const res = await post(a.session.cookie, { ...pickup(a), manual_total_cents: amount });
      expect(res.statusCode).toBe(400);
      expect(await writeState(migrator, a.tenantId)).toEqual(before);
    },
  );

  it('a set total over the order limit is rejected with 400 and its own code; nothing is written', async () => {
    const before = await writeState(migrator, a.tenantId);
    const res = await post(a.session.cookie, { ...pickup(a), manual_total_cents: 1_000_001 });
    expect(res.statusCode).toBe(400);
    expect(res.json).toMatchObject({ error: 'manual_total_exceeds_limit' });
    expect(await writeState(migrator, a.tenantId)).toEqual(before);
  });

  it('two tenants: a session of A cannot set a total on items of B; B stays untouched and A does not see B', async () => {
    const bBefore = await writeState(migrator, b.tenantId);
    const res = await post(a.session.cookie, { ...pickup(b), manual_total_cents: 1000 });
    expect(res.statusCode).toBe(404);
    expect(await writeState(migrator, b.tenantId)).toEqual(bBefore);

    const atB = await post(b.session.cookie, { ...pickup(b), manual_total_cents: 900 });
    expect(atB.statusCode).toBe(201);
    const orderId = orderIdOf(atB.json);
    expect((await createdEvents(a)).some((e) => e.order_id === orderId)).toBe(false);
    expect(await orderTotals(a, orderId)).toBeUndefined();
    const atBEvents = (await createdEvents(b)).filter((e) => e.order_id === orderId);
    expect(atBEvents.map((e) => e.actor)).toEqual([b.session.actor]);
    expect(atBEvents[0]?.payload).toMatchObject({ total_cents: 900, manual_total: true });
  });

  it('logs neither the contact data, the address nor the price exception of an order with a set total', async () => {
    const lines: string[] = [];
    const res = await post(a.session.cookie, { ...delivery(a), manual_total_cents: 2000 }, lines);
    expect(res.statusCode).toBe(201);
    expect(lines.length).toBeGreaterThan(0);
    const logged = lines.join('\n');
    for (const personal of [CONTACT_NAME, CONTACT_PHONE, STREET]) {
      expect(logged).not.toContain(personal);
    }
    // Wer welchen Preis gesetzt hat, steht nur im Event-Log, nicht im Betriebslog.
    expect(logged).not.toContain('manual_total');
    expect(logged).not.toContain('computed_total');
  });
});
