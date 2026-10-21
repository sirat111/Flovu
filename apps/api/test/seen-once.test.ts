import { describe, expect, it } from 'vitest';
import { createSeenOnce } from '../src/seen-once.js';

// Begrenzte Merkmenge fuer „nur einmal protokollieren": meldet einen Schluessel beim ersten Mal als
// neu und danach nicht mehr. Damit sie im laufenden Prozess nicht unbegrenzt waechst, vergisst sie
// bei Ueberschreiten der Kapazitaet aeltere Schluessel (die dann erneut als neu gelten duerfen).

describe('createSeenOnce — bounded first-occurrence memory', () => {
  it('reports a key as new only the first time', () => {
    const firstTime = createSeenOnce(10);
    expect(firstTime('order-a')).toBe(true);
    expect(firstTime('order-a')).toBe(false);
    expect(firstTime('order-b')).toBe(true);
    expect(firstTime('order-b')).toBe(false);
  });

  it('forgets older keys once the capacity is exceeded, but keeps the most recent one', () => {
    const firstTime = createSeenOnce(2);
    expect(firstTime('order-a')).toBe(true);
    expect(firstTime('order-b')).toBe(true);
    expect(firstTime('order-c')).toBe(true);
    // Der zuletzt gemerkte Schluessel bleibt bekannt ...
    expect(firstTime('order-c')).toBe(false);
    // ... der aelteste ist vergessen und gilt wieder als neu.
    expect(firstTime('order-a')).toBe(true);
  });
});
