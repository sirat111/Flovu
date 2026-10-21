import { businessDayBoundsUtc } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// UTC-Grenzen des Geschaeftstags (Tagesgrenze 04:00 Ortszeit) rund um die Zeitumstellung in
// Europe/Berlin. Die Umstellung passiert um 02:00/03:00 Ortszeit, also VOR der Tagesgrenze 04:00 —
// deshalb traegt der betroffene Geschaeftstag den Sprung am VORTAG (23 h bzw. 25 h), nicht am
// Kalendertag der Umstellung selbst.

const TZ = 'Europe/Berlin';

function bounds(nowIso: string): { start: string; end: string; hours: number } {
  const { start, end } = businessDayBoundsUtc(new Date(nowIso), TZ, '04:00');
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    hours: (end.getTime() - start.getTime()) / 3_600_000,
  };
}

describe('businessDayBoundsUtc across the spring-forward change (2026-03-29, 02:00→03:00)', () => {
  it('the day before (2026-03-28) is a 23-hour business day', () => {
    // Start 04:00 CET (+1) = 03:00Z; Ende 04:00 CEST (+2) am 29. = 02:00Z.
    expect(bounds('2026-03-28T12:00:00.000Z')).toEqual({
      start: '2026-03-28T03:00:00.000Z',
      end: '2026-03-29T02:00:00.000Z',
      hours: 23,
    });
  });

  it('the change day itself (2026-03-29) is a normal 24-hour business day (cutoff is after the jump)', () => {
    expect(bounds('2026-03-29T12:00:00.000Z')).toEqual({
      start: '2026-03-29T02:00:00.000Z',
      end: '2026-03-30T02:00:00.000Z',
      hours: 24,
    });
  });
});

describe('businessDayBoundsUtc across the fall-back change (2026-10-25, 03:00→02:00)', () => {
  it('the day before (2026-10-24) is a 25-hour business day', () => {
    // Start 04:00 CEST (+2) = 02:00Z; Ende 04:00 CET (+1) am 25. = 03:00Z.
    expect(bounds('2026-10-24T12:00:00.000Z')).toEqual({
      start: '2026-10-24T02:00:00.000Z',
      end: '2026-10-25T03:00:00.000Z',
      hours: 25,
    });
  });

  it('the change day itself (2026-10-25) is a normal 24-hour business day (cutoff is after the fall-back)', () => {
    expect(bounds('2026-10-25T12:00:00.000Z')).toEqual({
      start: '2026-10-25T03:00:00.000Z',
      end: '2026-10-26T03:00:00.000Z',
      hours: 24,
    });
  });
});
