import { describe, expect, it } from 'vitest';
import { OrderStatusSchema, TERMINAL_STATES } from '@fluvo/schemas';
import { STATUS_LABEL } from './status-labels';

// Der Stand einer Bestellung erscheint immer als Wort, nie als Code und nie nur als Farbe. Die
// Zuordnung deckt jede Variante der Status-Union ab; die Wörter sind eindeutig.

describe('STATUS_LABEL', () => {
  for (const status of OrderStatusSchema.options) {
    it(`hat für ${status} ein Wort, das nicht der Code ist`, () => {
      const label = STATUS_LABEL[status];
      expect(typeof label).toBe('string');
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).not.toBe(status);
      expect(label).not.toContain('_');
    });
  }

  it('unterscheidet alle Endzustände mit eigenen Wörtern', () => {
    const words = TERMINAL_STATES.map((status) => STATUS_LABEL[status]);
    expect(new Set(words).size).toBe(TERMINAL_STATES.length);
  });

  it('nennt geliefert, übergeben und storniert so, wie die Annahme es sagt', () => {
    expect(STATUS_LABEL.delivered).toBe('Geliefert');
    expect(STATUS_LABEL.handed_over).toBe('Übergeben');
    expect(STATUS_LABEL.cancelled).toBe('Storniert');
    expect(STATUS_LABEL.received).toBe('Offen');
  });
});
