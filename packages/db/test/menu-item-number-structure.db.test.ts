import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// AP-032, Migration 0012: optionale Artikelnummer `item_number` auf `menu_items` — TEXT, nullable
// (nicht jeder Artikel hat eine Nummer). Die Eindeutigkeit je Tenant ist OHNE Gross/klein
// („23A" = „23a", E1): dafuer ein partieller UNIQUE-Index ueber (tenant_id, lower(item_number)),
// der NULL (keine Nummer) nicht einschliesst. Nur Katalog-Abfragen als `fluvo_migrator`.

describe('menu_items.item_number column and per-tenant case-insensitive unique index (0012)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('menu_items has a nullable item_number column', async () => {
    const res = await migrator.query<{ is_nullable: 'YES' | 'NO' }>(
      `select is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'menu_items' and column_name = 'item_number'`,
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.is_nullable).toBe('YES');
  });

  it('has a UNIQUE index over (tenant_id, lower(item_number))', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'menu_items'`,
    );
    const defs = res.rows.map((r) => r.indexdef.toLowerCase());
    expect(
      defs.some(
        (d) =>
          d.includes('unique') &&
          d.includes('tenant_id') &&
          d.includes('lower') &&
          d.includes('item_number'),
      ),
    ).toBe(true);
  });
});
