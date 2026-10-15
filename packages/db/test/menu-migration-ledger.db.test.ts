import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// Migrations-Ledger: drizzle-kit `migrate` mit
// `__drizzle_migrations` als EINZIGEM Mechanismus; das Test-Setup nutzt denselben Runner und baut
// deterministisch neu auf. Dieser Test prueft, dass das Ledger die angewandten Migrationen fuehrt —
// genau eine Zeile je Migrationsdatei.

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

async function countMigrationFiles(): Promise<number> {
  const entries = await readdir(MIGRATIONS_DIR);
  return entries.filter((f) => f.endsWith('.sql')).length;
}

// drizzle-kit legt das Ledger standardmaessig als `drizzle.__drizzle_migrations` an.
async function countLedgerRows(migrator: Client): Promise<number> {
  const res = await migrator.query<{ n: string }>(
    `select count(*)::text as n from drizzle.__drizzle_migrations`,
  );
  return Number(res.rows[0]?.n ?? '0');
}

describe('migration ledger (__drizzle_migrations)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('records exactly one ledger row per migration file', async () => {
    const files = await countMigrationFiles();
    expect(files).toBeGreaterThanOrEqual(1);
    expect(await countLedgerRows(migrator)).toBe(files);
  });
});
