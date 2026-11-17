import { describe, expect, it } from 'vitest';
// Wochentag eines Kalenderdatums, 0 = Sonntag wie `opening_hours.weekday`. Ein unmoegliches Datum ist ein
// Programmfehler und wirft, statt still auf einen anderen Tag zu rutschen.
import { weekdayOf } from '../src/opening-hours-rule.js';

describe('weekdayOf', () => {
  it('returns the weekday of a valid date', () => {
    expect(weekdayOf('2026-11-15')).toBe(0);
    expect(weekdayOf('2026-11-16')).toBe(1);
    expect(weekdayOf('2026-11-14')).toBe(6);
    expect(weekdayOf('2028-02-29')).toBe(2);
  });

  it('throws on a day that does not exist in the month', () => {
    expect(() => weekdayOf('2026-02-30')).toThrow(RangeError);
    expect(() => weekdayOf('2026-02-29')).toThrow(RangeError);
  });

  it('throws on a month that does not exist', () => {
    expect(() => weekdayOf('2026-13-01')).toThrow(RangeError);
  });
});
