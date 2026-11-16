import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { pgError } from './append-order-event.js';
import { getDb } from './pool.js';

// Startprüfung des Servers (ADR 0059 Fragen 9 und 10): Er startet nicht, wenn die Datenbank nicht
// erreichbar ist oder Migrationen fehlen. Soll-Stand ist das Journal der Migrationen (`when` je
// Eintrag), Ist-Stand die Spalte `created_at` im Ledger `drizzle.__drizzle_migrations` — dieselbe Zahl,
// die der Migrator dort einträgt. Hat die Datenbank mehr als das Journal (nach einem Zurück auf die
// vorige Fassung), darf der Server trotzdem starten.
//
// Gelesen wird mit der Laufzeitrolle über den Laufzeit-Pool: benannte Ausnahme ohne Tenant wie
// `pingDatabase`. Das Ledger trägt keine Mandantendaten; `fluvo_app` darf es nur lesen.

export type MigrationState =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'migrations_missing'; readonly missing: number };

export type DatabaseReadiness =
  MigrationState | { readonly ok: false; readonly reason: 'database_unreachable' };

export interface MigrationStatePorts {
  readExpected(): Promise<readonly number[]>;
  readApplied(): Promise<readonly number[]>;
}

// Gezählt wird, welche Soll-Einträge im Ledger fehlen — mehr Zeilen allein beweisen nichts.
export function compareMigrationState(
  expected: readonly number[],
  applied: readonly number[],
): MigrationState {
  const present = new Set(applied);
  const missing = expected.filter((when) => !present.has(when)).length;
  return missing === 0 ? { ok: true } : { ok: false, reason: 'migrations_missing', missing };
}

const JournalSchema = z.object({
  entries: z.array(z.object({ when: z.number().int().nonnegative() })).min(1),
});

// Ein unlesbares oder leeres Journal ist ein Fehler im Image, kein Zustand der Datenbank: Es wirft.
export function parseMigrationJournal(raw: unknown): readonly number[] {
  return JournalSchema.parse(raw).entries.map((entry) => entry.when);
}

const JOURNAL = new URL('../migrations/meta/_journal.json', import.meta.url);

export async function readJournalMigrations(): Promise<readonly number[]> {
  const raw: unknown = JSON.parse(await readFile(JOURNAL, 'utf8'));
  return parseMigrationJournal(raw);
}

// `created_at` ist `bigint`; pg liefert es als Text.
const LedgerRowSchema = z.object({
  created_at: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]),
});

export async function readAppliedMigrations(): Promise<readonly number[]> {
  const result = await getDb().execute(sql`select created_at from drizzle.__drizzle_migrations`);
  return result.rows.map((row) => LedgerRowSchema.parse(row).created_at);
}

// Ohne Ledger (frische Datenbank: Schema 3F000, Tabelle 42P01) oder ohne Leserecht darauf (42501, die
// Migration mit dem Recht fehlt) ist keine Migration nachweisbar angewandt.
const LEDGER_MISSING = new Set(['3F000', '42P01', '42501']);

export async function checkMigrationState(ports: MigrationStatePorts): Promise<DatabaseReadiness> {
  const expected = await ports.readExpected();
  let applied: readonly number[];
  try {
    applied = await ports.readApplied();
  } catch (error) {
    // Nur die Art des Problems, nie der Text des Fehlers: Er kann Rechner, Rolle oder Zugangsdaten
    // tragen. Alles außer einem fehlenden Ledger heißt: Die Datenbank ist nicht benutzbar.
    const code = pgError(error).code;
    if (code !== undefined && LEDGER_MISSING.has(code)) {
      return { ok: false, reason: 'migrations_missing', missing: expected.length };
    }
    return { ok: false, reason: 'database_unreachable' };
  }
  return compareMigrationState(expected, applied);
}

// Startprüfung für `apps/api/src/server.ts`: Datenbank erreichbar und alle Migrationen des Journals
// angewandt.
export function checkDatabaseReady(): Promise<DatabaseReadiness> {
  return checkMigrationState({
    readExpected: readJournalMigrations,
    readApplied: readAppliedMigrations,
  });
}
