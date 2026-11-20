import { retentionCutoff } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Stichtag der Loeschfrist (ADR 0066 Abschnitt 6): Kalendermonate rueckwaerts in UTC, die Uhrzeit bleibt. Gibt es den
// Tag im Zielmonat nicht, gilt dessen letzter Tag — die Frist wird nie laenger, als eingestellt.

describe('retentionCutoff', () => {
  it('goes back whole calendar months and keeps the time of day', () => {
    expect(retentionCutoff(new Date('2028-11-06T10:00:00.000Z'), 24)).toEqual(
      new Date('2026-11-06T10:00:00.000Z'),
    );
    expect(retentionCutoff(new Date('2027-01-15T23:30:00.000Z'), 1)).toEqual(
      new Date('2026-12-15T23:30:00.000Z'),
    );
  });

  it('takes the last day of the target month when the day does not exist there', () => {
    expect(retentionCutoff(new Date('2026-03-31T08:00:00.000Z'), 1)).toEqual(
      new Date('2026-02-28T08:00:00.000Z'),
    );
    expect(retentionCutoff(new Date('2028-02-29T08:00:00.000Z'), 12)).toEqual(
      new Date('2027-02-28T08:00:00.000Z'),
    );
    expect(retentionCutoff(new Date('2028-05-31T08:00:00.000Z'), 3)).toEqual(
      new Date('2028-02-29T08:00:00.000Z'),
    );
  });

  it('does not change the date it is given', () => {
    const now = new Date('2028-11-06T10:00:00.000Z');
    retentionCutoff(now, 24);
    expect(now).toEqual(new Date('2028-11-06T10:00:00.000Z'));
  });
});
