import { describe, expect, it } from 'vitest';
import { createIpThrottle, createWindowGate } from '../src/throttle.js';

// Zaehler je Quell-IP ohne globalen Deckel (ADR 0036 D2, Muster ADR 0045 Punkt 7). Die Uhr wird je
// Aufruf hereingereicht. Die Adressen stammen aus den Dokumentationsbereichen und sind erfunden.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const WINDOW_MS = 60_000;

describe('createIpThrottle (clock injected)', () => {
  it('allows the limit per address and blocks the next hit', () => {
    const throttle = createIpThrottle({ limit: 3, windowMs: WINDOW_MS, maxKeys: 100 });
    for (let i = 0; i < 3; i += 1) {
      expect(throttle.hit('192.0.2.1', NOW).allowed).toBe(true);
    }
    expect(throttle.hit('192.0.2.1', NOW).allowed).toBe(false);
  });

  it('has no cap across addresses: one flooding address never blocks another', () => {
    const throttle = createIpThrottle({ limit: 2, windowMs: WINDOW_MS, maxKeys: 100 });
    for (let i = 0; i < 10_000; i += 1) throttle.hit('192.0.2.1', NOW);
    expect(throttle.hit('192.0.2.1', NOW).allowed).toBe(false);
    expect(throttle.hit('198.51.100.1', NOW).allowed).toBe(true);
  });

  it('allows again once the window has elapsed', () => {
    const throttle = createIpThrottle({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    expect(throttle.hit('192.0.2.1', NOW).allowed).toBe(true);
    expect(throttle.hit('192.0.2.1', NOW).allowed).toBe(false);
    const afterWindow = new Date(NOW.getTime() + WINDOW_MS);
    expect(throttle.hit('192.0.2.1', afterWindow).allowed).toBe(true);
  });

  it('reports the seconds until the window of the blocked address ends', () => {
    const throttle = createIpThrottle({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    expect(throttle.hit('192.0.2.1', NOW).allowed).toBe(true);
    const later = new Date(NOW.getTime() + 45_500);
    expect(throttle.hit('192.0.2.1', later)).toMatchObject({
      allowed: false,
      retryAfterSeconds: 15,
    });
  });

  it('signals the warning once per window, however many addresses are blocked', () => {
    const throttle = createIpThrottle({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    throttle.hit('192.0.2.1', NOW);
    throttle.hit('192.0.2.2', NOW);
    expect(throttle.hit('192.0.2.1', NOW).logCap).toBe(true);
    expect(throttle.hit('192.0.2.1', NOW).logCap).toBe(false);
    expect(throttle.hit('192.0.2.2', NOW).logCap).toBe(false);
    // Ein erlaubter Treffer loest nie eine Warnung aus.
    expect(throttle.hit('192.0.2.3', NOW).logCap).toBe(false);

    const next = new Date(NOW.getTime() + WINDOW_MS);
    throttle.hit('192.0.2.1', next);
    expect(throttle.hit('192.0.2.1', next).logCap).toBe(true);
  });

  it('bounds the stored addresses under a flood of changing addresses (eviction)', () => {
    const maxKeys = 100;
    const throttle = createIpThrottle({ limit: 5, windowMs: WINDOW_MS, maxKeys });
    for (let i = 0; i < 10_000; i += 1) {
      throttle.hit(`203.0.113.${i % 256}-${i}`, NOW);
      expect(throttle.size()).toBeLessThanOrEqual(maxKeys);
    }
    expect(throttle.size()).toBe(maxKeys);
  });
});

describe('createWindowGate (clock injected)', () => {
  it('opens once per window', () => {
    const gate = createWindowGate(WINDOW_MS);
    expect(gate.firstInWindow(NOW)).toBe(true);
    expect(gate.firstInWindow(NOW)).toBe(false);
    expect(gate.firstInWindow(new Date(NOW.getTime() + WINDOW_MS - 1))).toBe(false);
    expect(gate.firstInWindow(new Date(NOW.getTime() + WINDOW_MS))).toBe(true);
  });
});
