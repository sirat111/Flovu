import { DrizzleQueryError } from 'drizzle-orm';

// Ein Fehler aus einer Abfrage, nicht aus dem eigenen Code: drizzle wickelt jeden Fehler einer Abfrage in
// `DrizzleQueryError`, auch einen Verbindungsabbruch ohne SQLSTATE. Wer einen Fehler beim Lesen fachlich behandeln
// will (z. B. als verletzte Invariante), muss diesen hier immer weiterwerfen — die Transaktion ist danach ohnehin
// abgebrochen.
export function isDatabaseError(error: unknown): boolean {
  return error instanceof DrizzleQueryError;
}
