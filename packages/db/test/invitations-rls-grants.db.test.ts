import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// ADR 0026 Teilentscheidung 3; [FEST 6/7/8]. Die Tabelle `invitations` an der
// HTTP-Grenze:
//  - Spalten: id, tenant_id, purpose, user_id, token_hash, expires_at, used_at, created_by, created_at.
//  - RLS ENABLE+FORCE+Policy (Lookup-Modus wie `devices`/`auth_sessions`).
//  - unique (tenant_id, id) UND GLOBAL unique auf `token_hash` (tenant-agnostischer Lookup beim Einlösen).
//  - Laufzeitrolle `fluvo_app`: SELECT, INSERT und SPALTENBESCHRAENKTES UPDATE nur (used_at); kein DELETE.

const EXPECTED_COLUMNS = [
  'id',
  'tenant_id',
  'purpose',
  'user_id',
  'token_hash',
  'expires_at',
  'used_at',
  'created_by',
  'created_at',
] as const;

// Die reinen Rechte-/RLS-Flag-/Spalten-Grant-Pruefungen stehen in grants-matrix.db.test.ts und
// rls-catalogue.db.test.ts. Hier bleiben Struktur (Spalten, Unique-Indizes, globale Eindeutigkeit).

describe('invitations table — structure and unique indexes', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function columns(): Promise<Set<string>> {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'invitations'`,
    );
    return new Set(res.rows.map((r) => r.column_name));
  }

  async function uniqueDefs(): Promise<readonly string[]> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'invitations'`,
    );
    return res.rows.map((r) => r.indexdef.toLowerCase()).filter((d) => d.includes('unique'));
  }

  it('exists in the public schema', async () => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from information_schema.tables
        where table_schema = 'public' and table_name = 'invitations'`,
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  it('carries its expected columns', async () => {
    const cols = await columns();
    for (const expected of EXPECTED_COLUMNS) {
      expect(cols.has(expected)).toBe(true);
    }
  });

  it('has its tenant-scoped unique index (tenant_id, id)', async () => {
    const defs = await uniqueDefs();
    expect(defs.some((d) => d.includes('tenant_id') && d.includes('id'))).toBe(true);
  });

  it('invitations.token_hash is GLOBALLY unique (not scoped to tenant_id)', async () => {
    const defs = await uniqueDefs();
    // Ein Unique-Index ueber `token_hash` OHNE `tenant_id` → global eindeutig (tenant-agnostischer Lookup).
    expect(defs.some((d) => d.includes('token_hash') && !d.includes('tenant_id'))).toBe(true);
  });
});
