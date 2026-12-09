import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, seedTenant } from '@fluvo/db/testing';
import type { DbClient, SeededTenant } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';

// Faellt eine ruhende Verbindung weg, gehoert die Meldung ins Log des Servers, nicht als fremde Zeile auf
// stderr. Echtes Ereignis statt eines nachgestellten: die Datenbank beendet die ruhende Verbindung.

describe('database errors in the server log', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('meldet den Wegfall einer ruhenden Verbindung im Log der App, ohne Fehlertext', async () => {
    const lines: string[] = [];
    const app = buildApp({
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    await app.ready();

    const rows = await withTenant(tenant.id, (tx) =>
      tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`),
    );
    const other = await connectApp();
    try {
      await other.query('select pg_terminate_backend($1)', [rows.rows[0]?.pid]);
    } finally {
      await closeQuietly(other);
    }

    await vi.waitFor(() => {
      expect(lines.join('')).toContain('db_pool_idle_error');
    });
    const line = lines.find((candidate) => candidate.includes('db_pool_idle_error')) ?? '';
    // Die Fehlerklasse steht unter `error_name`: unter `name` schwaerzte der Logger sie wie einen Personennamen.
    expect(JSON.parse(line)).toMatchObject({
      level: 50,
      event: 'db_pool_idle_error',
      code: '57P01',
      error_name: expect.stringMatching(/^[A-Za-z][A-Za-z0-9_]*$/),
    });
    expect(JSON.parse(line)).not.toHaveProperty('name');
    // Der Fehlertext von PostgreSQL bleibt draussen.
    expect(line).not.toContain('terminating connection');
    await app.close();
  });
});
