import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  clockAt,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// `POST /api/orders` mit `waive_minimum_order` (FA-05 Ausnahme 4b): Die Annahme legt eine Lieferung
// unter dem Mindestbestellwert an. Das Feld laeuft durch den Body; der Akteur kommt nur aus der
// Sitzung, nie aus dem Body. Bei Abholung ist das Feld ein Fremdfeld (400).

const CONTACT_NAME = 'Erika Beispiel (erfunden)';
const CONTACT_PHONE = '+49 30 23125 002';
const STREET = 'Erfundene Gasse';

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return { level: 'info', stream: { write: (line: string) => void lines.push(line) } };
}

describe('POST /api/orders — waiving the minimum order value', () => {
  let migrator: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Ausnahme Route A', TUESDAY_NOON_BERLIN);
    b = await seedPreviewFixture(migrator, 'Ausnahme Route B', TUESDAY_NOON_BERLIN);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine kleine Pizza (795 Cent) liegt unter dem Mindestbestellwert der Zone Mitte (1500 Cent).
  function smallDelivery(f: PreviewFixture): Record<string, unknown> {
    return {
      order_type: 'delivery',
      idempotency_key: `api-waiver-${randomUUID()}`,
      items: [{ item_id: f.small.itemId, variant_id: f.small.variantId, quantity: 1 }],
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      delivery_address: { street: STREET, house_number: '1', postal_code: PREVIEW_POSTAL.centre },
    };
  }

  async function post(
    f: PreviewFixture,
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
        headers: { cookie: f.session.cookie },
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
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{
        order_id: string;
        actor: string;
        payload: Record<string, unknown>;
      }>(`select order_id, actor, payload from order_events where type = 'order.created'`);
      return res.rows;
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

  it('creates a delivery below the minimum with the waiver (201); the event actor is the session person', async () => {
    const res = await post(a, { ...smallDelivery(a), waive_minimum_order: true });
    expect(res.statusCode).toBe(201);
    const orderId = orderIdOf(res.json);

    const events = (await createdEvents(a)).filter((e) => e.order_id === orderId);
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toBe(a.session.actor);
    expect(events[0]?.payload).toMatchObject({ minimum_order_waived: true, min_order_cents: 1500 });
  });

  it('without the field rejects below_minimum_order with 409 and writes nothing', async () => {
    const before = await writeState(migrator, a.tenantId);
    const res = await post(a, smallDelivery(a));
    expect(res.statusCode).toBe(409);
    expect(res.json).toMatchObject({ ok: false, error: 'below_minimum_order' });
    expect(await writeState(migrator, a.tenantId)).toEqual(before);
  });

  it.each([
    ['actor', { actor: 'voice' }],
    ['channel', { channel: 'voice' }],
    ['min_order_cents', { min_order_cents: 0 }],
    ['delivery_zone_id', { delivery_zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000099' }],
  ])(
    'a body carrying %s next to the waiver is rejected with 400 and writes nothing',
    async (_l, extra) => {
      const before = await writeState(migrator, a.tenantId);
      const res = await post(a, { ...smallDelivery(a), waive_minimum_order: true, ...extra });
      expect(res.statusCode).toBe(400);
      expect(await writeState(migrator, a.tenantId)).toEqual(before);
    },
  );

  it('the field on a pickup is rejected with 400 and writes nothing', async () => {
    const before = await writeState(migrator, a.tenantId);
    const res = await post(a, {
      order_type: 'pickup',
      idempotency_key: `api-waiver-${randomUUID()}`,
      items: [{ item_id: a.small.itemId, variant_id: a.small.variantId, quantity: 1 }],
      waive_minimum_order: true,
    });
    expect(res.statusCode).toBe(400);
    expect(await writeState(migrator, a.tenantId)).toEqual(before);
  });

  it('two tenants: a session of A cannot order items of B even with the waiver; B stays untouched', async () => {
    const bBefore = await writeState(migrator, b.tenantId);
    const res = await post(a, { ...smallDelivery(b), waive_minimum_order: true });
    expect(res.statusCode).toBe(404);
    expect(await writeState(migrator, b.tenantId)).toEqual(bBefore);

    const atB = await post(b, { ...smallDelivery(b), waive_minimum_order: true });
    expect(atB.statusCode).toBe(201);
    const orderId = orderIdOf(atB.json);
    expect((await createdEvents(a)).some((e) => e.order_id === orderId)).toBe(false);
    const atBEvents = (await createdEvents(b)).filter((e) => e.order_id === orderId);
    expect(atBEvents.map((e) => e.actor)).toEqual([b.session.actor]);
  });

  it('logs neither the contact data nor the address of a waived order', async () => {
    const lines: string[] = [];
    const res = await post(a, { ...smallDelivery(a), waive_minimum_order: true }, lines);
    expect(res.statusCode).toBe(201);
    expect(lines.length).toBeGreaterThan(0);
    const logged = lines.join('\n');
    for (const personal of [CONTACT_NAME, CONTACT_PHONE, STREET]) {
      expect(logged).not.toContain(personal);
    }
  });
});
