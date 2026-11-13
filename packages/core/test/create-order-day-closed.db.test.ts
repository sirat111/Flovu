import { closeBusinessDay, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { orderTableCounts } from './helpers/quote-fixture.js';

// Ein abgeschlossener Geschaeftstag nimmt keine Bestellung mehr an (Q50, FA-16): Seine Zahlen stehen fest.
// Massgeblich ist der Geschaeftstag der Bestellung (Tagesgrenze 04:00, bei einer Vorbestellung der Tag der
// Wunschzeit), nicht der Kalendertag.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000911';
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000912';
const OWNER = `user:${OWNER_UUID}`;

// Europe/Berlin im November (UTC+1). Samstag 2026-11-07, Sonntag 2026-11-08.
const SATURDAY = '2026-11-07';
const SUNDAY = '2026-11-08';
const SAT_EVENING = new Date('2026-11-07T21:00:00.000Z'); // Sa 22:00, Geschaeftstag Samstag
const SUN_AFTER_MIDNIGHT = new Date('2026-11-07T23:30:00.000Z'); // So 00:30, noch Geschaeftstag Samstag
const SUN_AFTER_CUTOFF = new Date('2026-11-08T03:30:00.000Z'); // So 04:30, Geschaeftstag Sonntag
const SUN_NOON = new Date('2026-11-08T11:00:00.000Z'); // So 12:00, Geschaeftstag Sonntag

interface Fixture {
  readonly tenantId: string;
  readonly categoryId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('createOrder and a closed business day', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Tag ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1200,
    });
    return { tenantId: tenant.id, categoryId: tree.categoryId, itemId, variantId };
  }

  function input(f: Fixture, extra: object): CreateOrderInput {
    // Die Form je Fall (Sofort- oder Vorbestellung) bestimmt der einzelne Test.
    const raw: unknown = {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `day-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      ...extra,
    };
    return raw as CreateOrderInput;
  }

  const create = (f: Fixture, now: Date, extra: object = {}) =>
    withTenant(f.tenantId, (tx) => createOrder(tx, input(f, extra), fixedDeps(now)));

  const close = (f: Fixture, businessDate: string, now: Date) =>
    withTenant(f.tenantId, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: businessDate, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        fixedDeps(now),
      ),
    );

  async function businessDateOf(f: Fixture, orderId: string): Promise<string | undefined> {
    const res = await runAsTenant(reader, f.tenantId, () =>
      reader.query<{ business_date: string }>(
        `select business_date::text as business_date from orders where id = $1`,
        [orderId],
      ),
    );
    return res.rows[0]?.business_date;
  }

  it('rejects an order for the closed day with day_closed and writes nothing, no event', async () => {
    const f = await seedFixture('zu');
    expect(await close(f, SATURDAY, SAT_EVENING)).toMatchObject({ ok: true, changed: true });
    const before = await orderTableCounts(migrator, f.tenantId);

    expect(await create(f, SUN_AFTER_MIDNIGHT)).toEqual({ ok: false, error: 'day_closed' });

    // Auch keine Bestellnummer verbraucht: der Zaehler bleibt unberuehrt.
    expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
  });

  it('says day_closed before anything about the positions: an item that is sold out changes nothing', async () => {
    const f = await seedFixture('aus');
    const soldOut = await seedOrderableItem(migrator, f.tenantId, f.categoryId, {
      name: 'Pizza Ausverkauft (erfunden)',
      available: false,
    });
    const items = [{ item_id: soldOut.itemId, variant_id: soldOut.variantId, quantity: 1 }];
    expect(await create(f, SAT_EVENING, { items })).toEqual({
      ok: false,
      error: 'item_unavailable',
    });
    expect(await close(f, SATURDAY, SAT_EVENING)).toMatchObject({ ok: true });

    expect(await create(f, SUN_AFTER_MIDNIGHT, { items })).toEqual({
      ok: false,
      error: 'day_closed',
    });
  });

  it('accepts an order on the same calendar day once the next business day has begun', async () => {
    const f = await seedFixture('Grenze');
    expect(await close(f, SATURDAY, SAT_EVENING)).toMatchObject({ ok: true });

    // Sonntag 00:30 gehoert noch zum abgeschlossenen Samstag, Sonntag 04:30 schon zum Sonntag.
    expect(await create(f, SUN_AFTER_MIDNIGHT)).toEqual({ ok: false, error: 'day_closed' });
    const result = await create(f, SUN_AFTER_CUTOFF);
    expect(result).toMatchObject({ ok: true, status: 'received' });
    if (!result.ok) return;
    expect(await businessDateOf(f, result.order_id)).toBe(SUNDAY);
  });

  it('rejects a pre-order whose requested time lies in the closed day, and accepts one for the next day', async () => {
    const f = await seedFixture('Vor');
    // Der Inhaber schliesst den laufenden Sonntag schon mittags.
    expect(await close(f, SUNDAY, SUN_NOON)).toMatchObject({ ok: true });

    expect(await create(f, SUN_NOON, { requested_time: { date: SUNDAY, time: '20:00' } })).toEqual({
      ok: false,
      error: 'day_closed',
    });
    // Montag 00:30 liegt noch im Geschaeftstag Sonntag.
    expect(
      await create(f, SUN_NOON, { requested_time: { date: '2026-11-09', time: '00:30' } }),
    ).toEqual({ ok: false, error: 'day_closed' });
    const monday = await create(f, SUN_NOON, {
      requested_time: { date: '2026-11-09', time: '19:00' },
    });
    expect(monday).toMatchObject({ ok: true });
  });

  it('still answers a replay of an order that was created before the day was closed', async () => {
    const f = await seedFixture('Replay');
    const key = `day-${randomUUID()}`;
    const first = await create(f, SAT_EVENING, { idempotency_key: key });
    if (!first.ok) throw new Error('test: expected a created order');
    // Abschluss unmittelbar als Zeile: Der Befehl liesse den Tag mit einer offenen Bestellung nicht zu.
    await runAsTenant(migrator, f.tenantId, () =>
      migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, $5)`,
        [randomUUID(), f.tenantId, SATURDAY, OWNER_UUID, SAT_EVENING],
      ),
    );

    const replay = await create(f, SUN_AFTER_MIDNIGHT, { idempotency_key: key });
    expect(replay).toMatchObject({ ok: true, order_id: first.order_id });
  });

  it('two-tenant: the closing of B rejects only orders of B, never one of A', async () => {
    const a = await seedFixture('A');
    const b = await seedFixture('B');
    expect(await close(b, SATURDAY, SAT_EVENING)).toMatchObject({ ok: true });

    const inA = await create(a, SUN_AFTER_MIDNIGHT);
    expect(inA).toMatchObject({ ok: true });
    if (!inA.ok) return;
    expect(await businessDateOf(a, inA.order_id)).toBe(SATURDAY);
    expect(await create(b, SUN_AFTER_MIDNIGHT)).toEqual({ ok: false, error: 'day_closed' });

    // B liest die Bestellung von A nicht, auch nicht ueber die Datenbankrolle.
    expect(await businessDateOf(b, inA.order_id)).toBeUndefined();
  });
});
