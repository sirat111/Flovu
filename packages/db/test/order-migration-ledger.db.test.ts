import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';

// Migration 0002 (AP-019, Plan B2) wird ueber DENSELBEN drizzle-kit-Runner wie 0000/0001 angewandt
// (Test-Setup/Ledger, architect-Entscheidung 7 aus AP-018). Dieser Test prueft, dass die Migration
// die Bestell-Tabellen samt der tragenden Eindeutigkeiten angelegt hat:
//  - Tabellen orders, order_items, order_customer_details, order_counters,
//  - unique (tenant_id, order_number) und unique (tenant_id, idempotency_key) auf orders.
// Rot aus dem richtigen Grund, solange Migration 0002 fehlt (Tabellen/Indizes existieren nicht).

const TABLES = ['orders', 'order_items', 'order_customer_details', 'order_counters'] as const;

describe('order schema from migration 0002', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it.each(TABLES)('table %s exists in the public schema', async (table) => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.tables
        where table_schema = 'public' and table_name = $1`,
      [table],
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  async function uniqueIndexDefs(table: string): Promise<readonly string[]> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = $1`,
      [table],
    );
    return res.rows.map((r) => r.indexdef.toLowerCase()).filter((def) => def.includes('unique'));
  }

  it('orders has a unique index over (tenant_id, order_number)', async () => {
    const defs = await uniqueIndexDefs('orders');
    expect(defs.some((d) => d.includes('tenant_id') && d.includes('order_number'))).toBe(true);
  });

  it('orders has a unique index over (tenant_id, idempotency_key)', async () => {
    const defs = await uniqueIndexDefs('orders');
    expect(defs.some((d) => d.includes('tenant_id') && d.includes('idempotency_key'))).toBe(true);
  });
});
