import { advanceOrder, eraseCustomerData, runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import {
  orderInput,
  placeOrder,
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
  STAFF,
} from './helpers/printing-fixture.js';

// Die Ereignisse des Loeschwegs (`customer_data.erased`, `consent.revoked`, ADR 0066 Abschnitt 4) laufen wie jedes
// Ereignis ueber den Verteiler an die Module des Servers. Kein Modul reagiert auf sie: Das Druck-Modul legt keinen
// Auftrag an, kein Handler scheitert, und die Zustellung ist als erledigt gebucht. Der Durchlauf bleibt ueber
// `listTenants` im eigenen, frischen Tenant; gelesen wird als `fluvo_app` unter RLS.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000129';

describe('erasure events reach the modules of the server without effect', () => {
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

  async function pass(tenantId: string) {
    return runDispatchPass(createModuleRegistry(), {
      now: () => T0,
      listTenants: () => Promise.resolve([tenantId]),
    });
  }

  type OutboxRow = { type: string; status: string; attempts: number };

  async function erasureOutbox(tenantId: string): Promise<readonly OutboxRow[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<OutboxRow>(
        `select e.type, d.status, d.attempts
           from event_dispatch d
           join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
          where e.type in ('customer_data.erased', 'consent.revoked')
          order by e.type`,
      );
      return res.rows;
    });
  }

  it('dispatches customer_data.erased and consent.revoked as done, and printing queues nothing', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, `Loeschweg ${randomUUID()}`);
    await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const input: CreateOrderInput = {
      ...orderInput(restaurant, 'delivery', { acknowledged: true }),
      remember_customer: 'yes',
    };
    const orderId = await placeOrder(restaurant, input, T0);
    // Der Druck ist fuer dieses Restaurant aktiv: Das Anlegen bekommt seine Auftraege.
    expect(await pass(restaurant.tenantId)).toMatchObject({ errored: 0 });
    expect(await printJobsOf(reader, restaurant.tenantId)).toHaveLength(2);
    const delivered = await withTenant(restaurant.tenantId, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' },
        { now: () => T0, newId: () => randomUUID() },
      ),
    );
    expect(delivered.ok).toBe(true);
    expect(await pass(restaurant.tenantId)).toMatchObject({ errored: 0 });
    const jobs = await printJobsOf(reader, restaurant.tenantId);

    const erased = await withTenant(restaurant.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'all_by_phone', phone: '+49 30 23125 128', actor: OWNER },
        { now: () => T0 },
      ),
    );
    expect(erased).toEqual({ ok: true, customer_entries: 1, orders: 1 });
    expect((await erasureOutbox(restaurant.tenantId)).map((row) => row.status)).toEqual([
      'pending',
      'pending',
    ]);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toEqual({ dispatched: 2, errored: 0, failures: [] });
    expect(await erasureOutbox(restaurant.tenantId)).toEqual([
      { type: 'consent.revoked', status: 'dispatched', attempts: 0 },
      { type: 'customer_data.erased', status: 'dispatched', attempts: 0 },
    ]);
    expect(await printJobsOf(reader, restaurant.tenantId)).toEqual(jobs);
  });
});
