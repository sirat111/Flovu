import { DrizzleQueryError } from 'drizzle-orm';

// Ein Fehler, wie ihn eine gescheiterte Abfrage wirft: drizzle wickelt den Treiberfehler (hier ein erfundener
// Deadlock) in `DrizzleQueryError`. Fuer Tests ohne Datenbank, die den Weg eines Datenbankfehlers pruefen; Pakete
// ausserhalb von `@fluvo/db` haengen nicht direkt an drizzle.
export function databaseQueryError(): DrizzleQueryError {
  return new DrizzleQueryError(
    'select 1',
    [],
    Object.assign(new Error('deadlock detected'), { code: '40P01' }),
  );
}
