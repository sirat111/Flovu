import { readDayOrders, readOrderDetail, readTodayOrders } from '@fluvo/core';
import { type Tx, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  recordStatements,
  runAsTenant,
  seedTenant,
  type SeededTenant,
  tenantBindingOf,
  tenantTableNames,
} from '@fluvo/db/testing';

// Regel 6 (Mandantentrennung doppelt): Die Lesewege der Uebersicht binden jede Tabelle mit `tenant_id`
// zusaetzlich zur RLS selbst an den Tenant — `orders` an den gesetzten Tenant, Kundendaten, Positionen
// und Ereignisse an den Tenant der Bestellung. Fiele RLS durch einen Fehler an einer Policy aus, bliebe
// die Abfrage trotzdem im Tenant. Mit Daten ist das nicht zu zeigen (RLS und die zusammengesetzten
// Fremdschluessel lassen keine fremde Zeile zu), darum wird die Form jeder gesendeten Abfrage geprueft.
// Die Tagesliste („Heute") ist die Gegenprobe: Sie traegt die Bindung schon.

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin, Geschaeftstag 2026-10-06
const TODAY = '2026-10-06';
const WITHIN_TODAY = '2026-10-06T09:00:00.000Z';

describe('order overview reads bind every tenant table to the tenant, not only through RLS', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let tenantTables: ReadonlySet<string>;
  let openOrder: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Bindung (erfunden)' });
    openOrder = await insertOrder('received');
    const ended = await insertOrder('handed_over');
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.handed_over', '{}'::jsonb, 'user:test', $3::timestamptz)`,
        [tenant.id, ended, WITHIN_TODAY],
      );
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(status: string): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795)`,
        [id, tenant.id, id, status, TODAY],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name)
         values ($1, $2, 'Testkunde Bindung (erfunden)')`,
        [id, tenant.id],
      );
    });
    return id;
  }

  // Liest ueber eine aufzeichnende Transaktion und liefert alle gesendeten Abfragen.
  async function statementsOf(read: (tx: Tx) => Promise<unknown>): Promise<readonly string[]> {
    return withTenant(tenant.id, async (tx) => {
      const recorded = recordStatements(tx);
      await read(recorded.tx);
      return recorded.statements;
    });
  }

  function unboundIn(statements: readonly string[]) {
    return statements.flatMap((statement) => tenantBindingOf(statement, tenantTables).unbound);
  }

  function readTablesIn(statements: readonly string[]): readonly string[] {
    const tables = statements.flatMap((statement) =>
      tenantBindingOf(statement, tenantTables).reads.map((read) => read.table),
    );
    return [...new Set(tables)].sort();
  }

  it('the day list already binds orders, customer details and end events (reference)', async () => {
    const statements = await statementsOf((tx) => readDayOrders(tx, NOW, { limit: 500 }));
    expect(readTablesIn(statements)).toEqual(
      ['order_customer_details', 'order_events', 'orders'].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });

  it('open overview: orders and customer details are bound to the tenant', async () => {
    const statements = await statementsOf((tx) => readTodayOrders(tx, 'open', NOW));
    expect(readTablesIn(statements)).toEqual(['order_customer_details', 'orders'].sort());
    expect(unboundIn(statements)).toEqual([]);
  });

  it('done overview: end events, orders and customer details are bound to the tenant, also for orders without an end event', async () => {
    const statements = await statementsOf((tx) => readTodayOrders(tx, 'done', NOW));
    expect(readTablesIn(statements)).toEqual(
      ['order_customer_details', 'order_events', 'orders'].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });

  it('detail: orders, customer details, zone, end event, positions and position notes are bound to the tenant', async () => {
    const statements = await statementsOf(async (tx) => {
      const result = await readOrderDetail(tx, openOrder);
      expect(result.ok).toBe(true);
    });
    expect(readTablesIn(statements)).toEqual(
      [
        'delivery_zones',
        'order_customer_details',
        'order_events',
        'order_item_notes',
        'order_items',
        'orders',
      ].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });
});
