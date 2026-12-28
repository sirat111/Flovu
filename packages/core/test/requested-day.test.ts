import { requestedDateOf, requestedInstantOf, spokenClockOf } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Welcher Kalendertag gemeint ist, wenn ein Gast „heute“, „morgen“ oder einen Wochentag sagt, und welche Uhrzeit er
// genannt hat. Das Datum rechnet nur der Server, in der Zeitzone des Restaurants; ein Wochentag ist der naechste dieses
// Namens, also hoechstens sieben Tage weit. Rein, Uhr und Zeitzone kommen herein. 2026-10-06 ist ein Dienstag.

const BERLIN = 'Europe/Berlin';
const CUTOFF = '04:00';
// Wanduhr in Berlin, bis zur Zeitumstellung am 25.10. UTC+2.
const berlin = (day: string, clock: string): Date => new Date(`${day}T${clock}:00.000+02:00`);
const TUESDAY_NOON = berlin('2026-10-06', '12:00');

const on = (
  day: Parameters<typeof requestedDateOf>[0],
  time: string | null,
  now: Date = TUESDAY_NOON,
  timezone: string = BERLIN,
): string => requestedDateOf(day, time, { timezone, business_day_cutoff: CUTOFF }, now);

describe('the calendar day a guest means', () => {
  it('reads today and tomorrow from the clock of the restaurant', () => {
    expect(on('today', '19:00')).toBe('2026-10-06');
    expect(on('tomorrow', '19:00')).toBe('2026-10-07');
  });

  it('takes the next day of that name', () => {
    expect(on('mittwoch', '19:00')).toBe('2026-10-07');
    expect(on('freitag', '19:00')).toBe('2026-10-09');
    expect(on('sonntag', '19:00')).toBe('2026-10-11');
    expect(on('montag', '19:00')).toBe('2026-10-12');
  });

  it('means today by the name of today as long as the time is still to come', () => {
    expect(on('dienstag', '19:00')).toBe('2026-10-06');
    expect(on('dienstag', null)).toBe('2026-10-06');
  });

  it('means the day in a week by the name of today once the time has passed, never further', () => {
    expect(on('dienstag', '11:00')).toBe('2026-10-13');
    // Genau jetzt ist vorbei: Eine Wunschzeit liegt in der Zukunft.
    expect(on('dienstag', '12:00')).toBe('2026-10-13');
  });

  it('keeps today for a time of today that has passed: that is for the guest to correct', () => {
    expect(on('today', '11:00')).toBe('2026-10-06');
  });

  it('puts a time after midnight, said in the evening, on the night ahead', () => {
    const late = berlin('2026-10-06', '23:00');
    expect(on('today', '00:30', late)).toBe('2026-10-07');
    expect(on('dienstag', '00:30', late)).toBe('2026-10-07');
    // Kurz nach Mitternacht ist der neue Tag „heute“.
    expect(on('today', '00:30', berlin('2026-10-07', '00:10'))).toBe('2026-10-07');
    expect(on('today', '19:00', berlin('2026-10-07', '00:10'))).toBe('2026-10-07');
  });

  it('does not jump to the next night when the time has passed in the running one', () => {
    const night = berlin('2026-10-07', '01:00');
    expect(on('today', '00:30', night)).toBe('2026-10-07');
    expect(on('mittwoch', '00:30', night)).toBe('2026-10-14');
  });

  it('counts from the calendar day of the restaurant, not from UTC', () => {
    // 01:30 am Mittwoch in Berlin ist noch Dienstag in UTC.
    const afterMidnight = berlin('2026-10-07', '01:30');
    expect(on('tomorrow', '19:00', afterMidnight)).toBe('2026-10-08');
    expect(on('tomorrow', '19:00', afterMidnight, 'UTC')).toBe('2026-10-07');
  });

  it('crosses the end of the month and of the year', () => {
    const newYearsEve = new Date('2026-12-31T12:00:00.000+01:00');
    expect(on('tomorrow', '19:00', newYearsEve)).toBe('2027-01-01');
    expect(on('mittwoch', '19:00', newYearsEve)).toBe('2027-01-06');
  });

  it('keeps the wall clock across the change to winter time', () => {
    const thursday = berlin('2026-10-22', '12:00');
    const date = on('montag', '19:00', thursday);
    expect(date).toBe('2026-10-26');
    expect(requestedInstantOf({ date, time: '19:00' }, BERLIN).toISOString()).toBe(
      '2026-10-26T18:00:00.000Z',
    );
  });

  it('never lies further ahead than seven days, whatever day and time', () => {
    const days = [
      'today',
      'tomorrow',
      'montag',
      'dienstag',
      'mittwoch',
      'donnerstag',
      'freitag',
      'samstag',
      'sonntag',
    ] as const;
    const start = Date.parse('2026-10-06T00:00:00.000Z');
    for (const day of days) {
      for (const time of ['00:30', '03:59', '04:00', '12:00', '23:59']) {
        const ahead = (Date.parse(`${on(day, time)}T00:00:00.000Z`) - start) / 86_400_000;
        expect(ahead, `${day} ${time}`).toBeGreaterThanOrEqual(0);
        expect(ahead, `${day} ${time}`).toBeLessThanOrEqual(7);
      }
    }
  });
});

describe('the time a guest means', () => {
  it.each([
    ['19:00', '19:00'],
    ['7:30', '07:30'],
    ['19', '19:00'],
    ['19 Uhr', '19:00'],
    ['19 uhr 30', '19:30'],
    ['19:30 Uhr', '19:30'],
    ['19.30', '19:30'],
    [' 0:15 ', '00:15'],
  ])('reads %j as %s', (spoken, clock) => {
    expect(spokenClockOf(spoken)).toBe(clock);
  });

  it.each(['24:00', '19:60', 'halb acht', 'abends', '18-20', '19:0', '1900', '', '-1', '19:30:15'])(
    'does not guess %j',
    (spoken) => {
      expect(spokenClockOf(spoken)).toBeUndefined();
    },
  );
});
