import type { AiIntakeState } from '@fluvo/schemas';
import type { AiIntakeApi, ReadAiIntakeOutcome, SetAiIntakeOutcome } from '../api/ai-intake';

// Testhelfer für den Schalter der KI-Annahme: feste Zustände (Zeitzone Berlin) und ein API-Double, das Antworten der
// Reihe nach gibt, Aufrufe mitschreibt und auf Wunsch eine Antwort zurückhält.

export const TZ = 'Europe/Berlin';
// Donnerstag 2026-12-17, 11:00 Berlin.
export const NOW = new Date('2026-12-17T10:00:00.000Z');

export const ACTIVE: AiIntakeState = {
  decision: 'active',
  switched_on: true,
  opening: { outcome: 'open', next_step: 'proceed', open_until: '22:00' },
};
export const OFF: AiIntakeState = {
  decision: 'switched_off',
  switched_on: false,
  opening: { outcome: 'open', next_step: 'proceed', open_until: '22:00' },
};
// Eingeschaltet, aber in der Mittagspause: öffnet heute um 17:00 Berlin.
export const CLOSED: AiIntakeState = {
  decision: 'closed',
  switched_on: true,
  opening: {
    outcome: 'closed',
    next_step: 'inform_closed',
    reopens_at: '2026-12-17T16:00:00.000Z',
    timezone: TZ,
  },
};

// Ein gelesener Stand mit der Uhrzeit des Servers, zu der er gilt; ohne Angabe `NOW`.
export function ok(state: AiIntakeState, serverTime: Date = NOW): ReadAiIntakeOutcome {
  return { status: 'ok', state, serverTime };
}

export interface FakeAiIntakeApi extends AiIntakeApi {
  readonly reads: number;
  readonly sets: readonly boolean[];
  // Hält die nächste Antwort auf `set` zurück, bis `release` sie freigibt.
  holdNextSet(): () => void;
  // Ebenso für das nächste `read`.
  holdNextRead(): () => void;
}

function gateOf(): { readonly gate: Promise<void>; readonly release: () => void } {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release: () => release() };
}

export function fakeAiIntakeApi(
  reads: readonly ReadAiIntakeOutcome[],
  sets: readonly SetAiIntakeOutcome[] = [{ status: 'ok', changed: true }],
): FakeAiIntakeApi {
  let readCount = 0;
  const sent: boolean[] = [];
  let gate: Promise<void> | null = null;
  let readGate: Promise<void> | null = null;
  return {
    get reads() {
      return readCount;
    },
    get sets() {
      return [...sent];
    },
    holdNextSet() {
      const held = gateOf();
      gate = held.gate;
      return held.release;
    },
    holdNextRead() {
      const held = gateOf();
      readGate = held.gate;
      return held.release;
    },
    async read() {
      const answer = reads[Math.min(readCount, reads.length - 1)] ?? { status: 'failed' as const };
      readCount += 1;
      const waiting = readGate;
      readGate = null;
      if (waiting !== null) await waiting;
      return answer;
    },
    async set(enabled) {
      const answer = sets[Math.min(sent.length, sets.length - 1)] ?? {
        status: 'unclear' as const,
      };
      sent.push(enabled);
      const waiting = gate;
      gate = null;
      if (waiting !== null) await waiting;
      return answer;
    },
  };
}
