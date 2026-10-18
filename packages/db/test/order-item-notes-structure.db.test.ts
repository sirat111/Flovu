import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// AP-032, Migration 0013: neue Tabelle `order_item_notes (tenant_id, order_id, revision,
// position_no, note)` — die loeschbare Positionsnotiz (Klasse a, ADR 0016), getrennt von den
// append-only Positionen und NIE im Ereignis-Log. Je (tenant_id, order_id, revision, position_no)
// hoechstens eine Notiz. Rechte (fluvo_app nur SELECT/INSERT) und RLS stehen in grants-matrix bzw.
// rls-catalogue; hier nur die Tabellenform. Nur Katalog-Abfragen als `fluvo_migrator`.

describe('order_item_notes table structure (migrator catalogue, 0013)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function columns(): Promise<Map<string, { nullable: boolean }>> {
    const res = await migrator.query<{ column_name: string; is_nullable: 'YES' | 'NO' }>(
      `select column_name, is_nullable
         from information_schema.columns
        where table_schema = 'public' and table_name = 'order_item_notes'`,
    );
    return new Map(res.rows.map((r) => [r.column_name, { nullable: r.is_nullable === 'YES' }]));
  }

  it('exists with columns tenant_id, order_id, revision, position_no, note', async () => {
    const cols = await columns();
    for (const name of ['tenant_id', 'order_id', 'revision', 'position_no', 'note']) {
      expect(cols.has(name), `column ${name}`).toBe(true);
    }
  });

  it('has note NOT NULL (an empty note is rejected at the schema; no null row here either)', async () => {
    const cols = await columns();
    expect(cols.get('note')?.nullable, 'note nullable').toBe(false);
    expect(cols.get('tenant_id')?.nullable, 'tenant_id nullable').toBe(false);
    expect(cols.get('order_id')?.nullable, 'order_id nullable').toBe(false);
    expect(cols.get('revision')?.nullable, 'revision nullable').toBe(false);
    expect(cols.get('position_no')?.nullable, 'position_no nullable').toBe(false);
  });

  it('has a UNIQUE index over (tenant_id, order_id, revision, position_no)', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'order_item_notes'`,
    );
    const defs = res.rows.map((r) => r.indexdef.toLowerCase());
    expect(
      defs.some(
        (d) =>
          d.includes('unique') &&
          d.includes('tenant_id') &&
          d.includes('order_id') &&
          d.includes('revision') &&
          d.includes('position_no'),
      ),
    ).toBe(true);
  });
});
