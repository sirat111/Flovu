// Gemeinsamer Transport der API-Schicht (ADR 0037): same-origin `fetch` mit Zeitlimit. Das Zeitlimit
// gilt fuer die ganze Antwort samt Koerper, nicht nur bis zum Kopf — ein Server, der den Kopf schickt
// und dann mit dem Koerper haengt, darf die Oberflaeche nicht dauerhaft blockieren. Unser eigener
// Abbruch ist `timeout`, eine fetch-Ablehnung ohne ihn `network`, ein unerwarteter Wurf beim Lesen
// der Antwort `error`; geworfen wird nichts.

export type TransportFailure =
  { readonly status: 'timeout' } | { readonly status: 'network' } | { readonly status: 'error' };

// Zeitlimit je Anfrage: eine haengende Verbindung darf die Oberflaeche nicht dauerhaft blockieren. Wird
// hereingereicht, damit Tests ohne echte Wartezeit pruefen koennen (ADR 0037, L08/L04).
export const DEFAULT_TIMEOUT_MS = 10_000;

// Wartezeit einer Bremse (429) aus `Retry-After` in Sekunden. Ohne lesbaren Wert eine Minute: lieber zu
// lange warten als den Server erneut treffen. Begrenzt auf 1 bis 300 Sekunden: 0 hieße sofort wieder
// anfragen, ein riesiger Wert ließe die Funktion für den Rest der Schicht stumm.
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MIN_RETRY_AFTER_SECONDS = 1;
const MAX_RETRY_AFTER_SECONDS = 300;
export function retryAfterSecondsOf(res: Response): number {
  const raw = res.headers.get('retry-after');
  if (raw === null || !/^\d+$/.test(raw.trim())) return DEFAULT_RETRY_AFTER_SECONDS;
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(MIN_RETRY_AFTER_SECONDS, Number(raw.trim())));
}

// Leichtgewichtige Sicht auf `schema.parse` — so braucht diese Schicht keinen eigenen zod-Import.
export interface Parser<T> {
  parse(input: unknown): T;
}

// `handle` liest die Antwort (auch den Koerper) innerhalb des Zeitlimits und macht daraus ein Ergebnis.
// `cancel`: ein Abbruch durch den Aufrufer bricht die Anfrage wie das Zeitlimit ab; was er bedeutet,
// entscheidet der Aufrufer am eigenen Signal (hier sieht er nur `timeout`).
export async function timedRequest<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  handle: (res: Response) => T | Promise<T>,
  cancel?: AbortSignal,
): Promise<T | TransportFailure> {
  // Schon abgebrochen: keine Anfrage hinausschicken (ein spaeter angehaengter Hoerer feuerte nie).
  if (cancel?.aborted === true) return { status: 'timeout' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCancel = () => controller.abort();
  cancel?.addEventListener('abort', onCancel, { once: true });
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, signal: controller.signal });
    } catch {
      return controller.signal.aborted ? { status: 'timeout' } : { status: 'network' };
    }
    let result: T;
    try {
      result = await handle(res);
    } catch {
      // Wirft der Leser ohne unseren Abbruch, ist das ein Fehler auf unserer Seite, keine Verbindung.
      return controller.signal.aborted ? { status: 'timeout' } : { status: 'error' };
    }
    // Bricht unser Abbruch das Lesen ab, sieht `handle` nur einen kaputten Koerper; massgeblich ist
    // dann das Zeitlimit, nicht `error` — und ein zu spaet gekommener Koerper ist nie ein Erfolg.
    return controller.signal.aborted ? { status: 'timeout' } : result;
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', onCancel);
  }
}

// 200-Koerper lesen und gegen das Schema pruefen; ungueltiges JSON oder eine unerwartete Form ergibt
// `undefined` (→ `error` beim Aufrufer), nie einen Wurf.
export async function readParsed<T>(res: Response, schema: Parser<T>): Promise<T | undefined> {
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    return undefined;
  }
  try {
    return schema.parse(raw);
  } catch {
    return undefined;
  }
}
