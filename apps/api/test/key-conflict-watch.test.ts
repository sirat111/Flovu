import { describe, expect, it } from 'vitest';
import { createKeyConflictWatch } from '../src/key-conflict-watch.js';

// Derselbe Idempotenz-Schluessel gleichzeitig in zwei Anfragen ist ein seltener, harmloser Zufall: einmal je Restaurant
// und Route im Log genuegt. Kommt derselbe Konflikt fuer dasselbe Restaurant und dieselbe Route in kurzer Folge immer
// wieder, steckt eher ein Fehler dahinter: Dann geht genau eine Meldung je Zeitfenster auf den Meldeweg. Der Zustand ist
// je Restaurant getrennt und in der Groesse begrenzt. Die Uhr wird hereingereicht; erfundene IDs.

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ROUTE = '/api/offers';
const OTHER_ROUTE = '/api/offers/:id';
const T0 = new Date('2026-11-16T11:00:00.000Z');
const CONFIG = { threshold: 3, windowMs: 60_000, maxKeys: 4 };

const at = (ms: number): Date => new Date(T0.getTime() + ms);

describe('createKeyConflictWatch', () => {
  it('warns once per restaurant and route', () => {
    const watch = createKeyConflictWatch(CONFIG);
    expect(watch.conflict(A, ROUTE, at(0)).warn).toBe(true);
    expect(watch.conflict(A, ROUTE, at(120_000)).warn).toBe(false);
    expect(watch.conflict(A, OTHER_ROUTE, at(0)).warn).toBe(true);
    expect(watch.conflict(B, ROUTE, at(0)).warn).toBe(true);
  });

  it('reports exactly once when the conflict repeats up to the threshold within the window', () => {
    const watch = createKeyConflictWatch(CONFIG);
    const reports = [0, 1_000, 2_000, 3_000, 4_000].map(
      (ms) => watch.conflict(A, ROUTE, at(ms)).report,
    );
    expect(reports).toEqual([false, false, true, false, false]);
  });

  it('counts afresh in the next window and reports again', () => {
    const watch = createKeyConflictWatch(CONFIG);
    for (const ms of [0, 1_000, 2_000]) watch.conflict(A, ROUTE, at(ms));
    const next = [60_000, 61_000, 62_000].map((ms) => watch.conflict(A, ROUTE, at(ms)).report);
    expect(next).toEqual([false, false, true]);
  });

  it('never reports conflicts that lie further apart than the window', () => {
    const watch = createKeyConflictWatch(CONFIG);
    const reports = [0, 60_000, 120_000, 180_000].map(
      (ms) => watch.conflict(A, ROUTE, at(ms)).report,
    );
    expect(reports).toEqual([false, false, false, false]);
  });

  it('keeps restaurants and routes apart: conflicts of A never count for B or another route', () => {
    const watch = createKeyConflictWatch(CONFIG);
    watch.conflict(A, ROUTE, at(0));
    watch.conflict(A, ROUTE, at(1));
    expect(watch.conflict(B, ROUTE, at(2)).report).toBe(false);
    expect(watch.conflict(A, OTHER_ROUTE, at(3)).report).toBe(false);
    expect(watch.conflict(A, ROUTE, at(4)).report).toBe(true);
  });

  it('remembers a bounded number of restaurants and routes', () => {
    const watch = createKeyConflictWatch(CONFIG);
    for (let i = 0; i < 50; i += 1) {
      watch.conflict(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, ROUTE, at(i));
    }
    expect(watch.size()).toBeLessThanOrEqual(CONFIG.maxKeys);
  });
});
