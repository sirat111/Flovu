import { isSchemaViolation, SqlStateSchema, type DispatchFailureClass } from '@fluvo/schemas';

// Was der Verteiler ueber den Wurf eines Handlers preisgibt (ADR 0056 Punkt 8): eine Klasse aus fester
// Menge und bei einem Datenbankfehler dessen SQLSTATE. Meldung, Name und jeder andere `code` koennen
// Personendaten tragen (pg nennt in der Meldung Schluessel und Werte) und werden nie gelesen (Regel 8).

export type HandlerErrorClass =
  | { readonly errorClass: 'database'; readonly sqlstate: string }
  | { readonly errorClass: Exclude<DispatchFailureClass, 'database'> };

function sqlstateOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const code: unknown = Reflect.get(value, 'code');
  // Nur ein echter SQLSTATE (`SqlStateSchema`); ein Node-Fehlercode wie `EPIPE` bleibt draussen.
  const parsed = SqlStateSchema.safeParse(code);
  return parsed.success ? parsed.data : undefined;
}

// Wirft nie: Sie laeuft im Fehlerpfad des Verteilers, und ein Wurf hier liesse den Handler-Fehler als
// Fehler des ganzen Tenants erscheinen.
export function classifyHandlerError(error: unknown): HandlerErrorClass {
  try {
    return classify(error);
  } catch {
    // Ein Getter fuer `code` oder `cause` oder eine Proxy-Falle hat selbst geworfen. Dieser Fehler stammt
    // aus dem geworfenen Objekt und wird wie dessen Meldung nicht gelesen; mehr als „sonstig“ laesst sich
    // dann nicht sagen.
    return { errorClass: 'other' };
  }
}

function classify(error: unknown): HandlerErrorClass {
  if (isSchemaViolation(error)) return { errorClass: 'validation' };
  // Drizzle huellt den Treiberfehler ein; dessen SQLSTATE steht dann an der Ursache.
  const sqlstate =
    sqlstateOf(error) ??
    (typeof error === 'object' && error !== null
      ? sqlstateOf(Reflect.get(error, 'cause'))
      : undefined);
  if (sqlstate !== undefined) return { errorClass: 'database', sqlstate };
  return { errorClass: 'other' };
}
