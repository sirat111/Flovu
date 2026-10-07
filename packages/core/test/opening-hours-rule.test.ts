import { describe, expect, it } from 'vitest';
// Reine, DB-freie Betriebspruefung „ist zur Zeit X geoeffnet?" (AP-020, Plan B3; FA-18 Runde 61,
// T1/T5/T7/T10/T11). `isOpenAt(now, timezone, openingHours, closures)` → boolean. Uhr wird
// hereingereicht (testbar, keine echte Zeit).
//
// Vertrag (festgeschrieben durch diese Tests):
//  - Kalender-Wochentag + Ortszeit in `timezone`. WOCHENTAG-KONVENTION 0=Sonntag … 6=Samstag
//    (JS `Date.getDay()`); 2026-10-06 ist ein Dienstag (=2), 2026-10-09 ein Freitag (=5).
//  - Fenster `[open, close)` (open inklusive, close exklusiv).
//  - `close < open` = ueber Mitternacht; das Fenster gehoert zum BEGINNTAG `weekday`. Am Folgetag
//    frueh (vor `close`) ist geoeffnet, wenn das Vortagsfenster ueber Mitternacht geht.
//  - Datierte `closures` haben Vorrang und wirken auf den BEGINNTAG: `ruhetag|urlaub|feiertag` auf dem
//    Beginntag → zu; `sonderzeit` → nur `special_open..special_close` offen (Wochenregel ueberschrieben).
//  - `open_time`/`close_time` als `HH:MM`; `HH:MM:SS` (so liefert PostgreSQL `time`) wird toleriert.
// Rot aus dem richtigen Grund, solange der Export fehlt (Phase 3).
import { isOpenAt } from '@fluvo/core';

const TZ = 'Europe/Berlin'; // Oktober 2026 = CEST (UTC+2)
const NO_CLOSURES: readonly never[] = [];

// Dienstag 2026-10-06 (weekday 2), 11:00–22:00.
const TUE_11_22 = [{ weekday: 2, open_time: '11:00', close_time: '22:00' }];
// Mittagspause: zwei Fenster am Dienstag.
const TUE_SPLIT = [
  { weekday: 2, open_time: '11:00', close_time: '14:00' },
  { weekday: 2, open_time: '17:00', close_time: '22:00' },
];
// Freitag 2026-10-09 (weekday 5), 17:00–02:00 → ueber Mitternacht, gehoert zum Freitag.
const FRI_OVERNIGHT = [{ weekday: 5, open_time: '17:00', close_time: '02:00' }];

describe('isOpenAt — normal windows and [open, close) boundaries', () => {
  it('is open well inside the window (Tue 12:00 local)', () => {
    expect(isOpenAt(new Date('2026-10-06T10:00:00.000Z'), TZ, TUE_11_22, NO_CLOSURES)).toBe(true);
  });

  it('is closed just before opening (Tue 10:59 local)', () => {
    expect(isOpenAt(new Date('2026-10-06T08:59:00.000Z'), TZ, TUE_11_22, NO_CLOSURES)).toBe(false);
  });

  it('is open exactly at open_time (inclusive)', () => {
    expect(isOpenAt(new Date('2026-10-06T09:00:00.000Z'), TZ, TUE_11_22, NO_CLOSURES)).toBe(true);
  });

  it('is closed exactly at close_time (exclusive)', () => {
    expect(isOpenAt(new Date('2026-10-06T20:00:00.000Z'), TZ, TUE_11_22, NO_CLOSURES)).toBe(false);
  });

  it('tolerates HH:MM:SS times (as PostgreSQL returns a time column)', () => {
    const hms = [{ weekday: 2, open_time: '11:00:00', close_time: '22:00:00' }];
    expect(isOpenAt(new Date('2026-10-06T10:00:00.000Z'), TZ, hms, NO_CLOSURES)).toBe(true);
  });
});

describe('isOpenAt — multiple windows (midday break, FA-18-T7)', () => {
  it('is closed during the break and open in either window', () => {
    expect(isOpenAt(new Date('2026-10-06T13:30:00.000Z'), TZ, TUE_SPLIT, NO_CLOSURES)).toBe(false); // 15:30
    expect(isOpenAt(new Date('2026-10-06T10:00:00.000Z'), TZ, TUE_SPLIT, NO_CLOSURES)).toBe(true); // 12:00
    expect(isOpenAt(new Date('2026-10-06T16:00:00.000Z'), TZ, TUE_SPLIT, NO_CLOSURES)).toBe(true); // 18:00
  });
});

describe('isOpenAt — window across midnight (FA-18-T10/T11)', () => {
  it('is open in the late evening of the begin day (Fri 23:30 local)', () => {
    expect(isOpenAt(new Date('2026-10-09T21:30:00.000Z'), TZ, FRI_OVERNIGHT, NO_CLOSURES)).toBe(
      true,
    );
  });

  it('is open after midnight as part of the Friday window (Sat 01:30 local)', () => {
    expect(isOpenAt(new Date('2026-10-09T23:30:00.000Z'), TZ, FRI_OVERNIGHT, NO_CLOSURES)).toBe(
      true,
    );
  });

  it('is closed after the window ends (Sat 03:00 local, no Saturday window)', () => {
    expect(isOpenAt(new Date('2026-10-10T01:00:00.000Z'), TZ, FRI_OVERNIGHT, NO_CLOSURES)).toBe(
      false,
    );
  });

  it('FA-18-T11: a Saturday rest day does NOT close the Friday window after midnight', () => {
    const satRuhetag = [
      {
        kind: 'ruhetag',
        date_from: '2026-10-10',
        date_to: '2026-10-10',
        special_open: null,
        special_close: null,
      },
    ];
    // Sa 01:30 gehoert zum Beginntag Freitag → bleibt offen.
    expect(isOpenAt(new Date('2026-10-09T23:30:00.000Z'), TZ, FRI_OVERNIGHT, satRuhetag)).toBe(
      true,
    );
  });

  it('FA-18-T11: a Friday rest day DOES close the Friday window after midnight', () => {
    const friRuhetag = [
      {
        kind: 'ruhetag',
        date_from: '2026-10-09',
        date_to: '2026-10-09',
        special_open: null,
        special_close: null,
      },
    ];
    expect(isOpenAt(new Date('2026-10-09T23:30:00.000Z'), TZ, FRI_OVERNIGHT, friRuhetag)).toBe(
      false,
    );
  });
});

describe('isOpenAt — dated closures take precedence', () => {
  it('a rest day on the current date closes an otherwise open window', () => {
    const closures = [
      {
        kind: 'ruhetag',
        date_from: '2026-10-06',
        date_to: '2026-10-06',
        special_open: null,
        special_close: null,
      },
    ];
    expect(isOpenAt(new Date('2026-10-06T10:00:00.000Z'), TZ, TUE_11_22, closures)).toBe(false);
  });

  it('a vacation period (urlaub) closes every day it spans', () => {
    const closures = [
      {
        kind: 'urlaub',
        date_from: '2026-10-05',
        date_to: '2026-10-12',
        special_open: null,
        special_close: null,
      },
    ];
    expect(isOpenAt(new Date('2026-10-06T10:00:00.000Z'), TZ, TUE_11_22, closures)).toBe(false);
  });

  it('a sonderzeit replaces the weekly window with special_open..special_close only', () => {
    const closures = [
      {
        kind: 'sonderzeit',
        date_from: '2026-10-06',
        date_to: '2026-10-06',
        special_open: '12:00',
        special_close: '15:00',
      },
    ];
    // Weekly window says 11:00–22:00, but sonderzeit limits the day to 12:00–15:00.
    expect(isOpenAt(new Date('2026-10-06T11:00:00.000Z'), TZ, TUE_11_22, closures)).toBe(true); // 13:00
    expect(isOpenAt(new Date('2026-10-06T16:00:00.000Z'), TZ, TUE_11_22, closures)).toBe(false); // 18:00
  });
});

// Nachbesserung Phase 2: Randfaelle, die vorhandenes Verhalten belegen (gruen) — leere Woche, Fenster,
// das exakt um Mitternacht endet, Sonderzeit ueber Mitternacht, Grenzen eines Fensters ueber Mitternacht.
describe('isOpenAt — Nachbesserung Phase 2: edge cases', () => {
  it('is closed when there are no opening hours at all (empty week → closed)', () => {
    expect(isOpenAt(new Date('2026-10-06T10:00:00.000Z'), TZ, [], NO_CLOSURES)).toBe(false);
  });

  // Dienstag 22:00–00:00: `close_time` 00:00 wird als Mitternacht des Folgetags gelesen (close exklusiv).
  const TUE_TO_MIDNIGHT = [{ weekday: 2, open_time: '22:00', close_time: '00:00' }];

  it('window ending exactly at midnight: open at 23:59, closed at 00:00 next day', () => {
    // Di 23:59 Ortszeit == 21:59 UTC (CEST) → offen.
    expect(isOpenAt(new Date('2026-10-06T21:59:00.000Z'), TZ, TUE_TO_MIDNIGHT, NO_CLOSURES)).toBe(
      true,
    );
    // Mi 00:00 Ortszeit == Di 22:00 UTC → zu (close ist exklusiv, Mitternacht gehoert nicht mehr dazu).
    expect(isOpenAt(new Date('2026-10-06T22:00:00.000Z'), TZ, TUE_TO_MIDNIGHT, NO_CLOSURES)).toBe(
      false,
    );
  });

  it('sonderzeit across midnight (20:00–02:00): open at 01:00 of the following day', () => {
    const closures = [
      {
        kind: 'sonderzeit',
        date_from: '2026-10-06',
        date_to: '2026-10-06',
        special_open: '20:00',
        special_close: '02:00',
      },
    ];
    // Mi 01:00 Ortszeit == Di 23:00 UTC → gehoert zum Beginntag Dienstag, innerhalb 20:00–02:00.
    expect(isOpenAt(new Date('2026-10-06T23:00:00.000Z'), TZ, TUE_11_22, closures)).toBe(true);
  });

  it('over-midnight window 17:00–02:00: open exactly at 17:00, open at 01:59, closed exactly at 02:00', () => {
    // Fr 17:00 Ortszeit == 15:00 UTC → offen (open inklusiv).
    expect(isOpenAt(new Date('2026-10-09T15:00:00.000Z'), TZ, FRI_OVERNIGHT, NO_CLOSURES)).toBe(
      true,
    );
    // Sa 01:59 Ortszeit == Fr 23:59 UTC → offen (noch im Freitag-Fenster).
    expect(isOpenAt(new Date('2026-10-09T23:59:00.000Z'), TZ, FRI_OVERNIGHT, NO_CLOSURES)).toBe(
      true,
    );
    // Sa 02:00 Ortszeit == Sa 00:00 UTC → zu (close exklusiv).
    expect(isOpenAt(new Date('2026-10-10T00:00:00.000Z'), TZ, FRI_OVERNIGHT, NO_CLOSURES)).toBe(
      false,
    );
  });
});
