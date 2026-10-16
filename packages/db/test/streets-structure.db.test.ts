import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// AP-034, Schritt 1: Struktur der gemeinsamen Nachschlage-Tabelle `streets` (ADR 0029, ohne
// tenant_id). Die Rechte (fluvo_app nur SELECT) und RLS ENABLE+FORCE stehen in grants-matrix und
// rls-catalogue; hier NUR die Tabellenform:
//   - Pflichtspalten street + postal_code (NOT NULL), district nullable (Ortsteil nur wo bekannt);
//   - ein UNIQUE-Index als Dubletten-Anker ueber die normalisierten Dimensionen
//     (Strasse, Ort, Ortsteil, PLZ) — das eigentliche Dublettenverhalten prueft der Import-Test.
// Oeffentliche, erfundene Beispieldaten anderswo — hier nur Katalog-Abfragen als `fluvo_migrator`.

describe('streets table structure (migrator catalogue)', () => {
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
        where table_schema = 'public' and table_name = 'streets'`,
    );
    return new Map(res.rows.map((r) => [r.column_name, { nullable: r.is_nullable === 'YES' }]));
  }

  it('exists with the CSV columns street, city, district, postal_code', async () => {
    const cols = await columns();
    for (const name of ['street', 'city', 'district', 'postal_code']) {
      expect(cols.has(name), `column ${name}`).toBe(true);
    }
  });

  it('has street and postal_code NOT NULL, district nullable', async () => {
    const cols = await columns();
    expect(cols.get('street')?.nullable, 'street nullable').toBe(false);
    expect(cols.get('postal_code')?.nullable, 'postal_code nullable').toBe(false);
    expect(cols.get('district')?.nullable, 'district nullable').toBe(true);
  });

  it('carries no tenant_id column (the documented ADR-0029 exception)', async () => {
    const cols = await columns();
    expect(cols.has('tenant_id')).toBe(false);
  });

  it('has a UNIQUE index as the duplicate anchor', async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n
         from pg_indexes
        where schemaname = 'public'
          and tablename = 'streets'
          and indexdef ilike '%unique%'`,
    );
    expect(res.rows[0]?.n ?? 0).toBeGreaterThanOrEqual(1);
  });
});
