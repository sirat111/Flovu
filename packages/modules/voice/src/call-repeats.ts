// Wie oft ein Gespraech schon an derselben Stelle war, damit es sich nicht im Kreis dreht. Prozesslokal wie die Drossel
// (ADR 0036 D2) und in der Groesse begrenzt; geht der Zaehler verloren, beginnt er nur von vorn. Es stehen nur Saetze,
// Ergebnis-Codes und Hashes darin, die der Server selbst bildet, nie Worte des Gastes.

export interface CallRepeats {
  // Zaehlt mit und nennt, das wievielte Mal es ist.
  readonly count: (what: string) => number;
  readonly forget: (what: string) => void;
}

export interface CallRepeatsStore {
  readonly of: (tenantId: string, callId: string) => CallRepeats;
}

export const MAX_COUNTED_CALLS = 1000;
const MAX_COUNTED_PER_CALL = 50;

export function createCallRepeats({
  maxCalls = MAX_COUNTED_CALLS,
}: { readonly maxCalls?: number } = {}): CallRepeatsStore {
  // Der am laengsten nicht gezaehlte Anruf steht vorn und faellt zuerst heraus.
  const calls = new Map<string, Map<string, number>>();
  return {
    of: (tenantId, callId) => {
      const key = JSON.stringify([tenantId, callId]);
      return {
        count: (what) => {
          const counts = calls.get(key) ?? new Map<string, number>();
          const times = (counts.get(what) ?? 0) + 1;
          putLast(counts, what, times, MAX_COUNTED_PER_CALL);
          putLast(calls, key, counts, maxCalls);
          return times;
        },
        forget: (what) => {
          calls.get(key)?.delete(what);
        },
      };
    },
  };
}

function putLast<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= max) return;
    map.delete(oldest);
  }
}
