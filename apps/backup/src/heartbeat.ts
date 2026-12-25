// Lebenszeichen an den Wächter (ADR 0059 Frage 9, ADR 0060): ein erfolgreicher Lauf meldet „lebt“,
// ein Fehlschlag „gescheitert“. Die Nachricht trägt keinen Inhalt — nur die Adresse sagt, welches
// Signal gemeint ist. Bleibt das Lebenszeichen aus, alarmiert der Wächter; so fallen auch ausbleibende
// Läufe auf. Die Adressen sind Geheimnisse und erscheinen nie im Protokoll.
import type { Log, LogFields } from './log.ts';
import { watcherAnswer } from './watcher-answer.ts';

/** Eintrag beim Wächter: der Sicherungslauf oder der Schieber des Löschregisters. */
export type WatcherEntry = 'backup' | 'register';
export type Heartbeat = { ok(): Promise<void>; failed(): Promise<void> };

export function offHeartbeat(): Heartbeat {
  return { ok: () => Promise.resolve(), failed: () => Promise.resolve() };
}

type HttpOptions = {
  // Welcher Eintrag beim Wächter gemeint ist: Beide schreiben in dasselbe Protokoll.
  watcher: WatcherEntry;
  okUrl: string;
  failUrl: string;
  fetch: typeof fetch;
  timeoutMs: number;
  log: Log;
};

// Was am Ruf nicht stimmte; `undefined`, wenn der Wächter ihn gezählt hat.
async function attempt(o: HttpOptions, url: string): Promise<LogFields | undefined> {
  try {
    const response = await o.fetch(url, {
      method: 'POST',
      // Eine Umleitung kommt als 3xx zurück und gilt als gescheitert; ihr Ziel wird nie aufgerufen.
      redirect: 'manual',
      signal: AbortSignal.timeout(o.timeoutMs),
    });
    const { status } = response;
    const answer = await watcherAnswer(response);
    if (answer === 'counted') return undefined;
    // `not_counted`: 2xx, aber nicht gezählt, etwa weil es den Eintrag nicht mehr gibt.
    return answer === 'not_counted' ? { status, reason: answer } : { status };
  } catch {
    // Netzfehler, Zeitgrenze oder abgerissene Antwort: Status 0. Die Fehlermeldung kann die Adresse enthalten.
    return { status: 0 };
  }
}

export function httpHeartbeat(o: HttpOptions): Heartbeat {
  // Weist nie zurück: Ein unerreichbarer Wächter darf eine Sicherung nicht scheitern lassen. Bleibt ein Lebenszeichen
  // aus, bemerkt er es selbst; ist der Eintrag gelöscht, bemerkt er nichts, und nur diese Zeile zeigt es.
  const send = async (signal: 'ok' | 'failed', url: string): Promise<void> => {
    const failure = await attempt(o, url);
    if (failure !== undefined) {
      o.log('heartbeat_failed', { watcher: o.watcher, signal, ...failure });
    }
  };
  return { ok: () => send('ok', o.okUrl), failed: () => send('failed', o.failUrl) };
}
