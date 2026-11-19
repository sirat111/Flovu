import { describe, expect, it } from 'vitest';
// Die Pruefsumme der Belag-Namen steht in gespeicherten Ereignissen und entscheidet ueber Wiederholungen (ADR 0052).
// Feste Werte halten die Serialisierung fest: Aendert sie sich, scheitern sonst Wiederholungen alter Anfragen still.
import { toppingsSha256 } from '../src/combo-maintenance-rule.js';

describe('toppingsSha256', () => {
  it('hashes no toppings to the digest of an empty JSON list', () => {
    expect(toppingsSha256([])).toBe(
      '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945',
    );
  });

  it('hashes sorted, normalized names as a JSON list', () => {
    expect(toppingsSha256(['mais', 'salami'])).toBe(
      '5e443d88f65407f539e53e8b322e245b2241ceb1ca11cd205e3e98efe017d844',
    );
  });
});
