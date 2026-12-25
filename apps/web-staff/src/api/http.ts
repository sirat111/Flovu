// Gemeinsamer Transport der API-Schicht (ADR 0037): same-origin `fetch` mit Zeitlimit. Das Zeitlimit
// gilt fuer die ganze Antwort samt Koerper, nicht nur bis zum Kopf — ein Server, der den Kopf schickt
// und dann mit dem Koerper haengt, darf die Oberflaeche nicht dauerhaft blockieren. Unser eigener
// Abbruch ist `timeout`, eine fetch-Ablehnung ohne ihn `network`, ein unerwarteter Wurf beim Lesen
// der Antwort `error`; geworfen wird nichts. Wie eine Anfrage ausging, meldet sie dem Verbindungszustand
// (`transport`): eine HTTP-Antwort unter 500 als `answered`, 5xx als `server_error`, Ablehnung oder
// Zeitlimit als `unreachable`; ein Abbruch durch den Aufrufer nicht. Kam der Kopf, haengt aber der
// Koerper bis zum Zeitlimit, traegt die Verbindung nicht: nach `answered` bzw. `server_error` folgt dann
// zusaetzlich `unreachable`. Im Betreiber-Zugriff nennt jede Anfrage den angezeigten Zugriff (`staff-access-name.ts`).

import { readReply, type ReplySchema } from '@fluvo/schemas/read-reply';
import type { TransportSignal } from '../connectivity/transport-signal';
import { clientRouteOf, reportClientError } from '../error-report/client-error-report';
import { withStaffAccessName } from './staff-access-name';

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

// Was `readParsed` von einem Schema braucht (jedes aus `@fluvo/schemas` erfüllt es).
export type Parser<T> = ReplySchema<T>;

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
  transport?: TransportSignal,
): Promise<T | TransportFailure> {
  // Schon abgebrochen: keine Anfrage hinausschicken (ein spaeter angehaengter Hoerer feuerte nie).
  if (cancel?.aborted === true) return { status: 'timeout' };
  const named = withStaffAccessName(init);
  let answeredWith: number | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Abbruch durch den Aufrufer, eigens gemerkt: er wird dem Verbindungszustand nicht gemeldet.
  let cancelledByCaller = false;
  const onCancel = () => {
    cancelledByCaller = true;
    controller.abort();
  };
  cancel?.addEventListener('abort', onCancel, { once: true });
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...named.init, signal: controller.signal });
    } catch {
      // Ein Abbruch durch den Aufrufer (etwa ein neuerer Anfang der Straßensuche) sagt nichts über das Netz.
      if (!cancelledByCaller) transport?.report('unreachable');
      return controller.signal.aborted ? { status: 'timeout' } : { status: 'network' };
    }
    answeredWith = res.status;
    transport?.report(res.status >= 500 && res.status <= 599 ? 'server_error' : 'answered');
    // Unser Zeitlimit brach das Lesen des Koerpers ab: die Verbindung traegt nicht.
    const bodyTimedOut = (): TransportFailure => {
      if (!cancelledByCaller) transport?.report('unreachable');
      return { status: 'timeout' };
    };
    let result: T;
    try {
      result = await handle(res);
    } catch (error) {
      if (controller.signal.aborted) return bodyTimedOut();
      // Wirft der Leser ohne unseren Abbruch, ist das ein Fehler auf unserer Seite, keine Verbindung: melden
      // (ADR 0060), nur Fehlertyp und Routen-Muster.
      reportClientError('client.unexpected', { error, route: clientRouteOf(url) });
      return { status: 'error' };
    }
    // Bricht unser Abbruch das Lesen ab, sieht `handle` nur einen kaputten Koerper; massgeblich ist
    // dann das Zeitlimit, nicht `error` — und ein zu spaet gekommener Koerper ist nie ein Erfolg.
    return controller.signal.aborted ? bodyTimedOut() : result;
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', onCancel);
    // Erst nach dem Lesen: Der Aufrufer kennt den Ausgang, bevor die Ansicht wechselt.
    if (answeredWith !== null) named.answered(answeredWith);
  }
}

// 200-Koerper lesen und gegen das Schema pruefen; ungueltiges JSON oder eine unerwartete Form ergibt
// `undefined` (→ `error` beim Aufrufer), nie einen Wurf. Bei Status 200 ist das ein Schema-Bruch und wird
// gemeldet (ADR 0060, Q76); andere Antworten lesen Aufrufer auch probeweise mit mehreren Schemas. Ein Feld,
// das diese Fassung nicht kennt, ist kein Bruch: `readReply` ueberliest es (ADR 0025, Nachtrag).
export async function readParsed<T>(res: Response, schema: Parser<T>): Promise<T | undefined> {
  try {
    const read = readReply(schema, await res.json());
    if (read.success) return read.data;
    reportMismatch(res, read.error);
  } catch (error) {
    reportMismatch(res, error);
  }
  return undefined;
}

function reportMismatch(res: Response, error: unknown): void {
  if (res.status !== 200) return;
  reportClientError('client.schema_mismatch', { error, route: clientRouteOf(res.url) });
}
