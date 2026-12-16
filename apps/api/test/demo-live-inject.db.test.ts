import { readCallbackTickets, readLiveState, readTodayOrders } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { demoTenantId, injectCallbackTicket, injectVoiceOrder } from '../demo/demo-live-inject.js';
import { runSeed } from '../seed/run-seed.js';

// Ein Anruf auf Knopfdruck fuer Vorfuehrung und Ende-zu-Ende-Tests: eine nicht quittierte KI-Bestellung oder ein
// Rueckruf-Zettel im Testrestaurant, ueber die echten Kern-Befehle und ohne etwas zurueckzusetzen. Erfundene Daten.

const NOW = new Date('2026-10-13T10:00:00.000Z');
const deps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

describe('demo injection into the running server', () => {
  let migrator: DbClient;
  let tenantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantId = (await runSeed(migrator, deps)).tenantId;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const state = () => withTenant(tenantId, (tx) => readLiveState(tx, NOW));

  it('adds a ringing voice order on top of the existing ones, as often as asked', async () => {
    const openOrders = () => withTenant(tenantId, (tx) => readTodayOrders(tx, 'open', NOW));
    const before = await state();
    const ordersBefore = (await openOrders()).orders;
    const first = await injectVoiceOrder(deps, tenantId);
    const second = await injectVoiceOrder(deps, tenantId);
    if (!first.ok || !second.ok) throw new Error('Testaufbau: Bestellung abgelehnt');
    expect(second.order_id).not.toBe(first.order_id);

    const after = await state();
    expect(after.ringing_count).toBe(before.ringing_count + 2);
    expect(after.orders_revision).not.toBe(before.orders_revision);
    expect(after.callbacks_revision).toBe(before.callbacks_revision);

    const orders = (await openOrders()).orders;
    expect(orders).toHaveLength(ordersBefore.length + 2);
    const listed = orders.find((order) => order.id === first.order_id);
    expect(listed).toMatchObject({ channel: 'voice', acknowledged: false });
    expect(listed?.contact_name).toMatch(/erfunden/);

    const events = await withTenant(tenantId, (tx) =>
      tx.execute<{ type: string; actor: string }>(
        sql`select type, actor from order_events where order_id = ${first.order_id} order by seq`,
      ),
    );
    expect(events.rows).toEqual([{ type: 'order.created', actor: 'voice' }]);
  });

  it('adds an open callback ticket with an invented number and name', async () => {
    const before = await state();
    const injected = await injectCallbackTicket(deps, tenantId);
    if (!injected.ok) throw new Error('Testaufbau: Zettel abgelehnt');

    const after = await state();
    expect(after.open_callback_ids[0]).toBe(injected.ticket_id);
    expect(after.open_callback_count).toBe(before.open_callback_count + 1);
    expect(after.orders_revision).toBe(before.orders_revision);
    const list = await withTenant(tenantId, (tx) => readCallbackTickets(tx, NOW));
    const ticket = list.open.find((entry) => entry.ticket_id === injected.ticket_id);
    expect(ticket?.callback_phone).toMatch(/^\+49 30 23125 \d{3}$/);
    expect(ticket?.draft?.contact_name).toMatch(/erfunden/);
  });

  it('finds the demo restaurant by itself, and none if it is missing or not the only one', async () => {
    const other = (await seedTenant(migrator)).id;
    const again = (await runSeed(migrator, deps)).tenantId;
    expect(await demoTenantId(() => Promise.resolve([other, tenantId]))).toBe(tenantId);
    expect(await demoTenantId(() => Promise.resolve([other]))).toBeUndefined();
    expect(await demoTenantId(() => Promise.resolve([tenantId, again]))).toBeUndefined();
  });

  it('refuses a restaurant without a menu by code', async () => {
    const empty = (await seedTenant(migrator)).id;
    expect(await injectVoiceOrder(deps, empty)).toEqual({ ok: false, error: 'no_dish' });
  });

  it.each([
    ['a database that is not for tests', 'PGDATABASE', 'flovu_betrieb'],
    ['a database on another machine', 'PGHOST', 'db.flovu.test'],
  ])('writes nothing into %s', async (_label, name, value) => {
    const before = await state();
    vi.stubEnv(name, value);
    const refused = { ok: false, error: 'not_a_test_database' };
    expect(await injectVoiceOrder(deps, tenantId)).toEqual(refused);
    expect(await injectCallbackTicket(deps, tenantId)).toEqual(refused);
    expect(await state()).toEqual(before);
  });
});
