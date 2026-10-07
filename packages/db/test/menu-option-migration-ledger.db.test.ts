import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';

// Migration 0004 (AP-021, Plan B2) wird ueber DENSELBEN drizzle-kit-Runner wie 0000–0003 angewandt.
// Dieser Test prueft, dass sie die zwei neuen Klasse-c-Tabellen samt der tragenden Eindeutigkeiten
// angelegt hat: `menu_options` (OHNE Preis) und `menu_option_variant_prices` (Aufpreis je Paar), und
// dass `menu_item_variants` den fuer die dreispaltigen Fremdschluessel noetigen Unique bekommt
// (AP-018-Luecke, in 0004 nachgezogen). ROT aus dem richtigen Grund, solange Migration 0004 fehlt.

const NEW_TABLES = ['menu_options', 'menu_option_variant_prices'] as const;

describe('menu options schema from migration 0004', () => {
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

  async function hasColumn(table: string, column: string): Promise<boolean> {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.columns
        where table_schema = 'public' and table_name = $1 and column_name = $2`,
      [table, column],
    );
    return Number(res.rows[0]?.n ?? '0') === 1;
  }

  it('menu_options carries item_id, name, sort_order, archived_at — and NO price/surcharge column', async () => {
    for (const column of ['tenant_id', 'item_id', 'name', 'sort_order', 'archived_at']) {
      expect(await hasColumn('menu_options', column)).toBe(true);
    }
    // Der Aufpreis haengt an der Groesse, nie am Extra selbst (Runde 54/55).
    expect(await hasColumn('menu_options', 'surcharge_cents')).toBe(false);
    expect(await hasColumn('menu_options', 'price_cents')).toBe(false);
  });

  it('menu_option_variant_prices carries item_id, option_id, variant_id, surcharge_cents', async () => {
    for (const column of ['tenant_id', 'item_id', 'option_id', 'variant_id', 'surcharge_cents']) {
      expect(await hasColumn('menu_option_variant_prices', column)).toBe(true);
    }
  });

  async function indexDefs(table: string): Promise<readonly string[]> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = $1`,
      [table],
    );
    return res.rows.map((r) => r.indexdef.toLowerCase());
  }

  it('menu_options has a unique over (tenant_id, item_id, id) for the composite FK', async () => {
    const defs = (await indexDefs('menu_options')).filter((d) => d.includes('unique'));
    expect(
      defs.some((d) => d.includes('tenant_id') && d.includes('item_id') && /\bid\b/.test(d)),
    ).toBe(true);
  });

  it('menu_item_variants gained a unique over (tenant_id, item_id, id) (AP-018 gap closed in 0004)', async () => {
    const defs = (await indexDefs('menu_item_variants')).filter((d) => d.includes('unique'));
    expect(
      defs.some((d) => d.includes('tenant_id') && d.includes('item_id') && /\bid\b/.test(d)),
    ).toBe(true);
  });

  it('menu_option_variant_prices has a unique over (tenant_id, option_id, variant_id) — one rate per pair', async () => {
    const defs = (await indexDefs('menu_option_variant_prices')).filter((d) =>
      d.includes('unique'),
    );
    expect(
      defs.some(
        (d) => d.includes('tenant_id') && d.includes('option_id') && d.includes('variant_id'),
      ),
    ).toBe(true);
  });
});
