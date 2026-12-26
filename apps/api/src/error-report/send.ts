import type { WatcherPing } from './watcher-heartbeat.js';
import type { WatcherReset, WatcherSend } from './watcher-outbox.js';

// Versand an den Waechter (ADR 0060 Abschnitt 6): kurzes Zeitlimit, keine Umleitungen. Von der Antwort zaehlt nur,
// ob der Waechter den Ruf angenommen hat; geloggt wird sie nie. Die Melde-Adresse ist ein Geheimnis: Diese
// Funktionen loggen nichts und geben kein Fehlerobjekt weiter (das oft die Ziel-Adresse enthaelt).

export const DEFAULT_SEND_TIMEOUT_MS = 5_000;

// Healthchecks.io antwortet auch dann mit 200, wenn es den Ruf nicht zaehlt: Die Adresse gibt es nicht (mehr), oder
// es kamen zu viele in einer Minute. Nur der Text sagt es. Ohne diese Pruefung gaelte eine Meldung als zugestellt,
// die niemanden erreicht.
const NOT_COUNTED_ANSWERS: ReadonlySet<string> = new Set(['OK (not found)', 'OK (rate limited)']);
// Mehr als diese Zeichen braucht der Vergleich nicht; der Rest der Antwort wird verworfen.
const MAX_ANSWER_BYTES = 64;

export interface WatcherTarget {
  readonly url: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

async function answerStart(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  while (bytes < MAX_ANSWER_BYTES) {
    const chunk = await reader.read();
    if (chunk.done) return text;
    const part = chunk.value.subarray(0, MAX_ANSWER_BYTES - bytes);
    text += decoder.decode(part, { stream: true });
    bytes += part.length;
  }
  // Damit die Verbindung frei wird; was von der Antwort zählt, ist schon gelesen.
  await reader.cancel().catch(() => undefined);
  return text;
}

async function isCounted(response: Response): Promise<boolean> {
  if (response.status < 200 || response.status > 299) {
    // Damit die Verbindung frei wird; das Ergebnis steht mit dem Status fest.
    await response.body?.cancel().catch(() => undefined);
    return false;
  }
  if (response.body === null) return true;
  return !NOT_COUNTED_ANSWERS.has((await answerStart(response.body)).trim());
}

function poster(target: WatcherTarget): (init: RequestInit) => Promise<boolean> {
  const fetchImpl = target.fetchImpl ?? fetch;
  const timeoutMs = target.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
  return async (init) => {
    try {
      const response = await fetchImpl(target.url, {
        ...init,
        method: 'POST',
        // Eine Umleitung kommt als 3xx zurueck und gilt als nicht angenommen; ihr Ziel wird nie aufgerufen.
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return await isCounted(response);
    } catch {
      // Abgelehnt, Zeitlimit oder abgebrochene Antwort: nicht angenommen. Der Aufrufer protokolliert das mit fester Zeile.
      return false;
    }
  };
}

export function createWatcherSend(target: WatcherTarget): WatcherSend {
  const post = poster(target);
  return (body) => post({ headers: { 'content-type': 'application/json' }, body });
}

// Erfolgs-Ping ohne Inhalt: Der Waechter benachrichtigt nur beim Wechsel auf „gestoert“; erst dieser Ping
// stellt ihn fuer die naechste Meldung wieder scharf.
export function createWatcherReset(target: WatcherTarget): WatcherReset {
  const post = poster(target);
  return () => post({});
}

// Lebenszeichen ohne Inhalt an einen eigenen Eintrag beim Waechter.
export function createWatcherHeartbeatPing(target: WatcherTarget): WatcherPing {
  const post = poster(target);
  return () => post({});
}
