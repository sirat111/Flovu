import { describe, expect, it } from 'vitest';
import { openingWindowIssues, preordersClosedBy, specialHoursIssue } from '@fluvo/core';

// Reine Regeln der Oeffnungszeiten-Pflege (FA-18, Q47), ohne DB und ohne Uhr:
//  - Von und Bis sind nie gleich (ein solches Fenster waere nie offen).
//  - Die Tagesgrenze liegt in keinem Fenster (FA-18-T12); auf Beginn oder Ende des Fensters darf sie liegen.
//  - Kein Fenster ueberschneidet sich mit einem anderen derselben Woche, auch nicht ueber Mitternacht in den
//    Folgetag und von Samstag in den Sonntag.
//  - Betroffen ist eine Vorbestellung, deren Wunschzeit vor der Aenderung in der Oeffnungszeit lag und danach nicht.
// Wochentag 0 = Sonntag.

const CUTOFF = '04:00';
const TZ = 'Europe/Berlin';

describe('openingWindowIssues', () => {
  it('accepts a lunch break and an evening window', () => {
    expect(
      openingWindowIssues(
        2,
        [
          { open: '11:30', close: '14:00' },
          { open: '17:00', close: '22:00' },
        ],
        [],
        CUTOFF,
      ),
    ).toEqual([]);
  });

  it('accepts a window over midnight that ends before the day boundary', () => {
    expect(openingWindowIssues(6, [{ open: '17:00', close: '01:00' }], [], CUTOFF)).toEqual([]);
  });

  it('accepts a window that ends or starts exactly at the day boundary', () => {
    expect(openingWindowIssues(5, [{ open: '18:00', close: '04:00' }], [], CUTOFF)).toEqual([]);
    expect(openingWindowIssues(1, [{ open: '04:00', close: '10:00' }], [], CUTOFF)).toEqual([]);
  });

  it('rejects a window that contains the day boundary (FA-18-T12)', () => {
    expect(openingWindowIssues(6, [{ open: '17:00', close: '05:00' }], [], CUTOFF)).toEqual([
      { index: 0, problem: 'cutoff_inside' },
    ]);
    expect(openingWindowIssues(5, [{ open: '17:00', close: '02:00' }], [], '01:00')).toEqual([
      { index: 0, problem: 'cutoff_inside' },
    ]);
    expect(openingWindowIssues(2, [{ open: '03:00', close: '10:00' }], [], CUTOFF)).toEqual([
      { index: 0, problem: 'cutoff_inside' },
    ]);
  });

  it('rejects equal times', () => {
    expect(openingWindowIssues(2, [{ open: '12:00', close: '12:00' }], [], CUTOFF)).toEqual([
      { index: 0, problem: 'same_times' },
    ]);
  });

  it('rejects two windows of the same day that overlap, at the later one', () => {
    expect(
      openingWindowIssues(
        2,
        [
          { open: '17:00', close: '22:00' },
          { open: '11:30', close: '17:30' },
        ],
        [],
        CUTOFF,
      ),
    ).toEqual([{ index: 0, problem: 'overlap' }]);
  });

  it('accepts windows that only touch', () => {
    expect(
      openingWindowIssues(
        2,
        [
          { open: '11:00', close: '14:00' },
          { open: '14:00', close: '22:00' },
        ],
        [],
        CUTOFF,
      ),
    ).toEqual([]);
  });

  it('rejects a window that overlaps the night window of the day before', () => {
    const saturday = [{ weekday: 6, open_time: '17:00', close_time: '03:00' }];
    expect(openingWindowIssues(0, [{ open: '02:00', close: '03:30' }], saturday, CUTOFF)).toEqual([
      { index: 0, problem: 'overlap' },
    ]);
  });

  it('rejects a night window that runs into the next day, also from Saturday into Sunday', () => {
    const sunday = [{ weekday: 0, open_time: '00:30', close_time: '02:00' }];
    expect(openingWindowIssues(6, [{ open: '20:00', close: '01:00' }], sunday, CUTOFF)).toEqual([
      { index: 0, problem: 'overlap' },
    ]);
  });

  it('ignores the old windows of the edited day', () => {
    const tuesdayOld = [{ weekday: 2, open_time: '11:00', close_time: '22:00' }];
    expect(openingWindowIssues(2, [{ open: '12:00', close: '21:00' }], tuesdayOld, CUTOFF)).toEqual(
      [],
    );
  });
});

describe('specialHoursIssue', () => {
  it('accepts other hours outside the day boundary', () => {
    expect(specialHoursIssue('17:00', '20:00', CUTOFF)).toBeNull();
  });

  it('rejects equal times and the day boundary inside', () => {
    expect(specialHoursIssue('17:00', '17:00', CUTOFF)).toBe('same_times');
    expect(specialHoursIssue('20:00', '06:00', CUTOFF)).toBe('cutoff_inside');
  });
});

describe('preordersClosedBy', () => {
  // Dienstag 2026-10-20, 18:30 Berlin (CEST) = 16:30 UTC.
  const TUESDAY_EVENING = '2026-10-20T16:30:00.000Z';
  // Mittwoch 2026-10-21, 12:15 Berlin = 10:15 UTC.
  const WEDNESDAY_NOON = '2026-10-21T10:15:00.000Z';
  const orders = [
    { id: 'a', requested_time: TUESDAY_EVENING },
    { id: 'b', requested_time: WEDNESDAY_NOON },
  ];
  const week = [
    { weekday: 2, open_time: '17:00', close_time: '22:00' },
    { weekday: 3, open_time: '11:30', close_time: '14:00' },
  ];
  const rules = { windows: week, closures: [] };

  it('names the preorders that lose their opening, in the given order', () => {
    const after = {
      windows: week,
      closures: [
        {
          kind: 'urlaub',
          date_from: '2026-10-19',
          date_to: '2026-10-25',
          special_open: null,
          special_close: null,
        },
      ],
    };
    expect(preordersClosedBy(orders, TZ, rules, after).map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('names only the day whose windows change', () => {
    const after = { windows: week.filter((w) => w.weekday !== 3), closures: [] };
    expect(preordersClosedBy(orders, TZ, rules, after).map((o) => o.id)).toEqual(['b']);
  });

  it('does not name a preorder that was already outside the opening hours', () => {
    const before = { windows: week.filter((w) => w.weekday !== 3), closures: [] };
    const after = { windows: [], closures: [] };
    expect(preordersClosedBy(orders, TZ, before, after).map((o) => o.id)).toEqual(['a']);
  });

  it('names nothing when other hours still cover the preorder', () => {
    const after = {
      windows: week,
      closures: [
        {
          kind: 'sonderzeit',
          date_from: '2026-10-20',
          date_to: '2026-10-20',
          special_open: '18:00',
          special_close: '23:00',
        },
      ],
    };
    expect(preordersClosedBy(orders, TZ, rules, after)).toEqual([]);
  });
});

describe('preordersClosedBy at the clock change (Europe/Berlin)', () => {
  it('names both 02:30 of the autumn night when the Saturday window ends earlier', () => {
    // Sa 24.10.2026 20:00 bis So 03:00; die Uhr springt So 03:00 CEST auf 02:00 CET zurueck.
    const before = {
      windows: [{ weekday: 6, open_time: '20:00', close_time: '03:00' }],
      closures: [],
    };
    const after = {
      windows: [{ weekday: 6, open_time: '20:00', close_time: '02:00' }],
      closures: [],
    };
    const orders = [
      { id: 'cest', requested_time: '2026-10-25T00:30:00.000Z' }, // 02:30 CEST
      { id: 'cet', requested_time: '2026-10-25T01:30:00.000Z' }, // 02:30 CET
      { id: 'early', requested_time: '2026-10-24T23:30:00.000Z' }, // 01:30 CEST, bleibt offen
    ];
    expect(preordersClosedBy(orders, TZ, before, after).map((o) => o.id)).toEqual(['cest', 'cet']);
  });

  it('counts the spring night by the wall clock of the restaurant', () => {
    // Sa 27.03.2027 20:00 bis So 03:00; die Uhr springt So 02:00 CET auf 03:00 CEST vor.
    const before = {
      windows: [{ weekday: 6, open_time: '20:00', close_time: '03:00' }],
      closures: [],
    };
    const after = {
      windows: [{ weekday: 6, open_time: '20:00', close_time: '01:00' }],
      closures: [],
    };
    const orders = [
      { id: 'night', requested_time: '2027-03-28T00:30:00.000Z' }, // 01:30 CET, faellt heraus
      { id: 'closing', requested_time: '2027-03-28T01:00:00.000Z' }, // 03:00 CEST, war schon zu
      { id: 'evening', requested_time: '2027-03-27T21:00:00.000Z' }, // 22:00 CET, bleibt offen
    ];
    expect(preordersClosedBy(orders, TZ, before, after).map((o) => o.id)).toEqual(['night']);
  });

  it('lets a Sunday holiday leave the Saturday night of the autumn change open', () => {
    const rules = {
      windows: [{ weekday: 6, open_time: '20:00', close_time: '03:00' }],
      closures: [],
    };
    const after = {
      ...rules,
      closures: [
        {
          kind: 'feiertag',
          date_from: '2026-10-25',
          date_to: '2026-10-25',
          special_open: null,
          special_close: null,
        },
      ],
    };
    const orders = [{ id: 'cet', requested_time: '2026-10-25T01:30:00.000Z' }];
    expect(preordersClosedBy(orders, TZ, rules, after)).toEqual([]);
  });
});
