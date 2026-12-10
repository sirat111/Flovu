import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Migration 0057 (ADR 0071 Punkt 6): Sie bricht mit einer eigenen Meldung ab, wenn in den Betreiber-Tabellen schon
// Zeilen liegen, statt erst an einer Pflichtspalte mit „contains null values“ zu scheitern; und das Protokoll traegt
// einen Index, ueber den der Befehl `status` die Zeilen eines Kontos je Handlung findet, ohne die ganze Tabelle zu
// lesen. Die Vorpruefung laeuft hier gegen die migrierte Test-Datenbank, in einer Transaktion, die zurueckgerollt wird.

const MIGRATION = fileURLToPath(
  new URL('../migrations/0057_operator_sign_in.sql', import.meta.url),
);

function guardStatement(): string {
  const statements = readFileSync(MIGRATION, 'utf8').split('--> statement-breakpoint');
  const guard = statements.find((statement) => statement.includes('DO $$'));
  if (guard === undefined) throw new Error('Migration 0057 hat keine Vorpruefung.');
  return guard;
}

describe('migration 0057', () => {
  let migrator: DbClient;
  let operator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  it('stops with its own message naming ADR 0071 when operator rows already exist', async () => {
    const id = randomUUID();
    await operator.query(
      `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
       values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
      [id, `op.${id.slice(0, 8)}`],
    );
    await migrator.query('begin');
    try {
      await expect(migrator.query(guardStatement())).rejects.toThrow(/ADR 0071/);
    } finally {
      await migrator.query('rollback');
    }
    const forced = await migrator.query<{ relname: string; relforcerowsecurity: boolean }>(
      `select relname, relforcerowsecurity from pg_class
        where relname in ('operator_accounts', 'operator_audit_log') order by relname`,
    );
    expect(forced.rows).toEqual([
      { relname: 'operator_accounts', relforcerowsecurity: true },
      { relname: 'operator_audit_log', relforcerowsecurity: true },
    ]);
  });

  it('indexes the audit log by account, action and sequence', async () => {
    const result = await migrator.query<{ columns: string[] }>(
      `select array_agg(a.attname order by k.ord)::text[] as columns
         from pg_index i
         join pg_class t on t.oid = i.indrelid
         cross join lateral unnest(i.indkey) with ordinality as k(attnum, ord)
         join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
        where t.relname = 'operator_audit_log'
        group by i.indexrelid`,
    );
    expect(result.rows.map((row) => row.columns)).toContainEqual(['account_id', 'action', 'seq']);
  });
});
