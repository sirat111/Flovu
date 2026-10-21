import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// Neue Spalte `order_items.item_number_snapshot` (ADR 0016, eingefrorene Artikelnummer je Position):
// TEXT, nullable — nicht jeder Artikel hat eine Nummer, und alte Bestellungen bleiben ohne. Sie wird
// bei der Anlage/Aenderung aus `menu_items.item_number` eingefroren und haengt danach nie mehr an der
// Karte. Die Rechte (fluvo_app nur SELECT/INSERT, kein UPDATE auf der Spalte) stehen in der
// grants-matrix. Hier nur die Spaltenform. Nur Katalog-Abfragen als `fluvo_migrator`.

describe('order_items.item_number_snapshot column (frozen article number)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('exists on order_items, is nullable and of type text', async () => {
    const res = await migrator.query<{ data_type: string; is_nullable: 'YES' | 'NO' }>(
      `select data_type, is_nullable from information_schema.columns
        where table_schema = 'public'
          and table_name = 'order_items'
          and column_name = 'item_number_snapshot'`,
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.is_nullable).toBe('YES');
    expect(res.rows[0]?.data_type).toBe('text');
  });
});
