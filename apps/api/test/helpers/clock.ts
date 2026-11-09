import { randomBytes, randomUUID } from 'node:crypto';
import type { ApiDeps } from '../../src/deps.js';

// Uhr, die der Test von Hand vorstellt: Drossel-Fenster laufen ab, ohne dass jemand wartet.
export interface MovableClock {
  readonly deps: ApiDeps;
  advance(ms: number): void;
}

export function movableClock(start: Date): MovableClock {
  let now = start;
  return {
    deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    advance(ms: number): void {
      now = new Date(now.getTime() + ms);
    },
  };
}
