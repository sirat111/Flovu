import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkDatabaseReady } from '@fluvo/db';
import {
  checkMigrationState,
  parseMigrationJournal,
  readAppliedMigrations,
} from '../src/migration-state.js';

// Startprüfung gegen echtes PostgreSQL: Der Server liest den Migrationsstand mit der Laufzeitrolle
// `fluvo_app` über den Laufzeit-Pool — benannte Ausnahme ohne Tenant, sie berührt keine
// Mandantendaten. Die Rechte der Rolle auf das Ledger prüft migration-ledger-grants.db.test.ts.

const JOURNAL = fileURLToPath(new URL('../migrations/meta/_journal.json', import.meta.url));

function journalWhens(): readonly number[] {
  const raw: unknown = JSON.parse(readFileSync(JOURNAL, 'utf8'));
  return parseMigrationJournal(raw);
}

describe('start check against the migrated test database', () => {
  it('reads the applied migrations with the runtime pool', async () => {
    const applied = await readAppliedMigrations();
    expect([...applied].sort((a, b) => a - b)).toEqual(journalWhens());
  });

  it('is ready when every migration of the journal is applied', async () => {
    await expect(checkDatabaseReady()).resolves.toEqual({ ok: true });
  });

  it('refuses when the journal knows a migration the database has not applied', async () => {
    const whens = journalWhens();
    const newest = whens[whens.length - 1] ?? 0;
    const result = await checkMigrationState({
      readExpected: async () => [...whens, newest + 1],
      readApplied: readAppliedMigrations,
    });
    expect(result).toEqual({ ok: false, reason: 'migrations_missing', missing: 1 });
  });
});
