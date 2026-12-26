import { pgError } from '@fluvo/db';
import { SqlStateSchema } from '@fluvo/schemas';

// Nur ein gueltiger SQLSTATE, nie die Meldung (Regel 8); bei einem eingehuellten Fehler der der Ursache. Wirft nie: Sie
// laeuft im Fehlerpfad, und ein Wurf hier verdeckte den eigentlichen Fehler.
export function sqlstateOf(error: unknown): string | undefined {
  try {
    const { code } = pgError(error);
    return code !== undefined && SqlStateSchema.safeParse(code).success ? code : undefined;
  } catch {
    // Ein Getter oder eine Proxy-Falle am Fehlerobjekt hat selbst geworfen; mehr als „kein Code“ laesst sich nicht sagen.
    return undefined;
  }
}

// Als Feld einer Logzeile und einer Meldung, nur wenn es einen gibt.
export function withSqlstate(sqlstate: string | undefined): { readonly sqlstate?: string } {
  return sqlstate === undefined ? {} : { sqlstate };
}

export function withErrorCode(sqlstate: string | undefined): { readonly errorCode?: string } {
  return sqlstate === undefined ? {} : { errorCode: sqlstate };
}
