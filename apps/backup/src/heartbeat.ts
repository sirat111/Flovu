// Lebenszeichen an den Wächter (ADR 0059 Frage 9, ADR 0060): ein erfolgreicher Lauf meldet „lebt“,
// ein Fehlschlag „gescheitert“. Die Nachricht trägt keinen Inhalt — nur die Adresse sagt, welches
// Signal gemeint ist. Bleibt das Lebenszeichen aus, alarmiert der Wächter; so fallen auch ausbleibende
// Läufe auf. Die Adressen sind Geheimnisse und erscheinen nie im Protokoll.
import type { Log } from './log.ts';

export type Heartbeat = { ok(): Promise<void>; failed(): Promise<void> };

export function offHeartbeat(): Heartbeat {
  return { ok: () => Promise.resolve(), failed: () => Promise.resolve() };
}

type HttpOptions = {
  okUrl: string;
  failUrl: string;
  fetch: typeof fetch;
  timeoutMs: number;
  log: Log;
};

export function httpHeartbeat(o: HttpOptions): Heartbeat {
  // Weist nie zurück: Ein unerreichbarer Wächter darf eine Sicherung nicht scheitern lassen. Er
  // bemerkt das ausbleibende Lebenszeichen selbst; hier bleibt nur der Eintrag im Protokoll.
  const send = async (signal: 'ok' | 'failed', url: string): Promise<void> => {
    let status = 0;
    try {
      const response = await o.fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(o.timeoutMs),
      });
      if (response.ok) return;
      status = response.status;
    } catch {
      // Netzfehler oder Zeitgrenze: Status 0. Die Fehlermeldung kann die Adresse enthalten.
      status = 0;
    }
    o.log('heartbeat_failed', { signal, status });
  };
  return { ok: () => send('ok', o.okUrl), failed: () => send('failed', o.failUrl) };
}
