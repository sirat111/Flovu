import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator } from './helpers/db-clients.js';
import { APP_ROLE } from './helpers/grants.js';

// Die Laufzeitrolle `fluvo_app` liest das Migrations-Ledger für die Startprüfung des Servers. Sie darf
// es nur lesen: nicht schreiben, ändern, löschen, und im Schema `drizzle` nichts anlegen. Sonst könnte
// das Programm den Stand der Datenbank verfälschen, den Sicherung und Umbau-Läufer lesen.

const JOURNAL = fileURLToPath(new URL('../migrations/meta/_journal.json', import.meta.url));

function journalWhens(): number[] {
  const raw: unknown = JSON.parse(readFileSync(JOURNAL, 'utf8'));
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('entries' in raw) ||
    !Array.isArray(raw.entries)
  ) {
    throw new Error('journal without entries');
  }
  return raw.entries.map((entry: unknown) =>
    typeof entry === 'object' && entry !== null && 'when' in entry ? Number(entry.when) : NaN,
  );
}

describe('ledger rights of the runtime role', () => {
  let app: Client;
  let migrator: Client;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('reads the ledger as fluvo_app', async () => {
    const result = await app.query<{ created_at: string }>(
      'select created_at::text as created_at from drizzle.__drizzle_migrations order by created_at',
    );
    expect(result.rows.map((row) => Number(row.created_at))).toEqual(journalWhens());
  });

  it('reads the ledger but cannot insert, update, delete or truncate it', async () => {
    await expect(
      app.query('select count(*) from drizzle.__drizzle_migrations'),
    ).resolves.toBeDefined();
    for (const statement of [
      "insert into drizzle.__drizzle_migrations (hash, created_at) values ('erfunden', 1)",
      'update drizzle.__drizzle_migrations set created_at = created_at',
      'delete from drizzle.__drizzle_migrations where false',
      'truncate drizzle.__drizzle_migrations',
      "select nextval('drizzle.__drizzle_migrations_id_seq')",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('may look into the schema drizzle but create nothing in it', async () => {
    const rights = await migrator.query<{ usage: boolean; create: boolean }>(
      `select has_schema_privilege($1, 'drizzle', 'USAGE') as usage,
              has_schema_privilege($1, 'drizzle', 'CREATE') as create`,
      [APP_ROLE],
    );
    expect(rights.rows[0]).toEqual({ usage: true, create: false });
    await expect(app.query('create table drizzle.app_probe (x int)')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('holds no right on the ledger beyond reading it', async () => {
    const table = await migrator.query<{ privilege: string }>(
      `select p as privilege
         from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
        where has_table_privilege($1, 'drizzle.__drizzle_migrations', p)
        order by p`,
      [APP_ROLE],
    );
    expect(table.rows.map((row) => row.privilege)).toEqual(['SELECT']);
  });
});
