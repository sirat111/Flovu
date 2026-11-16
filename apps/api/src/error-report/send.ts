import type { WatcherSend } from './watcher-outbox.js';

// Versand an den Waechter (ADR 0060 Abschnitt 6): kurzes Zeitlimit, keine Umleitungen, die Antwort wird weder
// gelesen noch geloggt. Die Melde-Adresse ist ein Geheimnis: Diese Funktion loggt nichts und gibt kein
// Fehlerobjekt weiter (das oft die Ziel-Adresse enthaelt), nur angenommen oder nicht.

export const DEFAULT_SEND_TIMEOUT_MS = 5_000;

export function createWatcherSend(options: {
  readonly url: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}): WatcherSend {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
  return async (body) => {
    try {
      const response = await fetchImpl(options.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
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
