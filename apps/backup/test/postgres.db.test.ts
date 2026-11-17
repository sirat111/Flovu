import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackupConfig } from '../src/config.ts';
import { connectSource, type SourceDatabase } from '../src/database/source.ts';

// Der Zugang zur Quelle gegen die echte Test-DB, verbunden als Sicherungsrolle. Die Rolle selbst
// prüft packages/db/test/backup-role.db.test.ts; hier geht es darum, dass der Adapter sie richtig
// nutzt: Selbstprüfung, Sperre gegen Doppelläufe (ADR 0062 D5) und die Vergleichsabfragen.

function sourceConfig(): BackupConfig['source'] {
  const user = process.env.FLOVU_BACKUP_USER;
  const password = process.env.FLOVU_BACKUP_PASSWORD;
  if (user === undefined || user === '' || password === undefined || password === '') {
    throw new Error(
      'FLOVU_BACKUP_USER und FLOVU_BACKUP_PASSWORD fehlen in der Test-Umgebung — ohne sie lässt sich der Zugang zur Quelle nicht prüfen.',
    );
  }
  return {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || '5432'),
    database: process.env.PGDATABASE || 'fluvo_test',
    user,
    password,
    tls: { mode: 'off' },
  };
}

const opened: SourceDatabase[] = [];

async function open(): Promise<SourceDatabase> {
  const source = await connectSource(sourceConfig());
  opened.push(source);
  return source;
}

afterEach(async () => {
  // Schon geschlossene Verbindungen dürfen beim zweiten Schließen scheitern; es gibt dann nichts mehr
  // aufzuräumen, und die Sperre hängt an der Verbindung und ist mit ihr weg.
  await Promise.all(opened.splice(0).map((source) => source.close().catch(() => undefined)));
});

describe('connectSource as the backup role', () => {
  it('passes its own role self-check', async () => {
    const source = await open();
    expect(await source.selfCheck()).toEqual({ ok: true });
  });

  it('holds the advisory lock on one connection only and hands it over after unlock', async () => {
    const first = await open();
    const second = await open();
    expect(await first.tryLock()).toBe(true);
    expect(await second.tryLock()).toBe(false);
    await first.unlock();
    expect(await second.tryLock()).toBe(true);
    await second.unlock();
  });

  it('reads the migration state as count and time of the last migration', async () => {
    const source = await open();
    expect(await source.migrationState()).toMatch(/^[1-9]\d*\|\d+$/);
  });

  it('counts the applied migrations of the migrated database', async () => {
    const source = await open();
    expect(await source.appliedMigrations()).toBeGreaterThan(0);
  });

  // Eine Datenbank ohne Umbau: die Wartungs-Datenbank desselben Servers, ohne Ledger.
  it('counts no migration in a database where none has run', async () => {
    const source = await connectSource({ ...sourceConfig(), database: 'postgres' });
    opened.push(source);
    expect(await source.appliedMigrations()).toBe(0);
  });

  it('lists owner, privileges and policies of the objects in public', async () => {
    const source = await open();
    const lines = await source.ownership();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((line) => line.startsWith('tenants|'))).toBe(true);
  });

  it('ends its session on close, which also frees a held lock', async () => {
    const first = await open();
    const second = await open();
    expect(await first.tryLock()).toBe(true);
    expect(await second.tryLock()).toBe(false);
    await first.close();
    // Der Server gibt die Sperre frei, sobald er die Sitzung beendet hat; darauf wird gewartet.
    await vi.waitFor(async () => expect(await second.tryLock()).toBe(true), {
      timeout: 5_000,
      interval: 50,
    });
    await second.unlock();
  });
});
