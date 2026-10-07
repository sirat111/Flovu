import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';

// Migration 0003 (AP-020, Plan B2) wird über DENSELBEN drizzle-kit-Runner wie 0000–0002 angewandt
// (Test-Setup/Ledger). Dieser Test prüft, dass sie die vier Stammdaten-Tabellen samt der tragenden
// Eindeutigkeiten angelegt und `orders`/`order_customer_details` um die Liefer-Spalten erweitert hat.
// Rot aus dem richtigen Grund, solange Migration 0003 fehlt.

const NEW_TABLES = ['delivery_zones', 'delivery_zone_areas', 'opening_hours', 'closures'] as const;

describe('delivery schema from migration 0003', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it.each(NEW_TABLES)('table %s exists in the public schema', async (table) => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.tables
        where table_schema = 'public' and table_name = $1`,
      [table],
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  async function indexDefs(table: string): Promise<readonly string[]> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = $1`,
      [table],
    );
    return res.rows.map((r) => r.indexdef.toLowerCase());
  }

  it('delivery_zones has a unique index over (tenant_id, id) for the composite FK', async () => {
    const defs = (await indexDefs('delivery_zones')).filter((d) => d.includes('unique'));
    expect(defs.some((d) => d.includes('tenant_id') && d.includes('id'))).toBe(true);
  });

  it('delivery_zone_areas has a null-safe unique over (tenant_id, postal_code, coalesce(district))', async () => {
    const defs = (await indexDefs('delivery_zone_areas')).filter((d) => d.includes('unique'));
    expect(
      defs.some(
        (d) => d.includes('tenant_id') && d.includes('postal_code') && d.includes('coalesce'),
      ),
    ).toBe(true);
  });

  async function hasColumn(table: string, column: string): Promise<boolean> {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.columns
        where table_schema = 'public' and table_name = $1 and column_name = $2`,
      [table, column],
    );
    return Number(res.rows[0]?.n ?? '0') === 1;
  }

  it('orders gained nullable delivery_zone_id and delivery_fee_cents', async () => {
    expect(await hasColumn('orders', 'delivery_zone_id')).toBe(true);
    expect(await hasColumn('orders', 'delivery_fee_cents')).toBe(true);
  });

  it('order_customer_details gained the five delivery_* address columns', async () => {
    for (const column of [
      'delivery_street',
      'delivery_house_number',
      'delivery_postal_code',
      'delivery_city_district',
      'delivery_floor',
    ]) {
      expect(await hasColumn('order_customer_details', column)).toBe(true);
    }
  });
});
