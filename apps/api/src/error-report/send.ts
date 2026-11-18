import type { WatcherReset, WatcherSend } from './watcher-outbox.js';

// Versand an den Waechter (ADR 0060 Abschnitt 6): kurzes Zeitlimit, keine Umleitungen, die Antwort wird weder
// gelesen noch geloggt. Die Melde-Adresse ist ein Geheimnis: Diese Funktionen loggen nichts und geben kein
// Fehlerobjekt weiter (das oft die Ziel-Adresse enthaelt), nur angenommen oder nicht.

export const DEFAULT_SEND_TIMEOUT_MS = 5_000;

export interface WatcherTarget {
  readonly url: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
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
      // Den Koerper verwerfen, damit die Verbindung frei wird; sein Inhalt interessiert nicht.
      await response.body?.cancel().catch(() => undefined);
      return response.status >= 200 && response.status <= 299;
    } catch {
      // Abgelehnt oder Zeitlimit: nicht angenommen. Der Aufrufer protokolliert das mit fester Zeile.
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
