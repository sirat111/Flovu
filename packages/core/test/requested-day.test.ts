import {
  requestedDateOf,
  requestedInstantOf,
  requestedTimeCheckOf,
  spokenClockOf,
  type DatedClosure,
  type OpeningWindow,
} from '@fluvo/core';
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

// „Uebermorgen“ ist der uebernaechste Kalendertag des Restaurants, gleich welche Uhrzeit der Gast nennt.
describe('the day after tomorrow', () => {
  // Der Kalendertag an der Wanduhr des Restaurants, unabhaengig von der Rechnung im Kern.
  const wallDate = (now: Date, timezone: string = BERLIN): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  const daysBetween = (from: string, to: string): number =>
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;

  it('is two calendar days after today, whatever time the guest names', () => {
    expect(on('day_after_tomorrow', '19:00')).toBe('2026-10-08');
    expect(on('day_after_tomorrow', null)).toBe('2026-10-08');
    // Heute schon vorbei aendert nichts: Uebermorgen liegt immer vor ihm.
    expect(on('day_after_tomorrow', '11:00')).toBe('2026-10-08');
    expect(on('day_after_tomorrow', '00:30', berlin('2026-10-06', '23:00'))).toBe('2026-10-08');
  });

  it('counts from the calendar day of the restaurant shortly after midnight, not from UTC', () => {
    // 00:10 am Mittwoch in Berlin ist noch Dienstag in UTC.
    const afterMidnight = berlin('2026-10-07', '00:10');
    expect(on('day_after_tomorrow', '19:00', afterMidnight)).toBe('2026-10-09');
    expect(on('day_after_tomorrow', '19:00', afterMidnight, 'UTC')).toBe('2026-10-08');
  });

  it('crosses the end of the month and of the year', () => {
    expect(on('day_after_tomorrow', '19:00', new Date('2026-10-30T12:00:00.000+01:00'))).toBe(
      '2026-11-01',
    );
    expect(on('day_after_tomorrow', '19:00', new Date('2026-12-30T12:00:00.000+01:00'))).toBe(
      '2027-01-01',
    );
    expect(on('day_after_tomorrow', '19:00', new Date('2026-12-31T23:30:00.000+01:00'))).toBe(
      '2027-01-02',
    );
  });

  it('keeps the wall clock across the change to winter time on 25 October', () => {
    // Freitag vor der Umstellung: Uebermorgen ist der Tag mit 25 Stunden.
    expect(on('day_after_tomorrow', '19:00', berlin('2026-10-23', '12:00'))).toBe('2026-10-25');
    const saturdayNight = berlin('2026-10-24', '23:30');
    const date = on('day_after_tomorrow', '19:00', saturdayNight);
    expect(date).toBe('2026-10-26');
    expect(requestedInstantOf({ date, time: '19:00' }, BERLIN).toISOString()).toBe(
      '2026-10-26T18:00:00.000Z',
    );
    // In der doppelten Stunde, schon nach der Umstellung.
    expect(on('day_after_tomorrow', '19:00', new Date('2026-10-25T02:30:00.000+01:00'))).toBe(
      '2026-10-27',
    );
  });

  it('never lies further ahead than seven days, at every hour around the change of time', () => {
    const start = Date.parse('2026-10-22T00:00:00.000Z');
    for (let hour = 0; hour < 7 * 24; hour += 1) {
      const now = new Date(start + hour * 3_600_000);
      for (const time of ['00:30', '03:59', '04:00', '12:00', '23:59', null]) {
        const ahead = daysBetween(wallDate(now), on('day_after_tomorrow', time, now));
        expect(ahead, `${now.toISOString()} ${String(time)}`).toBe(2);
        expect(ahead).toBeLessThanOrEqual(7);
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

// Dasselbe Urteil wie in der Annahme, nur ohne Datenbank: Uhr, Oeffnungszeiten und Ausnahmen kommen herein. Geoeffnet
// Dienstag bis Sonntag 17 bis 22 Uhr, Montag ist Ruhetag.
describe('the requested time, judged without the database', () => {
  const EVENINGS: readonly OpeningWindow[] = [2, 3, 4, 5, 6, 0].map((weekday) => ({
    weekday,
    open_time: '17:00',
    close_time: '22:00',
  }));
  const rules = (closures: readonly DatedClosure[] = []) => ({
    clock: { timezone: BERLIN, business_day_cutoff: CUTOFF },
    windows: EVENINGS,
    closures,
  });
  const judge = (
    said: Parameters<typeof requestedTimeCheckOf>[0],
    closures: readonly DatedClosure[] = [],
  ) => requestedTimeCheckOf(said, rules(closures), TUESDAY_NOON);
  const askTime = { next_step: 'ask_time' } as const;

  it('has nothing to say when the guest names no time', () => {
    expect(judge({})).toBeUndefined();
    expect(judge({ day: 'none' })).toBeUndefined();
  });

  it('asks for the day when only a time is named, never dropping it silently', () => {
    expect(judge({ time: '19:00' })).toEqual({ outcome: 'day_missing', ...askTime });
    expect(judge({ day: 'none', time: '19:00' })).toEqual({ outcome: 'day_missing', ...askTime });
  });

  it('hands a day too far ahead to a person', () => {
    expect(judge({ day: 'later' })).toEqual({
      outcome: 'preorder_too_far',
      next_step: 'hand_to_human',
    });
    expect(judge({ day: 'later', time: '18:00' })).toMatchObject({ outcome: 'preorder_too_far' });
  });

  it('names the rest day and why it is closed', () => {
    expect(judge({ day: 'montag', time: '19:00' })).toEqual({
      outcome: 'rest_day',
      ...askTime,
      date: '2026-10-12',
      reason: 'ruhetag',
    });
    const holiday: DatedClosure = {
      kind: 'urlaub',
      date_from: '2026-10-09',
      date_to: '2026-10-09',
      special_open: null,
      special_close: null,
    };
    expect(judge({ day: 'freitag', time: '19:00' }, [holiday])).toEqual({
      outcome: 'rest_day',
      ...askTime,
      date: '2026-10-09',
      reason: 'urlaub',
    });
  });

  it('names the hours of a day that is closed at the time named', () => {
    expect(judge({ day: 'tomorrow', time: '15:00' })).toEqual({
      outcome: 'closed_at_time',
      ...askTime,
      date: '2026-10-07',
      hours: [{ open: '17:00', close: '22:00' }],
    });
  });

  it('says when the time has passed today', () => {
    expect(judge({ day: 'today', time: '11:00' })).toEqual({ outcome: 'time_past', ...askTime });
  });

  it('asks for the time when it is missing or cannot be read', () => {
    expect(judge({ day: 'tomorrow' })).toEqual({ outcome: 'time_missing', ...askTime });
    expect(judge({ day: 'tomorrow', time: 'halb acht' })).toEqual({
      outcome: 'time_missing',
      ...askTime,
    });
  });

  it('accepts an open time with the date of the restaurant', () => {
    expect(judge({ day: 'tomorrow', time: '19 Uhr' })).toEqual({
      outcome: 'ok',
      next_step: 'proceed',
      requested_time: { date: '2026-10-07', time: '19:00' },
    });
    expect(judge({ day: 'dienstag', time: '19:30' })).toEqual({
      outcome: 'ok',
      next_step: 'proceed',
      requested_time: { date: '2026-10-06', time: '19:30' },
    });
  });
});
