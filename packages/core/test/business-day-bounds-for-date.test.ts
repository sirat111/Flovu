import { businessDayBoundsForDate, businessDayBoundsUtc } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// UTC-Grenzen eines benannten Geschäftstags (Tagesgrenze Ortszeit). Der Tagesabschluss eines Vortags zählt über
// dieselbe Tagesmenge wie heute; dafür braucht er die Grenzen zu einem Datum statt zu „jetzt“. Beide Wege müssen
// für denselben Tag dieselben Grenzen nennen, auch rund um die Zeitumstellung.

const TZ = 'Europe/Berlin';

function iso(bounds: { readonly start: Date; readonly end: Date }) {
  return { start: bounds.start.toISOString(), end: bounds.end.toISOString() };
}

describe('businessDayBoundsForDate', () => {
  it('runs from the cutoff of the day to the cutoff of the next day, in local time', () => {
    expect(iso(businessDayBoundsForDate('2026-10-06', TZ, '04:00'))).toEqual({
      start: '2026-10-06T02:00:00.000Z',
      end: '2026-10-07T02:00:00.000Z',
    });
  });

  it('names the same bounds as the day that contains a moment of it', () => {
    for (const [date, moment] of [
      ['2026-10-06', '2026-10-06T10:00:00.000Z'],
      ['2026-03-28', '2026-03-28T12:00:00.000Z'],
      ['2026-10-24', '2026-10-24T12:00:00.000Z'],
    ] as const) {
      expect(iso(businessDayBoundsForDate(date, TZ, '04:00')), date).toEqual(
        iso(businessDayBoundsUtc(new Date(moment), TZ, '04:00')),
      );
    }
  });

  it('carries the clock change on the day before it (23 and 25 hours)', () => {
    const spring = businessDayBoundsForDate('2026-03-28', TZ, '04:00');
    const autumn = businessDayBoundsForDate('2026-10-24', TZ, '04:00');
    expect((spring.end.getTime() - spring.start.getTime()) / 3_600_000).toBe(23);
    expect((autumn.end.getTime() - autumn.start.getTime()) / 3_600_000).toBe(25);
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    expect(() => businessDayBoundsForDate('6.10.2026', TZ, '04:00')).toThrow(RangeError);
  });
});
