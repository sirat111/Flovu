import { parseEuroToCents, parsePercentToBasisPoints } from '@fluvo/schemas/operator-price-list';
import { describe, expect, it } from 'vitest';
import { formatCents, formatDay, formatMoment, formatRate, inputText } from './words';

// Anzeige der Preisliste: Beträge und Satz aus ganzen Hundertsteln, Tage ohne Zeitzone, Zeitpunkte in deutscher Zeit.

describe('amounts and rates', () => {
  it.each([
    [0, '0,00 €'],
    [5, '0,05 €'],
    [50, '0,50 €'],
    [115, '1,15 €'],
    [1111, '11,11 €'],
    [123_456, '1.234,56 €'],
    [10_000_000, '100.000,00 €'],
  ])('shows %i cents as %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });

  it.each([
    [0, '0,00 %'],
    [123, '1,23 %'],
    [10_000, '100,00 %'],
  ])('shows %i basis points as %s', (rate, text) => {
    expect(formatRate(rate)).toBe(text);
  });

  it('writes input text that reads back as the same number', () => {
    for (const value of [0, 5, 50, 115, 1111, 9999, 10_000]) {
      expect(parsePercentToBasisPoints(inputText(value))).toBe(value);
    }
    for (const value of [0, 5, 115, 123_456, 10_000_000]) {
      expect(parseEuroToCents(inputText(value))).toBe(value);
    }
    expect(inputText(123_456)).toBe('1234,56');
  });
});

describe('days and moments', () => {
  it.each([
    ['2026-12-16', '16.12.2026'],
    ['2027-01-01', '01.01.2027'],
    ['0001-01-01', '01.01.0001'],
  ])('shows the day %s as %s', (day, text) => {
    expect(formatDay(day)).toBe(text);
  });

  it.each([
    ['2026-12-16T09:20:00.000Z', '16.12.2026, 10:20'],
    ['2026-11-30T23:30:00.000Z', '01.12.2026, 00:30'],
    ['2026-07-01T22:05:00.000Z', '02.07.2026, 00:05'],
  ])('shows the moment %s in German time', (moment, text) => {
    expect(formatMoment(moment)).toBe(text);
  });
});
