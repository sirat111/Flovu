import { readDayOrders, readOrderDetail, readOutageOrders, readTodayOrders } from '@fluvo/core';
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
  let offerId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Bindung (erfunden)' });
    openOrder = await insertOrder('received');
    offerId = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into offers (id, tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, $2, 'daily_price', 'Bindungstag (erfunden)', 700, '{2}', '{pickup}')`,
        [offerId, tenant.id],
      );
      await migrator.query(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity, unit_price_cents,
            tax_rate, line_total_cents, offer_id, offer_name_snapshot, list_price_cents)
         values ($1, $2, 1, 1, 'Pizza Bindung (erfunden)', 1, 700, 'reduced', 700, $3,
                 'Bindungstag (erfunden)', 950)`,
        [tenant.id, openOrder, offerId],
      );
    });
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

  it('open overview: orders, customer details, the print event and the positions compared for a second call are bound to the tenant', async () => {
    const statements = await statementsOf((tx) => readTodayOrders(tx, 'open', NOW));
    expect(readTablesIn(statements)).toEqual(
      ['order_customer_details', 'order_events', 'order_items', 'orders'].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });

  it('done overview: end events, orders and customer details are bound to the tenant, also for orders without an end event', async () => {
    const statements = await statementsOf((tx) => readTodayOrders(tx, 'done', NOW));
    expect(readTablesIn(statements)).toEqual(
      ['order_customer_details', 'order_events', 'orders'].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });

  it('detail: orders, customer details, zone, end event, positions, position notes and combo groups are bound to the tenant', async () => {
    const statements = await statementsOf(async (tx) => {
      const result = await readOrderDetail(tx, openOrder);
      if (!result.ok) throw new Error('test: detail not found');
      // Die Position mit Angebot liest ihren Stand mit derselben gebundenen Abfrage.
      expect(result.detail.positions.map((position) => position.offer)).toEqual([
        { offer_id: offerId, name: 'Bindungstag (erfunden)', list_price_cents: 950 },
      ]);
    });
    expect(readTablesIn(statements)).toEqual(
      [
        'delivery_zones',
        'order_combo_groups',
        'order_customer_details',
        'order_events',
        'order_item_notes',
        'order_items',
        'orders',
      ].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });

  it('outage snapshot: orders, customer details, positions, position notes and combo groups are bound to the tenant', async () => {
    const statements = await statementsOf((tx) => readOutageOrders(tx, NOW, { limit: 500 }));
    expect(readTablesIn(statements)).toEqual(
      [
        'order_combo_groups',
        'order_customer_details',
        'order_item_notes',
        'order_items',
        'orders',
      ].sort(),
    );
    expect(unboundIn(statements)).toEqual([]);
  });
});
