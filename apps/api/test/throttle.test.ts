import { describe, expect, it } from 'vitest';
import { createThrottle, createWindowGate } from '../src/throttle.js';

// Prozesslokale In-Memory-Drossel (ADR 0036 D2). Uhr wird je Aufruf hereingereicht (keine echten
// Wartezeiten). `hit` sagt, OB gebremst wurde und WARUM (Pro-Schluessel-Limit oder globaler Deckel) und
// ob diese Bremsung die EINE Warnung des Fensters ausloesen soll (damit eine Flut das Log nicht flutet).

const NOW = new Date('2026-10-06T10:00:00.000Z');

describe('createThrottle (clock injected)', () => {
  it('allows N hits per key within the window and limits the N+1-th', () => {
    const throttle = createThrottle({
      limit: 5,
      windowMs: 60_000,
      maxKeys: 1_000,
      globalLimit: 1e9,
    });
    for (let i = 0; i < 5; i += 1) {
      expect(throttle.hit('device-hash-a', NOW).allowed).toBe(true);
    }
    expect(throttle.hit('device-hash-a', NOW).allowed).toBe(false);
  });

  it('counts each key separately', () => {
    const throttle = createThrottle({
      limit: 2,
      windowMs: 60_000,
      maxKeys: 1_000,
      globalLimit: 1e9,
    });
    expect(throttle.hit('key-a', NOW).allowed).toBe(true);
    expect(throttle.hit('key-a', NOW).allowed).toBe(true);
    expect(throttle.hit('key-a', NOW).allowed).toBe(false);
    // Ein anderer Schluessel hat sein eigenes Kontingent.
    expect(throttle.hit('key-b', NOW).allowed).toBe(true);
  });

  it('allows again once the window has elapsed', () => {
    const throttle = createThrottle({
      limit: 3,
      windowMs: 60_000,
      maxKeys: 1_000,
      globalLimit: 1e9,
    });
    for (let i = 0; i < 3; i += 1) throttle.hit('key-a', NOW);
    expect(throttle.hit('key-a', NOW).allowed).toBe(false);
    const afterWindow = new Date(NOW.getTime() + 60_000 + 1);
    expect(throttle.hit('key-a', afterWindow).allowed).toBe(true);
  });

  it('applies a global cap across all keys and names the reason', () => {
    const throttle = createThrottle({
      limit: 100,
      windowMs: 60_000,
      maxKeys: 1_000,
      globalLimit: 3,
    });
    expect(throttle.hit('key-a', NOW).allowed).toBe(true);
    expect(throttle.hit('key-b', NOW).allowed).toBe(true);
    expect(throttle.hit('key-c', NOW).allowed).toBe(true);
    // Vierter Treffer auf einem frischen Schluessel: unter dem Pro-Schluessel-Limit, aber der globale
    // Deckel ist erreicht → abgewiesen, Begruendung „global_limited".
    expect(throttle.hit('key-d', NOW)).toMatchObject({
      allowed: false,
      reason: 'global_limited',
    });
  });

  it('distinguishes the per-key limit from the global cap', () => {
    const throttle = createThrottle({
      limit: 1,
      windowMs: 60_000,
      maxKeys: 1_000,
      globalLimit: 1e9,
    });
    expect(throttle.hit('key-a', NOW).allowed).toBe(true);
    expect(throttle.hit('key-a', NOW)).toMatchObject({
      allowed: false,
      reason: 'key_limited',
      logGlobalCap: false,
    });
  });

  it('signals the global-cap log at most once per window', () => {
    const throttle = createThrottle({
      limit: 100,
      windowMs: 60_000,
      maxKeys: 1_000,
      globalLimit: 1,
    });
    // Erster Treffer verbraucht den einen globalen Platz.
    expect(throttle.hit('key-a', NOW).allowed).toBe(true);
    // Erste globale Bremsung → genau diese eine loggt.
    expect(throttle.hit('key-b', NOW)).toMatchObject({
      allowed: false,
      reason: 'global_limited',
      logGlobalCap: true,
    });
    // Weitere im selben Fenster bremsen weiter, loggen aber nicht erneut.
    expect(throttle.hit('key-c', NOW)).toMatchObject({
      allowed: false,
      reason: 'global_limited',
      logGlobalCap: false,
    });
    // Neues Fenster: wieder ein globaler Platz, dann wieder genau eine Log-Bremsung.
    const next = new Date(NOW.getTime() + 60_000 + 1);
    expect(throttle.hit('key-a', next).allowed).toBe(true);
    expect(throttle.hit('key-b', next)).toMatchObject({
      allowed: false,
      reason: 'global_limited',
      logGlobalCap: true,
    });
  });

  it('bounds the stored key space under a flood of random keys (eviction)', () => {
    const maxKeys = 100;
    const throttle = createThrottle({ limit: 5, windowMs: 60_000, maxKeys, globalLimit: 1e9 });
    for (let i = 0; i < 10_000; i += 1) {
      throttle.hit(`flood-key-${i}`, NOW);
    }
    expect(throttle.size()).toBeLessThanOrEqual(maxKeys);
  });
});

describe('createWindowGate', () => {
  it('opens once per window and key, so one tenant never takes the warning of another', () => {
    const gate = createWindowGate(60_000, 2);
    const at = (seconds: number) => new Date(seconds * 1_000);
    expect(gate.firstInWindow(at(0), 'a')).toBe(true);
    expect(gate.firstInWindow(at(1), 'a')).toBe(false);
    expect(gate.firstInWindow(at(1), 'b')).toBe(true);
    expect(gate.firstInWindow(at(61), 'a')).toBe(true);
  });
});
