import { z } from 'zod';

// TLS zur Datenbank (Q32): eine Einstellung für alle Wege zur Datenbank — Laufzeit-Pool, Betreiber-
// Skripte, Umbau-Läufer, drizzle-kit und Sicherung. `off` ist der Standard und heißt ausdrücklich „ohne
// TLS“ (sonst entschieden Treiber und Werkzeuge selbst nach PGSSLMODE). `verify-full` verschlüsselt und
// prüft Zertifikat und Rechnernamen gegen die genannte Stelle. Ein Modus, der verschlüsselt, ohne zu
// prüfen (`require`, `prefer`, `verify-ca`), ist bewusst nicht wählbar.
//
// Ein Problem nennt nur den Variablennamen, nie den Wert: auch ein Pfad gehört nicht ins Protokoll.

export const DatabaseTlsModeSchema = z.enum(['off', 'verify-full']);
export type DatabaseTlsMode = z.infer<typeof DatabaseTlsModeSchema>;

export const DatabaseTlsSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('off') }),
  z.object({ mode: z.literal('verify-full'), caFile: z.string().min(1) }),
]);
export type DatabaseTls = z.infer<typeof DatabaseTlsSchema>;

export const DatabaseTlsFieldSchema = z.enum(['FLUVO_PG_TLS', 'FLUVO_PG_TLS_CA_FILE']);
export type DatabaseTlsField = z.infer<typeof DatabaseTlsFieldSchema>;

export type DatabaseTlsEnvResult =
  | { readonly ok: true; readonly tls: DatabaseTls }
  | { readonly ok: false; readonly fields: readonly DatabaseTlsField[] };

// Eine Umgebungsdatei mit leerer Zeile `FLUVO_PG_TLS=` zählt wie nicht gesetzt.
function present(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

export function parseDatabaseTlsEnv(
  env: Readonly<Record<string, string | undefined>>,
): DatabaseTlsEnvResult {
  const rawMode = present(env['FLUVO_PG_TLS']);
  const caFile = present(env['FLUVO_PG_TLS_CA_FILE']);
  const mode = DatabaseTlsModeSchema.safeParse(rawMode ?? 'off');
  // Ein unbekannter Modus wird nicht still umgedeutet; die Zertifikatsdatei ist dann nicht beurteilbar.
  if (!mode.success) return { ok: false, fields: ['FLUVO_PG_TLS'] };
  if (mode.data === 'off') {
    // Eine Zertifikatsdatei ohne `verify-full` deutet auf einen Tippfehler im Modus: lieber laut.
    return caFile === undefined
      ? { ok: true, tls: { mode: 'off' } }
      : { ok: false, fields: ['FLUVO_PG_TLS_CA_FILE'] };
  }
  return caFile === undefined
    ? { ok: false, fields: ['FLUVO_PG_TLS_CA_FILE'] }
    : { ok: true, tls: { mode: 'verify-full', caFile } };
}
