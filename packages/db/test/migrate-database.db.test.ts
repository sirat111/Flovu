import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { migrateDatabase, migrationConnectionConfig } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Der Umbau-Läufer für den Server gegen echtes PostgreSQL als Migrator-Rolle. Er nutzt dasselbe Ledger
// wie drizzle-kit und das Test-Setup (`drizzle.__drizzle_migrations`), wendet alle offenen Migrationen
// in einer Transaktion an und meldet die Zahl der angewandten. Wartet ein Schritt länger als die
// Sperrfrist auf eine Sperre, scheitert der ganze Umbau als `lock_timeout` und nichts bleibt
// angewandt (Q66). Die eigenen Testmigrationen führen ein eigenes Ledger, damit das echte unberührt
// bleibt.

const FIXTURES = fileURLToPath(new URL('../__fixtures__/migrator/', import.meta.url));
const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));

const APPLY = { folder: `${FIXTURES}apply`, ledger: 'migrator_fixture_apply_ledger' };
const LOCK = { folder: `${FIXTURES}lock`, ledger: 'migrator_fixture_lock_ledger' };
const SLOW = { folder: `${FIXTURES}slow`, ledger: 'migrator_fixture_slow_ledger' };
// Feste Abfragen je Ledger: Schema-Namen werden nie in SQL eingesetzt.
const LEDGER_ROWS: Readonly<Record<string, string>> = {
  drizzle:
    'select created_at::text as created_at from drizzle.__drizzle_migrations order by created_at',
  [APPLY.ledger]:
    'select created_at::text as created_at from migrator_fixture_apply_ledger.__drizzle_migrations order by created_at',
  [LOCK.ledger]:
    'select created_at::text as created_at from migrator_fixture_lock_ledger.__drizzle_migrations order by created_at',
  [SLOW.ledger]:
    'select created_at::text as created_at from migrator_fixture_slow_ledger.__drizzle_migrations order by created_at',
};
const DROP_FIXTURE_SCHEMAS = `drop schema if exists
  migrator_fixture_apply, migrator_fixture_apply_ledger,
  migrator_fixture_lock, migrator_fixture_lock_ledger,
  migrator_fixture_slow, migrator_fixture_slow_ledger cascade`;

function config(overrides: Readonly<Record<string, string>> = {}) {
  return migrationConnectionConfig({ ...process.env, ...overrides });
}

function journalWhens(folder: string): number[] {
  const journal: unknown = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8'));
  if (
    typeof journal !== 'object' ||
    journal === null ||
    !('entries' in journal) ||
    !Array.isArray(journal.entries)
  ) {
    throw new Error('journal without entries');
  }
  return journal.entries.map((entry: unknown) =>
    typeof entry === 'object' && entry !== null && 'when' in entry ? Number(entry.when) : NaN,
  );
}

let migrator: Client;

async function exists(relation: string): Promise<boolean> {
  const result = await migrator.query<{ found: string | null }>(
    'select to_regclass($1)::text as found',
    [relation],
  );
  return result.rows[0]?.found !== null && result.rows[0]?.found !== undefined;
}

async function ledgerCreatedAt(schema: string): Promise<number[]> {
  const query = LEDGER_ROWS[schema];
  if (query === undefined) throw new Error('unknown ledger');
  if (!(await exists(`${schema}.__drizzle_migrations`))) return [];
  const result = await migrator.query<{ created_at: string }>(query);
  return result.rows.map((row) => Number(row.created_at));
}

async function dropFixtureSchemas(): Promise<void> {
  await migrator.query(DROP_FIXTURE_SCHEMAS);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  await dropFixtureSchemas();
});

afterAll(async () => {
  await dropFixtureSchemas().catch(() => undefined);
  await closeQuietly(migrator);
});

describe('migrateDatabase', () => {
  // Das Test-Setup hat alle Migrationen schon über dasselbe Ledger angewandt: Ein Läufer mit eigenem
  // Ledger fände hier alles offen und scheiterte an schon vorhandenen Tabellen.
  it('finds nothing to apply on the migrated test database and leaves the ledger as it is', async () => {
    const before = await ledgerCreatedAt('drizzle');
    expect(before).toEqual(journalWhens(MIGRATIONS));
    await expect(migrateDatabase(config())).resolves.toEqual({ ok: true, applied: 0 });
    expect(await ledgerCreatedAt('drizzle')).toEqual(before);
  });

  it('applies every pending migration once, records it and counts it', async () => {
    const options = { migrationsFolder: APPLY.folder, migrationsSchema: APPLY.ledger };
    await expect(migrateDatabase(config(), options)).resolves.toEqual({ ok: true, applied: 2 });
    const rows = await migrator.query<{ n: number }>(
      'select count(*)::int as n from migrator_fixture_apply.applied',
    );
    expect(rows.rows[0]?.n).toBe(1);
    expect(await ledgerCreatedAt(APPLY.ledger)).toEqual(journalWhens(APPLY.folder));

    await expect(migrateDatabase(config(), options)).resolves.toEqual({ ok: true, applied: 0 });
    expect(await ledgerCreatedAt(APPLY.ledger)).toEqual(journalWhens(APPLY.folder));
  });
});

describe('migrateDatabase: lock timeout', () => {
  let holder: Client | undefined;

  afterEach(async () => {
    await holder?.query('rollback').catch(() => undefined);
    await closeQuietly(holder);
    holder = undefined;
  });

  it('gives up after the lock timeout, rolls back every step and reports lock_timeout', async () => {
    await migrator.query('create schema migrator_fixture_lock');
    await migrator.query('create table migrator_fixture_lock.target (id integer)');
    // Eine zweite Sitzung liest die Tabelle in einer offenen Transaktion: ALTER TABLE muss warten.
    holder = await connectMigrator();
    await holder.query('begin');
    await holder.query('lock table migrator_fixture_lock.target in access share mode');

    const started = Date.now();
    const result = await migrateDatabase(config({ FLUVO_MIGRATE_LOCK_TIMEOUT_MS: '300' }), {
      migrationsFolder: LOCK.folder,
      migrationsSchema: LOCK.ledger,
    });

    expect(result).toEqual({ ok: false, error: 'lock_timeout' });
    // Gescheitert an der Sperrfrist, nicht an einer der viel längeren übrigen Fristen.
    expect(Date.now() - started).toBeLessThan(5_000);
    // Auch der erste, für sich unproblematische Schritt ist zurückgerollt.
    expect(await exists('migrator_fixture_lock.created_before_lock')).toBe(false);
    expect(await ledgerCreatedAt(LOCK.ledger)).toEqual([]);
  });
});

describe('migrateDatabase: statement timeout', () => {
  it('stops a step that runs longer than the statement limit and leaves nothing applied', async () => {
    await expect(
      migrateDatabase(config({ FLUVO_MIGRATE_STATEMENT_TIMEOUT_MS: '300' }), {
        migrationsFolder: SLOW.folder,
        migrationsSchema: SLOW.ledger,
      }),
    ).rejects.toThrow();
    expect(await exists('migrator_fixture_slow.created_before_slow_step')).toBe(false);
    expect(await ledgerCreatedAt(SLOW.ledger)).toEqual([]);
  });
});
