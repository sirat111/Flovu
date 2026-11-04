import { isOpenAt, nextOpeningAt, type DatedClosure, type OpeningWindow } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Wann wird wieder geoeffnet (ADR 0040, Nachtrag 2026-11-03)? Rein, Uhr und Zeitzone hereingereicht,
// dieselben Fenster und Ausnahmen wie `isOpenAt`. Ein Zeitpunkt nach `now`, an dem `isOpenAt` wahr ist;
// `null`, wenn im Vorausblick von 14 Tagen keine Oeffnung liegt. Nichts wird geraten.

const TZ = 'Europe/Berlin';
const NO_CLOSURES: readonly DatedClosure[] = [];

// 2026-10-06 ist ein Dienstag (weekday 2); Oktober bis zum 25. = CEST (UTC+2).
const everyDay = (open_time: string, close_time: string): readonly OpeningWindow[] =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open_time, close_time }));

const fullDay = (kind: string, date_from: string, date_to = date_from): DatedClosure => ({
  kind,
  date_from,
  date_to,
  special_open: null,
  special_close: null,
});

function next(
  now: string,
  windows: readonly OpeningWindow[],
  closures: readonly DatedClosure[] = NO_CLOSURES,
  timezone: string = TZ,
): string | null {
  return nextOpeningAt(new Date(now), timezone, windows, closures)?.toISOString() ?? null;
}

describe('nextOpeningAt — windows of today and later days', () => {
  it('names the opening of today when it still lies ahead', () => {
    const windows = [{ weekday: 2, open_time: '11:00', close_time: '22:00' }];
    expect(next('2026-10-06T06:00:00.000Z', windows)).toBe('2026-10-06T09:00:00.000Z');
  });

  it('names the later window of today during the midday break', () => {
    const windows = [
      { weekday: 2, open_time: '11:00', close_time: '14:00' },
      { weekday: 2, open_time: '17:00', close_time: '22:00' },
    ];
    expect(next('2026-10-06T13:00:00.000Z', windows)).toBe('2026-10-06T15:00:00.000Z');
  });

  it('finds the earliest window whatever order the windows come in', () => {
    const windows = [
      { weekday: 2, open_time: '17:00', close_time: '22:00' },
      { weekday: 2, open_time: '11:00', close_time: '14:00' },
    ];
    expect(next('2026-10-06T06:00:00.000Z', windows)).toBe('2026-10-06T09:00:00.000Z');
  });

  it('names tomorrow once the last window of today is over', () => {
    expect(next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'))).toBe(
      '2026-10-07T09:00:00.000Z',
    );
  });

  it('looks strictly ahead: at the opening minute it names the next opening', () => {
    expect(next('2026-10-06T09:00:00.000Z', everyDay('11:00', '22:00'))).toBe(
      '2026-10-07T09:00:00.000Z',
    );
  });

  it('skips days without a window', () => {
    const windows = [{ weekday: 5, open_time: '11:00', close_time: '22:00' }];
    expect(next('2026-10-06T21:00:00.000Z', windows)).toBe('2026-10-09T09:00:00.000Z');
  });

  it('never names a window that can never be open', () => {
    const windows = [
      { weekday: 2, open_time: '12:00', close_time: '12:00' },
      { weekday: 3, open_time: '11:00', close_time: '22:00' },
    ];
    expect(next('2026-10-06T06:00:00.000Z', windows)).toBe('2026-10-07T09:00:00.000Z');
  });

  it('reads the wall clock in the timezone of the tenant', () => {
    // Dienstag 2026-10-06, New York (UTC-4): 02:00 Ortszeit, geoeffnet ab 11:00 Ortszeit.
    const windows = [{ weekday: 2, open_time: '11:00', close_time: '22:00' }];
    expect(next('2026-10-06T06:00:00.000Z', windows, NO_CLOSURES, 'America/New_York')).toBe(
      '2026-10-06T15:00:00.000Z',
    );
  });
});

describe('nextOpeningAt — window across midnight', () => {
  const friday = [{ weekday: 5, open_time: '17:00', close_time: '02:00' }];

  it('names the start of the window on its begin day', () => {
    expect(next('2026-10-09T10:00:00.000Z', friday)).toBe('2026-10-09T15:00:00.000Z');
  });

  it('after the window ended at night names the next begin day', () => {
    // Samstag 03:00 Ortszeit: das Fenster von Freitag ist vorbei, das naechste beginnt eine Woche spaeter.
    expect(next('2026-10-10T01:00:00.000Z', friday)).toBe('2026-10-16T15:00:00.000Z');
  });
});

describe('nextOpeningAt — dated closures', () => {
  it('skips a full closed day', () => {
    expect(
      next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'), [
        fullDay('ruhetag', '2026-10-07'),
      ]),
    ).toBe('2026-10-08T09:00:00.000Z');
  });

  it('skips every day of a holiday', () => {
    expect(
      next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'), [
        fullDay('urlaub', '2026-10-07', '2026-10-11'),
      ]),
    ).toBe('2026-10-12T09:00:00.000Z');
  });

  it('skips the rest of today when today is closed', () => {
    expect(
      next('2026-10-06T06:00:00.000Z', everyDay('11:00', '22:00'), [
        fullDay('feiertag', '2026-10-06'),
      ]),
    ).toBe('2026-10-07T09:00:00.000Z');
  });

  it('takes special hours instead of the weekly rule', () => {
    expect(
      next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'), [
        {
          kind: 'sonderzeit',
          date_from: '2026-10-07',
          date_to: '2026-10-07',
          special_open: '14:00',
          special_close: '18:00',
        },
      ]),
    ).toBe('2026-10-07T12:00:00.000Z');
  });

  it('opens on special hours on a day without a weekly window', () => {
    const windows = [{ weekday: 5, open_time: '11:00', close_time: '22:00' }];
    expect(
      next('2026-10-06T21:00:00.000Z', windows, [
        {
          kind: 'sonderzeit',
          date_from: '2026-10-07',
          date_to: '2026-10-07',
          special_open: '14:00',
          special_close: '18:00',
        },
      ]),
    ).toBe('2026-10-07T12:00:00.000Z');
  });

  it('skips incomplete special hours: nothing is guessed', () => {
    expect(
      next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'), [
        {
          kind: 'sonderzeit',
          date_from: '2026-10-07',
          date_to: '2026-10-07',
          special_open: '14:00',
          special_close: null,
        },
      ]),
    ).toBe('2026-10-08T09:00:00.000Z');
  });
});

describe('nextOpeningAt — nothing to name', () => {
  it('returns null for an empty week', () => {
    expect(next('2026-10-06T06:00:00.000Z', [])).toBeNull();
  });

  it('still finds the opening on the last day of the look-ahead', () => {
    // 14 Tage nach dem 2026-10-06 ist der 2026-10-20.
    expect(
      next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'), [
        fullDay('urlaub', '2026-10-07', '2026-10-19'),
      ]),
    ).toBe('2026-10-20T09:00:00.000Z');
  });

  it('returns null when the next opening lies beyond the look-ahead', () => {
    expect(
      next('2026-10-06T21:00:00.000Z', everyDay('11:00', '22:00'), [
        fullDay('urlaub', '2026-10-07', '2026-10-20'),
      ]),
    ).toBeNull();
  });
});

describe('nextOpeningAt — change of daylight saving time', () => {
  it('uses the summer offset on the day the clocks go forward', () => {
    // Sonntag 2026-03-29: Am Vorabend gilt noch UTC+1, um 11:00 schon UTC+2.
    expect(next('2026-03-28T22:00:00.000Z', everyDay('11:00', '22:00'))).toBe(
      '2026-03-29T09:00:00.000Z',
    );
  });

  it('uses the winter offset on the day the clocks go back', () => {
    // Sonntag 2026-10-25: Am Vorabend gilt noch UTC+2, um 11:00 schon UTC+1.
    expect(next('2026-10-24T21:00:00.000Z', everyDay('11:00', '22:00'))).toBe(
      '2026-10-25T10:00:00.000Z',
    );
  });

  it('names a moment that is open when the opening falls into the skipped hour', () => {
    // 02:30 gibt es am 2026-03-29 nicht; genannt wird ein Zeitpunkt, zu dem wirklich geoeffnet ist.
    const windows = [{ weekday: 0, open_time: '02:30', close_time: '22:00' }];
    const opening = nextOpeningAt(new Date('2026-03-28T22:00:00.000Z'), TZ, windows, NO_CLOSURES);
    expect(opening?.toISOString()).toBe('2026-03-29T01:30:00.000Z');
    if (opening === null) throw new Error('test: expected an opening');
    expect(isOpenAt(opening, TZ, windows, NO_CLOSURES)).toBe(true);
  });
});

describe('nextOpeningAt — one truth with isOpenAt', () => {
  const windows: readonly OpeningWindow[] = [
    { weekday: 1, open_time: '11:00', close_time: '14:00' },
    { weekday: 1, open_time: '17:00', close_time: '22:00' },
    { weekday: 3, open_time: '17:00', close_time: '02:00' },
    { weekday: 6, open_time: '00:00', close_time: '12:00' },
    { weekday: 6, open_time: '12:00', close_time: '00:00' },
  ];
  const closures: readonly DatedClosure[] = [
    fullDay('ruhetag', '2026-10-07'),
    {
      kind: 'sonderzeit',
      date_from: '2026-10-08',
      date_to: '2026-10-08',
      special_open: '09:30',
      special_close: '10:30',
    },
  ];

  it('is open at the named moment and closed the minute before, every hour of two weeks', () => {
    const start = Date.parse('2026-10-05T00:30:00.000Z');
    for (let hour = 0; hour < 14 * 24; hour += 1) {
      const now = new Date(start + hour * 3_600_000);
      if (isOpenAt(now, TZ, windows, closures)) continue;
      const opening = nextOpeningAt(now, TZ, windows, closures);
      if (opening === null) throw new Error('test: expected an opening');
      expect(opening.getTime()).toBeGreaterThan(now.getTime());
      expect(isOpenAt(opening, TZ, windows, closures)).toBe(true);
      expect(isOpenAt(new Date(opening.getTime() - 60_000), TZ, windows, closures)).toBe(false);
    }
  });
});
