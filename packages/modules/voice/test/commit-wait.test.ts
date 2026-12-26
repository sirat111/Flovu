import { describe, expect, it } from 'vitest';
import { commitWaitMs, countdownFrom } from '../src/commit-wait.js';

// Wie lange das Festschreiben warten darf: die Restzeit des Aufrufs ohne den Teil fuer die Antwort, nie weniger als an
// jeder anderen Wartestelle.

const LOCK_MS = 650;

describe('commitWaitMs', () => {
  it.each([
    [6_000, 5_900],
    [2_000.9, 1_900],
    [751, 651],
  ])('leaves room for the answer: %d ms left, %d ms to wait', (remaining, expected) => {
    expect(commitWaitMs(remaining, LOCK_MS)).toBe(expected);
  });

  it.each([750, 100, 0, -4_000])(
    'never waits shorter than for any other lock: %d ms left',
    (remaining) => {
      expect(commitWaitMs(remaining, LOCK_MS)).toBe(LOCK_MS);
    },
  );
});

describe('countdownFrom', () => {
  it('counts down from the moment of the call, also past the deadline', () => {
    let now = 40_000;
    const remaining = countdownFrom(2_000, () => now);
    expect(remaining()).toBe(2_000);
    now += 1_500;
    expect(remaining()).toBe(500);
    now += 1_000;
    expect(remaining()).toBe(-500);
  });
});
