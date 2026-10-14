import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';

// AP-027, Plan B1 (ADR 0026 Teilentscheidung 3; [FEST 6/7/8]). Die neue Tabelle `invitations` an der
// HTTP-Grenze:
//  - Spalten: id, tenant_id, purpose, user_id, token_hash, expires_at, used_at, created_by, created_at.
//  - RLS ENABLE+FORCE+Policy (Lookup-Modus wie `devices`/`auth_sessions`).
//  - unique (tenant_id, id) UND GLOBAL unique auf `token_hash` (tenant-agnostischer Lookup beim Einlösen).
//  - Laufzeitrolle `fluvo_app`: SELECT, INSERT und SPALTENBESCHRAENKTES UPDATE nur (used_at); kein DELETE.
//
// ROT AUS DEM RICHTIGEN GRUND: `invitations` entsteht erst mit Migration 0009 (Phase 3). Bis dahin
// liefern information_schema/pg_class nichts und has_(table|column)_privilege wirft (42P01).

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';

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

// Per Laufzeitrolle aenderbar: NUR `used_at` (einmaliges Einlösen). Alles andere ist unveraenderlich.
const UPDATABLE = ['used_at'] as const;
const NOT_UPDATABLE = [
  'id',
  'tenant_id',
  'purpose',
  'user_id',
  'token_hash',
  'expires_at',
  'created_by',
  'created_at',
] as const;

describe('AP-027 invitations table — structure, RLS, grants, unique indexes', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function columns(): Promise<Set<string>> {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'invitations'`,
    );
    return new Set(res.rows.map((r) => r.column_name));
  }

  async function rls(): Promise<{ enabled: boolean; forced: boolean }> {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = 'invitations' and relnamespace = 'public'::regnamespace`,
    );
    const row = res.rows[0];
    return { enabled: row?.relrowsecurity ?? false, forced: row?.relforcerowsecurity ?? false };
  }

  async function uniqueDefs(): Promise<readonly string[]> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'invitations'`,
    );
    return res.rows.map((r) => r.indexdef.toLowerCase()).filter((d) => d.includes('unique'));
  }

  async function tablePriv(privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, 'public.invitations', $2) as has`,
      [APP_ROLE, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  async function colPriv(column: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_column_privilege($1, 'public.invitations', $2, 'UPDATE') as has`,
      [APP_ROLE, column],
    );
    return res.rows[0]?.has ?? false;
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

  it('has RLS enabled AND forced', async () => {
    const { enabled, forced } = await rls();
    expect(enabled).toBe(true);
    expect(forced).toBe(true);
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

  it('grants fluvo_app SELECT and INSERT but never DELETE', async () => {
    expect(await tablePriv('SELECT')).toBe(true);
    expect(await tablePriv('INSERT')).toBe(true);
    expect(await tablePriv('DELETE')).toBe(false);
  });

  it('allows UPDATE only on used_at', async () => {
    for (const column of UPDATABLE) {
      expect(await colPriv(column)).toBe(true);
    }
    for (const column of NOT_UPDATABLE) {
      expect(await colPriv(column)).toBe(false);
    }
  });
});
