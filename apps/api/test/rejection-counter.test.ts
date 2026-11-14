import { describe, expect, it } from 'vitest';
import { createRejectionCounter } from '../src/throttle.js';

// Zaehler abgelehnter Ausweise der Drucker-Route (ADR 0058, ADR 0036 D2): Die Sperre wird VOR der Pruefung gefragt,
// ein Versuch vor dem Nachschlagen vorgemerkt und bei Erfolg wieder abgezogen. Die Uhr wird je Aufruf hereingereicht.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const WINDOW_MS = 60_000;

function at(ms: number): Date {
  return new Date(NOW.getTime() + ms);
}

describe('createRejectionCounter (clock injected)', () => {
  it('is free below the limit and reports the seconds left once the limit is recorded', () => {
    const counter = createRejectionCounter({ limit: 2, windowMs: WINDOW_MS, maxKeys: 100 });
    expect(counter.blockedFor('k', NOW)).toBeUndefined();
    counter.record('k', NOW);
    expect(counter.blockedFor('k', NOW)).toBeUndefined();
    counter.record('k', NOW);
    expect(counter.blockedFor('k', at(15_500))).toBe(45);
  });

  it('asking never counts and never stores a key', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    for (let i = 0; i < 100; i += 1) expect(counter.blockedFor(`k${i}`, NOW)).toBeUndefined();
    expect(counter.size()).toBe(0);
  });

  it('keeps other keys free', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    counter.record('k', NOW);
    expect(counter.blockedFor('k', NOW)).toBeDefined();
    expect(counter.blockedFor('other', NOW)).toBeUndefined();
  });

  it('frees the key once the window has elapsed', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    counter.record('k', NOW);
    expect(counter.blockedFor('k', at(WINDOW_MS - 1))).toBeDefined();
    expect(counter.blockedFor('k', at(WINDOW_MS))).toBeUndefined();
  });

  it('a released attempt no longer counts', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    const recordedIn = counter.record('k', NOW);
    expect(counter.blockedFor('k', NOW)).toBeDefined();
    counter.release('k', recordedIn, NOW);
    expect(counter.blockedFor('k', NOW)).toBeUndefined();
  });

  it('releasing never goes below zero and never touches a key that is not stored', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    counter.release('unknown', NOW.getTime() + WINDOW_MS, NOW);
    expect(counter.size()).toBe(0);
    const recordedIn = counter.record('k', NOW);
    counter.release('k', recordedIn, NOW);
    counter.release('k', recordedIn, NOW);
    counter.record('k', NOW);
    expect(counter.blockedFor('k', NOW)).toBeDefined();
  });

  it('a release after the window has elapsed does not lower the next window', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    const recordedIn = counter.record('k', NOW);
    counter.release('k', recordedIn, at(WINDOW_MS));
    counter.record('k', at(WINDOW_MS));
    expect(counter.blockedFor('k', at(WINDOW_MS))).toBeDefined();
  });

  it('a release does not lower a new window that another attempt opened meanwhile', () => {
    const counter = createRejectionCounter({ limit: 1, windowMs: WINDOW_MS, maxKeys: 100 });
    const recordedIn = counter.record('k', NOW);
    counter.record('k', at(WINDOW_MS));
    counter.release('k', recordedIn, at(WINDOW_MS));
    expect(counter.blockedFor('k', at(WINDOW_MS))).toBeDefined();
  });

  it('bounds the stored keys under a flood of changing keys (eviction)', () => {
    const maxKeys = 100;
    const counter = createRejectionCounter({ limit: 5, windowMs: WINDOW_MS, maxKeys });
    for (let i = 0; i < 10_000; i += 1) {
      counter.record(`k${i}`, NOW);
      expect(counter.size()).toBeLessThanOrEqual(maxKeys);
    }
    expect(counter.size()).toBe(maxKeys);
  });
});
