import { readFileSync } from 'node:fs';
import { parseDatabaseTlsEnv, type DatabaseTlsField } from '@fluvo/schemas';

// TLS-Einstellung (Q32) als Option `ssl` von node-pg, für jeden Weg aus diesem Paket zur Datenbank.
// `off` wird ausdrücklich `ssl: false`: fehlt die Angabe, liest node-pg PGSSLMODE aus der Umgebung und
// entschiede selbst. `verify-full` prüft Zertifikat und Rechnernamen gegen die genannte Stelle; node-pg
// prüft den Rechnernamen, solange `rejectUnauthorized` gilt und kein eigenes `checkServerIdentity` gesetzt
// ist. Die Zertifikatsdatei wird beim Start gelesen: Fehlt sie, startet nichts, statt erst bei der ersten
// Verbindung zu scheitern.

export type DatabaseSsl = false | { readonly ca: string; readonly rejectUnauthorized: true };

export type DatabaseSslResult =
  | { readonly ok: true; readonly ssl: DatabaseSsl }
  | { readonly ok: false; readonly fields: readonly DatabaseTlsField[] };

export function resolveDatabaseSsl(
  env: Readonly<Record<string, string | undefined>>,
): DatabaseSslResult {
  const parsed = parseDatabaseTlsEnv(env);
  if (!parsed.ok) return parsed;
  if (parsed.tls.mode === 'off') return { ok: true, ssl: false };
  let ca: string;
  try {
    ca = readFileSync(parsed.tls.caFile, 'utf8');
  } catch {
    // Fehlt, ist ein Ordner oder nicht lesbar: Gemeldet wird nur der Variablenname, nie der Pfad und nie
    // der Text des Systemfehlers (er nennt den Pfad).
    return { ok: false, fields: ['FLOVU_PG_TLS_CA_FILE'] };
  }
  return { ok: true, ssl: { ca, rejectUnauthorized: true } };
}
