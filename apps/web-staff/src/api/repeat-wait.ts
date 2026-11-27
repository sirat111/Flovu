// Warten vor der Wiederholung eines Auftrags, der mit demselben Idempotenz-Schlüssel gerade in einer zweiten Anfrage
// läuft: die App wartet die genannte Zeit, höchstens aber `MAX_WAIT_SECONDS` je Versuch (eine Sperre soll nie
// minutenlang halten), und fragt höchstens `MAX_REPEATS`-mal neu. Gemeinsam für alle Seiten, die so senden.

export const MAX_REPEATS = 3;
export const MAX_WAIT_SECONDS = 5;

export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;

// Endet nach `ms` oder sobald `signal` abbricht; der Zeitgeber wird dann aufgeräumt.
export function defaultWait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}
