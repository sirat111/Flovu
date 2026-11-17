import { DatabaseError } from 'pg';
import { safeErrorParts } from '../pool.js';

// Fehler beim Einrichten eines Wartungslaufs (Umgebung fehlt, Datenbank nicht erreichbar). Ihr Text ist
// fest und nennt hoechstens Namen von Umgebungsvariablen — er darf deshalb so an den Betreiber gehen.
export class MaintenanceSetupError extends Error {
  override readonly name = 'MaintenanceSetupError';
}

// Was ein Betreiber-Skript ueber einen Fehler sagen darf: den festen Text eines Einrichtungsfehlers,
// sonst nur Klasse und SQLSTATE. Text und `detail` eines Datenbankfehlers koennen die Zeile samt Namen
// oder Zugangsdaten tragen.
export function safeFailureSummary(error: unknown): string {
  if (error instanceof MaintenanceSetupError) return error.message;
  if (!(error instanceof Error)) return 'unbekannter Fehler';
  const { name, code } = safeErrorParts(error);
  return code === undefined ? name : `${name} ${code}`;
}

// Nur eine Ablehnung durch den Server (mit SQLSTATE) sagt sicher, dass die Transaktion nicht gegolten hat:
// Der Server verwirft sie dann. Ein Abriss oder ein Zeitlimit im Client — auch waehrend des COMMIT — laesst
// den Ausgang offen.
export function isDatabaseRejection(error: unknown): boolean {
  return error instanceof DatabaseError;
}

// Die Datenbank hat auf ein INSERT keine Zeilenzahl genannt. Geworfen wird vor dem COMMIT, die Transaktion ist
// zurueckgerollt: Es ist sicher nichts geschrieben. Eigene Klasse, damit der Betreiber-Befehl das von einem Abriss mit
// offenem Ausgang unterscheiden kann.
export class MissingRowCountError extends Error {
  override readonly name = 'MissingRowCountError';
  constructor() {
    super('Antwort der Datenbank ohne Zeilenzahl');
  }
}
