import { normalizeStreetName } from '@fluvo/schemas';
import { createHash } from 'node:crypto';

// Was sich der Server je Gespraech merkt: wie oft es schon an derselben Stelle war, damit es sich nicht im Kreis dreht,
// und die Zone, die eine Adresspruefung bestaetigt hat (ADR 0053, Nachtrag 2026-12-30). Prozesslokal wie die Drossel
// (ADR 0036 D2), in der Groesse begrenzt und am Ende des Anrufs geloescht. Geht der Stand verloren, beginnt der Zaehler
// von vorn, und das Gespraech fragt wieder nach dem Ort; geraten wird nie. Es stehen nur Saetze, Ergebnis-Codes,
// Kennungen und Hashes darin, nie Worte des Gastes.

export interface CallRepeats {
  // Zaehlt mit und nennt, das wievielte Mal es ist.
  readonly count: (what: string) => number;
  readonly forget: (what: string) => void;
  readonly confirmedZone: ConfirmedZone;
}

// Die zuletzt bestaetigte Zone des Gespraechs. Sie gilt nur zur selben Strasse, gleich wie die KI sie schreibt.
export interface ConfirmedZone {
  readonly keep: (street: string, zoneId: string) => void;
  readonly of: (street: string) => string | undefined;
  readonly drop: () => void;
}

export interface CallRepeatsStore {
  readonly of: (tenantId: string, callId: string) => CallRepeats;
  // Der Anruf ist vorbei: alles vergessen.
  readonly end: (tenantId: string, callId: string) => void;
}

export const MAX_COUNTED_CALLS = 1000;
const MAX_COUNTED_PER_CALL = 50;

interface CallMemory {
  readonly counts: Map<string, number>;
  confirmed: { readonly street: string; readonly zoneId: string } | undefined;
}

export function createCallRepeats({
  maxCalls = MAX_COUNTED_CALLS,
}: { readonly maxCalls?: number } = {}): CallRepeatsStore {
  // Der Anruf, zu dem am laengsten nichts dazukam, steht vorn und faellt zuerst heraus.
  const calls = new Map<string, CallMemory>();
  const keyOf = (tenantId: string, callId: string): string => JSON.stringify([tenantId, callId]);
  const remember = (key: string): CallMemory => {
    const memory = calls.get(key) ?? { counts: new Map<string, number>(), confirmed: undefined };
    putLast(calls, key, memory, maxCalls);
    return memory;
  };
  return {
    of: (tenantId, callId) => {
      const key = keyOf(tenantId, callId);
      return {
        count: (what) => {
          const { counts } = remember(key);
          const times = (counts.get(what) ?? 0) + 1;
          putLast(counts, what, times, MAX_COUNTED_PER_CALL);
          return times;
        },
        forget: (what) => {
          calls.get(key)?.counts.delete(what);
        },
        confirmedZone: {
          keep: (street, zoneId) => {
            remember(key).confirmed = { street: streetKey(street), zoneId };
          },
          of: (street) => {
            const confirmed = calls.get(key)?.confirmed;
            return confirmed?.street === streetKey(street) ? confirmed.zoneId : undefined;
          },
          drop: () => {
            const memory = calls.get(key);
            if (memory !== undefined) memory.confirmed = undefined;
          },
        },
      };
    },
    end: (tenantId, callId) => {
      calls.delete(keyOf(tenantId, callId));
    },
  };
}

const streetKey = (street: string): string =>
  createHash('sha256').update(normalizeStreetName(street)).digest('hex');

function putLast<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= max) return;
    map.delete(oldest);
  }
}
