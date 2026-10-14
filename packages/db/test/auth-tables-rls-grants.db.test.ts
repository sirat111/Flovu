import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { seedUser } from './helpers/seed-auth.js';

// AP-026, Plan B1 (ADR 0025 Punkt 7; [FEST 6/7/8]). Die vier Auth-Tabellen der HTTP-Grenze:
//  - `users`         (Klasse a, Beschaeftigtendaten): RLS ENABLE+FORCE+Policy, unique (tenant_id, id);
//                     PARTIELLER unique `users_tenant_single_owner_uq` (genau ein aktiver owner je Tenant —
//                     Sirat 2026-10-13, Migration 0009); Laufzeitrolle SELECT/INSERT + SPALTENBESCHRAENKTES
//                     UPDATE nur (pin_hash, active); kein DELETE.
//  - `devices`       (Klasse c): RLS; unique (tenant_id, id) UND GLOBAL unique auf `token_hash` (der
//                     tenant-agnostische Lookup); SELECT/INSERT + UPDATE nur (revoked_at, last_seen_at).
//  - `auth_sessions` (Klasse a, kurze Frist): RLS; unique (tenant_id, id), GLOBAL unique `token_hash`,
//                     PARTIELLER unique je `device_id` (genau eine aktive Sitzung); SELECT/INSERT +
//                     UPDATE nur (ended_at, end_reason).
//  - `auth_attempts` (Sperr-Zaehler): RLS; unique (tenant_id, subject_kind, subject_id); SELECT/INSERT +
//                     UPDATE nur (failed_count, locked_until, updated_at).
// Nirgends DELETE. Grants exakt (keine DEFAULT PRIVILEGES).
//
// ROT AUS DEM RICHTIGEN GRUND: Die vier Tabellen entstehen erst mit der AP-026-Migration (Phase 3). Bis
// dahin liefern information_schema/pg_class nichts und has_(table|column)_privilege wirft (42P01).

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';

const ALL_TABLES = ['users', 'devices', 'auth_sessions', 'auth_attempts'] as const;

const EXPECTED_COLUMNS: Record<string, readonly string[]> = {
  users: ['id', 'tenant_id', 'role', 'display_name', 'pin_hash', 'email', 'active', 'created_at'],
  devices: ['id', 'tenant_id', 'kind', 'token_hash', 'revoked_at', 'last_seen_at', 'created_at'],
  auth_sessions: [
    'id',
    'tenant_id',
    'user_id',
    'device_id',
    'token_hash',
    'created_at',
    'expires_at',
    'ended_at',
    'end_reason',
  ],
  auth_attempts: [
    'tenant_id',
    'subject_kind',
    'subject_id',
    'failed_count',
    'locked_until',
    'updated_at',
  ],
};

// Tenant-gebundene Eindeutigkeit je Tabelle.
const TENANT_UNIQUE: Record<string, readonly string[]> = {
  users: ['tenant_id', 'id'],
  devices: ['tenant_id', 'id'],
  auth_sessions: ['tenant_id', 'id'],
  auth_attempts: ['tenant_id', 'subject_kind', 'subject_id'],
};

// Per Laufzeitrolle aenderbare Spalten (spaltenbeschraenktes UPDATE) und bewusst NICHT aenderbare.
const UPDATABLE: Record<string, readonly string[]> = {
  users: ['pin_hash', 'active'],
  devices: ['revoked_at', 'last_seen_at'],
  auth_sessions: ['ended_at', 'end_reason'],
  auth_attempts: ['failed_count', 'locked_until', 'updated_at'],
};
const NOT_UPDATABLE: Record<string, readonly string[]> = {
  users: ['role', 'display_name', 'email', 'id', 'tenant_id', 'created_at'],
  devices: ['kind', 'token_hash', 'id', 'tenant_id', 'created_at'],
  auth_sessions: [
    'user_id',
    'device_id',
    'token_hash',
    'created_at',
    'expires_at',
    'id',
    'tenant_id',
  ],
  auth_attempts: ['subject_kind', 'subject_id', 'tenant_id'],
};

describe('AP-026 auth tables — structure, RLS, grants, unique indexes', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function tableExists(table: string): Promise<boolean> {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from information_schema.tables
        where table_schema = 'public' and table_name = $1`,
      [table],
    );
    return Number(res.rows[0]?.n ?? '0') === 1;
  }

  async function columns(table: string): Promise<Set<string>> {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = $1`,
      [table],
    );
    return new Set(res.rows.map((r) => r.column_name));
  }

  async function rls(table: string): Promise<{ enabled: boolean; forced: boolean }> {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    return { enabled: row?.relrowsecurity ?? false, forced: row?.relforcerowsecurity ?? false };
  }

  async function uniqueDefs(table: string): Promise<readonly string[]> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = $1`,
      [table],
    );
    return res.rows.map((r) => r.indexdef.toLowerCase()).filter((d) => d.includes('unique'));
  }

  async function tablePriv(table: string, privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, $2, $3) as has`,
      [APP_ROLE, `public.${table}`, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  async function colPriv(table: string, column: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_column_privilege($1, $2, $3, 'UPDATE') as has`,
      [APP_ROLE, `public.${table}`, column],
    );
    return res.rows[0]?.has ?? false;
  }

  it.each(ALL_TABLES)('%s exists in the public schema', async (table) => {
    expect(await tableExists(table)).toBe(true);
  });

  it.each(ALL_TABLES)('%s carries its expected columns', async (table) => {
    const cols = await columns(table);
    for (const expected of EXPECTED_COLUMNS[table] ?? []) {
      expect(cols.has(expected)).toBe(true);
    }
  });

  it.each(ALL_TABLES)('%s has RLS enabled AND forced', async (table) => {
    const { enabled, forced } = await rls(table);
    expect(enabled).toBe(true);
    expect(forced).toBe(true);
  });

  it.each(ALL_TABLES)('%s has its tenant-scoped unique index', async (table) => {
    const defs = await uniqueDefs(table);
    const cols = TENANT_UNIQUE[table] ?? [];
    expect(defs.some((d) => cols.every((c) => d.includes(c)))).toBe(true);
  });

  it('devices.token_hash is GLOBALLY unique (not scoped to tenant_id)', async () => {
    const defs = await uniqueDefs('devices');
    // Ein Unique-Index ueber `token_hash` OHNE `tenant_id` → global eindeutig (tenant-agnostischer Lookup).
    expect(defs.some((d) => d.includes('token_hash') && !d.includes('tenant_id'))).toBe(true);
  });

  it('auth_sessions.token_hash is GLOBALLY unique (not scoped to tenant_id)', async () => {
    const defs = await uniqueDefs('auth_sessions');
    expect(defs.some((d) => d.includes('token_hash') && !d.includes('tenant_id'))).toBe(true);
  });

  it('auth_sessions has a PARTIAL unique index over device_id (one active session per device)', async () => {
    const defs = await uniqueDefs('auth_sessions');
    // Partiell (WHERE … ended_at is null) auf device_id — FA-19-T5.
    expect(defs.some((d) => d.includes('device_id') && d.includes('where'))).toBe(true);
  });

  // Sirat, 2026-10-13: „Es gibt genau einen Inhaber je Restaurant." (Review AP-027, Migration 0009.)
  it('users has a PARTIAL unique index over tenant_id for active owners (exactly one owner per tenant)', async () => {
    const defs = await uniqueDefs('users');
    expect(
      defs.some(
        (d) =>
          d.includes('users_tenant_single_owner_uq') &&
          d.includes('where') &&
          d.includes("role = 'owner'") &&
          d.includes('active'),
      ),
    ).toBe(true);
  });

  it('users: a second ACTIVE owner in the same tenant is rejected by the DB (23505)', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    await expect(
      seedUser(migrator, tenant.id, { role: 'owner', pinHash: null }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('users: a deactivated owner does not block a new active owner, nor do annahme users or another tenant', async () => {
    const tenant = await seedTenant(migrator);
    const other = await seedTenant(migrator);
    // Deaktivierter Inhaber-Satz (Historie) zaehlt nicht …
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null, active: false });
    // … `annahme`-Personen zaehlen nicht …
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    // … und ein Inhaber eines ANDEREN Tenants auch nicht.
    await seedUser(migrator, other.id, { role: 'owner', pinHash: null });
    await expect(
      seedUser(migrator, tenant.id, { role: 'owner', pinHash: null }),
    ).resolves.toBeTypeOf('string');
  });

  it.each(ALL_TABLES)('%s grants fluvo_app SELECT and INSERT but never DELETE', async (table) => {
    expect(await tablePriv(table, 'SELECT')).toBe(true);
    expect(await tablePriv(table, 'INSERT')).toBe(true);
    expect(await tablePriv(table, 'DELETE')).toBe(false);
  });

  it.each(ALL_TABLES)('%s allows UPDATE only on its narrow column set', async (table) => {
    for (const column of UPDATABLE[table] ?? []) {
      expect(await colPriv(table, column)).toBe(true);
    }
    for (const column of NOT_UPDATABLE[table] ?? []) {
      expect(await colPriv(table, column)).toBe(false);
    }
  });
});
