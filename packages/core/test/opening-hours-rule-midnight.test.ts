import { describe, expect, it } from 'vitest';
import { isOpenAt, openingWindowIssues } from '@fluvo/core';

// Ein Fenster, das um Mitternacht endet, steht als Bis `00:00` (FA-18). Hält die Regel es bis zum Ende des
// Beginntags offen und ab Mitternacht zu, darf ein importiertes `24:00` als `00:00` gespeichert werden. Die Tagesgrenze
// spielt für `isOpenAt` keine Rolle; die Pflege-Regel prüft sie und lässt ein solches Fenster zu.

const TZ = 'Europe/Berlin'; // Oktober 2026 = CEST (UTC+2)
const NO_CLOSURES: readonly never[] = [];

// Dienstag 2026-10-06 (weekday 2), 17:00 bis Mitternacht.
const TUE_UNTIL_MIDNIGHT = [{ weekday: 2, open_time: '17:00', close_time: '00:00' }];

describe('isOpenAt — Fenster bis Mitternacht', () => {
  it('ist am Beginntag ab Von offen bis 23:59', () => {
    expect(
      isOpenAt(new Date('2026-10-06T15:00:00.000Z'), TZ, TUE_UNTIL_MIDNIGHT, NO_CLOSURES),
    ).toBe(true); // Di 17:00
    expect(
      isOpenAt(new Date('2026-10-06T21:59:00.000Z'), TZ, TUE_UNTIL_MIDNIGHT, NO_CLOSURES),
    ).toBe(true); // Di 23:59
  });

  it('ist um Mitternacht und danach zu', () => {
    expect(
      isOpenAt(new Date('2026-10-06T22:00:00.000Z'), TZ, TUE_UNTIL_MIDNIGHT, NO_CLOSURES),
    ).toBe(false); // Mi 00:00
    expect(
      isOpenAt(new Date('2026-10-06T22:01:00.000Z'), TZ, TUE_UNTIL_MIDNIGHT, NO_CLOSURES),
    ).toBe(false); // Mi 00:01
  });

  it('ist vor Von am Beginntag zu', () => {
    expect(
      isOpenAt(new Date('2026-10-06T14:59:00.000Z'), TZ, TUE_UNTIL_MIDNIGHT, NO_CLOSURES),
    ).toBe(false); // Di 16:59
  });

  it('wird von der Pflege-Regel bei einer Tagesgrenze von 04:00 angenommen und berührt ein Fenster ab Mitternacht nur', () => {
    expect(openingWindowIssues(2, [{ open: '17:00', close: '00:00' }], [], '04:00')).toEqual([]);
    expect(
      openingWindowIssues(
        3,
        [{ open: '00:00', close: '02:00' }],
        [{ weekday: 2, open_time: '17:00', close_time: '00:00' }],
        '04:00',
      ),
    ).toEqual([]);
  });
});
