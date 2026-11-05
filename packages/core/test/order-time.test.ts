import { describe, expect, it } from 'vitest';
import {
  businessClockInstant,
  dueAtOf,
  isOnRaster,
  rasterOf,
  rasterValues,
  requestedInstantOf,
  requestedTimeStateOf,
  type DatedClosure,
  type OpeningWindow,
} from '@fluvo/core';

// Reine Zeitregeln der Bestellung (FA-05 Schritt 5 und 1c): das Raster, die Faelligkeit und die Wunschzeit.
// Uhr und Zeitzone kommen herein. 2026-11-07 ist ein Samstag, 2026-11-08 ein Sonntag, Europe/Berlin UTC+1.

const SETTINGS = {
  delivery_time_step_minutes: 15,
  delivery_time_max_minutes: 120,
  pickup_time_step_minutes: 10,
  pickup_time_max_minutes: 60,
};

describe('the time raster', () => {
  it('lists the step up to the limit, delivery 15 to 120 by default', () => {
    expect(rasterValues(rasterOf('delivery', SETTINGS))).toEqual([
      15, 30, 45, 60, 75, 90, 105, 120,
    ]);
  });

  it('uses the pickup raster for pickup and takeaway', () => {
    const expected = [10, 20, 30, 40, 50, 60];
    expect(rasterValues(rasterOf('pickup', SETTINGS))).toEqual(expected);
    expect(rasterValues(rasterOf('takeaway', SETTINGS))).toEqual(expected);
  });

  it('follows the setting of the restaurant: step 20 up to 90 offers 20 to 80', () => {
    expect(rasterValues({ step_minutes: 20, max_minutes: 90 })).toEqual([20, 40, 60, 80]);
  });

  it('accepts only values on the raster', () => {
    const raster = { step_minutes: 15, max_minutes: 120 };
    expect(isOnRaster(raster, 45)).toBe(true);
    expect(isOnRaster(raster, 120)).toBe(true);
    expect(isOnRaster(raster, 37)).toBe(false);
    expect(isOnRaster(raster, 135)).toBe(false);
    expect(isOnRaster(raster, 0)).toBe(false);
  });
});

describe('the due time', () => {
  const CREATED = new Date('2026-10-06T18:30:00.000Z');

  it('is the creation plus the chosen duration', () => {
    expect(dueAtOf({ created_at: CREATED, confirmed_minutes: 45, requested_time: null })).toBe(
      '2026-10-06T19:15:00.000Z',
    );
  });

  it('is the requested time of a pre-order', () => {
    const requested = new Date('2026-10-07T17:00:00.000Z');
    expect(
      dueAtOf({ created_at: CREATED, confirmed_minutes: null, requested_time: requested }),
    ).toBe('2026-10-07T17:00:00.000Z');
  });

  it('is null without a time', () => {
    expect(
      dueAtOf({ created_at: CREATED, confirmed_minutes: null, requested_time: null }),
    ).toBeNull();
  });

  it('reads the values the driver delivers as text', () => {
    expect(
      dueAtOf({
        created_at: '2026-10-06T18:30:00.000Z',
        confirmed_minutes: '30',
        requested_time: null,
      }),
    ).toBe('2026-10-06T19:00:00.000Z');
  });
});

describe('the requested time', () => {
  const TZ = 'Europe/Berlin';
  // Samstag 17:00 bis 01:00, also ueber Mitternacht; sonntags geschlossen ausser diesem Rest.
  const HOURS: readonly OpeningWindow[] = [
    { weekday: 2, open_time: '11:30', close_time: '14:00' },
    { weekday: 2, open_time: '17:00', close_time: '22:00' },
    { weekday: 5, open_time: '17:00', close_time: '23:00' },
    { weekday: 6, open_time: '17:00', close_time: '01:00' },
  ];
  const NO_CLOSURES: readonly DatedClosure[] = [];
  // Mittwoch 2026-11-04, 19:42 Ortszeit.
  const NOW = new Date('2026-11-04T18:42:00.000Z');

  const state = (
    date: string,
    time: string | null,
    closures: readonly DatedClosure[] = NO_CLOSURES,
  ) => requestedTimeStateOf({ date, time }, TZ, NOW, HOURS, closures);

  it('turns the wall clock of the restaurant into UTC, in summer and in winter', () => {
    expect(requestedInstantOf({ date: '2026-07-07', time: '19:00' }, TZ).toISOString()).toBe(
      '2026-07-07T17:00:00.000Z',
    );
    expect(requestedInstantOf({ date: '2026-11-07', time: '19:00' }, TZ).toISOString()).toBe(
      '2026-11-07T18:00:00.000Z',
    );
  });

  it('is fine inside a window and names the window that carries it', () => {
    expect(state('2026-11-07', '19:00')).toEqual({
      state: 'ok',
      window: { open: '17:00', close: '01:00' },
      due_at: '2026-11-07T18:00:00.000Z',
      business_date: '2026-11-07',
    });
  });

  it('asks for the time and names the hours of the day when only the day is chosen', () => {
    expect(state('2026-11-10', null)).toEqual({
      state: 'time_missing',
      hours: [
        { open: '11:30', close: '14:00' },
        { open: '17:00', close: '22:00' },
      ],
    });
  });

  it('names the rest day, the holiday and the vacation of a day without a window', () => {
    expect(state('2026-11-09', null)).toEqual({ state: 'rest_day', reason: 'ruhetag' });
    const closure = (kind: string): DatedClosure => ({
      kind,
      date_from: '2026-11-10',
      date_to: '2026-11-10',
      special_open: null,
      special_close: null,
    });
    expect(state('2026-11-10', '19:00', [closure('feiertag')])).toEqual({
      state: 'rest_day',
      reason: 'feiertag',
    });
    expect(state('2026-11-10', null, [closure('urlaub')])).toEqual({
      state: 'rest_day',
      reason: 'urlaub',
    });
  });

  it('says closed at that time and names the hours of the day', () => {
    expect(state('2026-11-10', '15:00')).toEqual({
      state: 'closed',
      hours: [
        { open: '11:30', close: '14:00' },
        { open: '17:00', close: '22:00' },
      ],
    });
  });

  it('rejects a day and a time in the past and names the clock of the server', () => {
    expect(state('2026-11-03', '19:00')).toEqual({
      state: 'past',
      field: 'date',
      server_time: '2026-11-04T18:42:00.000Z',
    });
    expect(state('2026-11-03', null)).toEqual({
      state: 'past',
      field: 'date',
      server_time: '2026-11-04T18:42:00.000Z',
    });
    expect(state('2026-11-04', '19:00')).toEqual({
      state: 'past',
      field: 'time',
      server_time: '2026-11-04T18:42:00.000Z',
    });
    expect(state('2026-11-04', '19:42')).toMatchObject({ state: 'past', field: 'time' });
  });

  // Das Datum ist der Kalendertag: 00:30 am Sonntag gehoert zum Fenster der Samstagnacht.
  it('takes 00:30 on Sunday into the window of Saturday night, and its business day', () => {
    expect(state('2026-11-08', '00:30')).toEqual({
      state: 'ok',
      window: { open: '17:00', close: '01:00' },
      due_at: '2026-11-07T23:30:00.000Z',
      business_date: '2026-11-07',
    });
  });

  it('says closed at 00:30 on Saturday: the night before has no such window', () => {
    expect(state('2026-11-07', '00:30')).toEqual({
      state: 'closed',
      hours: [{ open: '17:00', close: '01:00' }],
    });
  });

  it('keeps the business day of the opening hours at a cut-off of its own', () => {
    expect(
      requestedTimeStateOf(
        { date: '2026-11-07', time: '19:00' },
        TZ,
        NOW,
        HOURS,
        NO_CLOSURES,
        '19:30',
      ),
    ).toMatchObject({ state: 'ok', business_date: '2026-11-06' });
  });
});

describe('a clock inside a business day', () => {
  const TZ = 'Europe/Berlin';

  it('stays on the calendar day of the business day from the cut-off on', () => {
    expect(businessClockInstant('2026-11-07', '23:30', TZ, '04:00').toISOString()).toBe(
      '2026-11-07T22:30:00.000Z',
    );
  });

  it('moves to the next calendar day before the cut-off', () => {
    expect(businessClockInstant('2026-11-07', '00:30', TZ, '04:00').toISOString()).toBe(
      '2026-11-07T23:30:00.000Z',
    );
  });
});
