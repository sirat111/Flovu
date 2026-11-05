import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// CHECK-Invarianten der Zeit einer Bestellung und der Zeiteinstellungen je Restaurant (ADR 0019, FA-05): eine
// Dauer oder eine Wunschzeit, nie beides, und das Merkmal Vorbestellung haengt an der Wunschzeit. Der Boden haelt
// auch dann, wenn ein Kern-Befehl irrt (23514 = check_violation). Erfundene Testdaten.

function constraintOf(e: unknown): string {
  if (typeof e !== 'object' || e === null) return '?';
  const code = 'code' in e && typeof e.code === 'string' ? e.code : '?';
  const constraint = 'constraint' in e && typeof e.constraint === 'string' ? e.constraint : '?';
  return `${code}:${constraint}`;
}

describe('the time of an order at the bottom of the database', () => {
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Zeitpruefung (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(columns: {
    readonly isPreorder?: boolean;
    readonly confirmedMinutes?: number | null;
    readonly requestedTime?: string | null;
  }): Promise<string | undefined> {
    return runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision, business_date, channel,
            subtotal_cents, total_cents, is_preorder, confirmed_minutes, requested_time)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 795, 795, $4, $5, $6)`,
        [
          randomUUID(),
          tenant.id,
          `zeit-${randomUUID()}`,
          columns.isPreorder ?? false,
          columns.confirmedMinutes ?? null,
          columns.requestedTime ?? null,
        ],
      ),
    ).then(() => undefined, constraintOf);
  }

  async function updateTenant(set: string): Promise<string | undefined> {
    return runAsTenant(migrator, tenant.id, () =>
      migrator.query(`update tenants set ${set} where id = $1`, [tenant.id]),
    ).then(() => undefined, constraintOf);
  }

  it('accepts an order without a time, with a duration and with a requested time', async () => {
    expect(await insertOrder({})).toBeUndefined();
    expect(await insertOrder({ confirmedMinutes: 45 })).toBeUndefined();
    expect(
      await insertOrder({ isPreorder: true, requestedTime: '2026-10-07T17:00:00.000Z' }),
    ).toBeUndefined();
  });

  it('rejects a duration of zero', async () => {
    expect(await insertOrder({ confirmedMinutes: 0 })).toBe('23514:orders_confirmed_minutes_ck');
  });

  it('rejects the mark without a requested time and the other way round', async () => {
    expect(await insertOrder({ isPreorder: true })).toBe('23514:orders_preorder_requested_ck');
    expect(await insertOrder({ requestedTime: '2026-10-07T17:00:00.000Z' })).toBe(
      '23514:orders_preorder_requested_ck',
    );
  });

  it('rejects a duration together with a requested time', async () => {
    expect(
      await insertOrder({
        isPreorder: true,
        confirmedMinutes: 45,
        requestedTime: '2026-10-07T17:00:00.000Z',
      }),
    ).toBe('23514:orders_time_exclusive_ck');
  });

  it('sets the defaults of FA-05 for a new restaurant', async () => {
    const res = await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `select delivery_time_step_minutes, delivery_time_max_minutes,
                pickup_time_step_minutes, pickup_time_max_minutes, pickup_time_minutes,
                preorder_highlight_minutes
           from tenants where id = $1`,
        [tenant.id],
      ),
    );
    expect(res.rows[0]).toEqual({
      delivery_time_step_minutes: 15,
      delivery_time_max_minutes: 120,
      pickup_time_step_minutes: 10,
      pickup_time_max_minutes: 60,
      pickup_time_minutes: 20,
      preorder_highlight_minutes: 30,
    });
  });

  it.each([
    ['delivery_time_step_minutes = 0', 'tenants_delivery_time_raster_ck'],
    ['delivery_time_max_minutes = 10', 'tenants_delivery_time_raster_ck'],
    ['pickup_time_step_minutes = -5', 'tenants_pickup_time_raster_ck'],
    ['pickup_time_max_minutes = 5', 'tenants_pickup_time_raster_ck'],
    ['pickup_time_minutes = 0', 'tenants_pickup_time_minutes_ck'],
    ['preorder_highlight_minutes = -1', 'tenants_preorder_highlight_ck'],
  ])('rejects the setting %s', async (set, constraint) => {
    expect(await updateTenant(set)).toBe(`23514:${constraint}`);
  });

  it('accepts a raster of its own and no highlight window at all', async () => {
    expect(
      await updateTenant(
        'delivery_time_step_minutes = 20, delivery_time_max_minutes = 90, preorder_highlight_minutes = 0',
      ),
    ).toBeUndefined();
  });
});
