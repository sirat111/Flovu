import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  checkMigrationState,
  compareMigrationState,
  parseMigrationJournal,
  readJournalMigrations,
} from '../src/migration-state.js';

// Startprüfung des Servers (ADR 0059): Er startet nicht, wenn die Datenbank nicht erreichbar ist oder
// Migrationen fehlen. Soll-Stand ist das Journal der Migrationen (`when` je Eintrag), Ist-Stand die
// Spalte `created_at` im Ledger. Hat die Datenbank mehr als das Journal — nach einem Zurück auf die
// vorige Fassung —, darf der Server trotzdem starten. Rein, ohne Datenbank; die Ports sind ersetzt.

const JOURNAL = fileURLToPath(new URL('../migrations/meta/_journal.json', import.meta.url));

describe('compareMigrationState', () => {
  it('is complete when every expected migration is applied', () => {
    expect(compareMigrationState([100, 200, 300], [100, 200, 300])).toEqual({ ok: true });
  });

  it('allows a database that is ahead of the journal', () => {
    expect(compareMigrationState([100, 200], [100, 200, 300])).toEqual({ ok: true });
  });

  it('does not depend on the order in which the ledger is read', () => {
    expect(compareMigrationState([100, 200, 300], [300, 100, 200])).toEqual({ ok: true });
  });

  it('refuses when the newest expected migration is missing and counts the missing ones', () => {
    expect(compareMigrationState([100, 200, 300], [100, 200])).toEqual({
      ok: false,
      reason: 'migrations_missing',
      missing: 1,
    });
  });

  it('refuses an empty ledger', () => {
    expect(compareMigrationState([100, 200], [])).toEqual({
      ok: false,
      reason: 'migrations_missing',
      missing: 2,
    });
  });

  // Mehr Zeilen allein beweisen nichts: Gezählt wird, welche Soll-Einträge fehlen.
  it('refuses a ledger with as many rows but a gap', () => {
    expect(compareMigrationState([100, 200, 300], [100, 300, 400])).toEqual({
      ok: false,
      reason: 'migrations_missing',
      missing: 1,
    });
  });
});

describe('parseMigrationJournal', () => {
  it('reads the `when` of every entry in journal order', () => {
    const journal = {
      version: '7',
      dialect: 'postgresql',
      entries: [
        { idx: 0, version: '7', when: 100, tag: '0000_first', breakpoints: true },
        { idx: 1, version: '7', when: 200, tag: '0001_second', breakpoints: true },
      ],
    };
    expect(parseMigrationJournal(journal)).toEqual([100, 200]);
  });

  it.each([
    null,
    {},
    { entries: [] },
    { entries: [{ idx: 0, tag: '0000_first' }] },
    { entries: [{ idx: 0, tag: '0000_first', when: '100' }] },
    { entries: [{ idx: 0, tag: '0000_first', when: 1.5 }] },
  ])('refuses a journal it cannot read: %j', (bad) => {
    expect(() => parseMigrationJournal(bad)).toThrow();
  });
});

describe('readJournalMigrations', () => {
  it('reads the journal of this package', async () => {
    const raw: unknown = JSON.parse(readFileSync(JOURNAL, 'utf8'));
    const expected = parseMigrationJournal(raw);
    expect(expected.length).toBeGreaterThan(0);
    await expect(readJournalMigrations()).resolves.toEqual(expected);
  });
});

describe('checkMigrationState', () => {
  const expected = async (): Promise<readonly number[]> => [100, 200];

  it('is ready when the ledger holds every expected migration', async () => {
    await expect(
      checkMigrationState({ readExpected: expected, readApplied: async () => [100, 200] }),
    ).resolves.toEqual({ ok: true });
  });

  it('refuses when a migration is missing', async () => {
    await expect(
      checkMigrationState({ readExpected: expected, readApplied: async () => [100] }),
    ).resolves.toMatchObject({ ok: false, reason: 'migrations_missing' });
  });

  it.each([
    ['ECONNREFUSED'],
    ['ETIMEDOUT'],
    // Datenbank startet gerade oder ist voll: der Server antwortet, ist aber nicht benutzbar.
    ['57P03'],
    ['53300'],
  ])('calls a database that cannot be used (%s) unreachable', async (code) => {
    const result = await checkMigrationState({
      readExpected: expected,
      readApplied: async () => {
        throw Object.assign(new Error('connect to db.example.invalid failed'), { code });
      },
    });
    expect(result).toMatchObject({ ok: false, reason: 'database_unreachable' });
  });

  it('calls an error without a code unreachable', async () => {
    const result = await checkMigrationState({
      readExpected: expected,
      readApplied: async () => {
        throw new Error('Connection terminated unexpectedly');
      },
    });
    expect(result).toMatchObject({ ok: false, reason: 'database_unreachable' });
  });

  // Ohne Ledger (frische Datenbank) oder ohne Leserecht darauf fehlt mindestens eine Migration.
  it.each([['3F000'], ['42P01'], ['42501']])(
    'calls a missing or unreadable ledger (%s) missing migrations',
    async (code) => {
      const result = await checkMigrationState({
        readExpected: expected,
        readApplied: async () => {
          throw Object.assign(new Error('relation does not exist'), { code });
        },
      });
      expect(result).toMatchObject({ ok: false, reason: 'migrations_missing' });
    },
  );

  // So kommt der Fehler aus einer Abfrage über drizzle an: der Treiberfehler steckt in `cause`.
  it('looks through the query error of drizzle at the code of the driver', async () => {
    const wrapped = (code: string): DrizzleQueryError =>
      new DrizzleQueryError(
        'select created_at from drizzle.__drizzle_migrations',
        [],
        Object.assign(new Error('driver error'), { code }),
      );
    const missing = await checkMigrationState({
      readExpected: expected,
      readApplied: async () => {
        throw wrapped('42501');
      },
    });
    expect(missing).toMatchObject({ ok: false, reason: 'migrations_missing' });
    const unreachable = await checkMigrationState({
      readExpected: expected,
      readApplied: async () => {
        throw wrapped('57P03');
      },
    });
    expect(unreachable).toMatchObject({ ok: false, reason: 'database_unreachable' });
  });

  it('never carries the text of an error in its result', async () => {
    const result = await checkMigrationState({
      readExpected: expected,
      readApplied: async () => {
        throw Object.assign(new Error('password geheim-erfunden for db.example.invalid'), {
          code: '28P01',
        });
      },
    });
    expect(result.ok).toBe(false);
    const text = JSON.stringify(result);
    expect(text).not.toContain('geheim-erfunden');
    expect(text).not.toContain('db.example.invalid');
  });
});
