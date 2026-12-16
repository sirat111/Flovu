import {
  countExpiredUnacknowledgedOrders,
  listDueUnacknowledgedOrders,
  listRecordedUnacknowledgedPrints,
  recordUnacknowledgedPrint,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  recordStatements,
  seedOrderableTenant,
  tenantBindingOf,
  tenantTableNames,
  type DbClient,
  type OrderableTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  afterPlaced,
  eventTypesOf,
  placeOrder,
  recordPrint,
} from './helpers/unacknowledged-print.js';

// Zwei Restaurants: B haelt den Druck einer Bestellung von A nicht fest und sieht sie weder in der Liste der faelligen
// noch im Zaehler der abgelaufenen. Die fremde Bestellung ist fuer B dasselbe wie eine unbekannte. Beide Abfragen binden
// ihre Tabellen zusaetzlich zur RLS selbst an das Restaurant (Regel 6).

const DUE = afterPlaced(120_000);
const PRINTED = 'order.printed_unacknowledged';

describe('the unacknowledged print stays within its restaurant', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OrderableTenant;
  let b: OrderableTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOrderableTenant(migrator, 'Frist Mandant A');
    b = await seedOrderableTenant(migrator, 'Frist Mandant B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('B cannot record the print of an order of A, and A still can', async () => {
    const orderA = await placeOrder(a);

    const foreign = await recordPrint(b.tenantId, orderA, DUE);

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect(foreign).toEqual(await recordPrint(b.tenantId, randomUUID(), DUE));
    expect(await eventTypesOf(reader, a.tenantId, orderA)).toEqual(['order.created']);

    expect(await recordPrint(a.tenantId, orderA, DUE)).toEqual({ ok: true, changed: true });
    expect(await eventTypesOf(reader, a.tenantId, orderA)).toEqual(['order.created', PRINTED]);
    expect(await eventTypesOf(reader, b.tenantId, orderA)).toEqual([]);
  });

  it('each restaurant lists and counts only its own orders', async () => {
    const own = await seedOrderableTenant(migrator, 'Frist Liste A');
    const other = await seedOrderableTenant(migrator, 'Frist Liste B');
    const first = await placeOrder(own);
    const second = await placeOrder(own, { at: afterPlaced(1_000) });
    const foreign = await placeOrder(other);

    const dueOf = (tenantId: string) =>
      withTenant(tenantId, (tx) => listDueUnacknowledgedOrders(tx, afterPlaced(121_000), 100));
    const expiredOf = (tenantId: string) =>
      withTenant(tenantId, (tx) => countExpiredUnacknowledgedOrders(tx, afterPlaced(3_601_001)));

    expect(await dueOf(own.tenantId)).toEqual([first, second]);
    expect(await dueOf(other.tenantId)).toEqual([foreign]);
    expect(await expiredOf(own.tenantId)).toBe(2);
    expect(await expiredOf(other.tenantId)).toBe(1);
  });

  it('each restaurant lists only its own recorded prints, until one is too old', async () => {
    const own = await seedOrderableTenant(migrator, 'Festgehalten A');
    const other = await seedOrderableTenant(migrator, 'Festgehalten B');
    const first = await placeOrder(own);
    await placeOrder(own);
    const foreign = await placeOrder(other);
    for (const [tenantId, orderId] of [
      [own.tenantId, first],
      [other.tenantId, foreign],
    ] as const) {
      const result = await withTenant(tenantId, (tx) =>
        recordUnacknowledgedPrint(tx, { order_id: orderId }, { now: () => DUE }),
      );
      expect(result.ok).toBe(true);
    }
    const recordedOf = (tenantId: string, at: Date) =>
      withTenant(tenantId, (tx) => listRecordedUnacknowledgedPrints(tx, at));

    expect(await recordedOf(own.tenantId, DUE)).toEqual([first]);
    expect(await recordedOf(other.tenantId, DUE)).toEqual([foreign]);
    expect(await recordedOf(own.tenantId, afterPlaced(3_600_000))).toEqual([first]);
    expect(await recordedOf(own.tenantId, afterPlaced(3_600_001))).toEqual([]);
  });

  it('the reads bind every table to the restaurant themselves, not only through RLS', async () => {
    const tables = await tenantTableNames(migrator);

    const statements = await withTenant(a.tenantId, async (tx) => {
      const recorded = recordStatements(tx);
      await listDueUnacknowledgedOrders(recorded.tx, DUE, 10);
      await countExpiredUnacknowledgedOrders(recorded.tx, DUE);
      await listRecordedUnacknowledgedPrints(recorded.tx, DUE);
      return recorded.statements;
    });

    const bindings = statements.map((statement) => tenantBindingOf(statement, tables));
    expect(bindings.flatMap((binding) => binding.reads.map((read) => read.table))).toContain(
      'orders',
    );
    expect(bindings.flatMap((binding) => binding.unbound)).toEqual([]);
  });
});
