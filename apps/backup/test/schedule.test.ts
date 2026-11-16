import { describe, expect, it } from 'vitest';
import { firstSlotAfter, isDue, nextRunAt, type ScheduleSettings } from '../src/schedule.ts';

// Der Zeitplan ist ein festes Raster ab 1970-01-01T00:00Z + Uhrzeit, Schritt = Abstand. Nach einem
// Neustart läuft genau ein Nachhol-Abzug, nicht einer je versäumtem Termin (ADR 0062 D5).

const DAILY_AT_ONE: ScheduleSettings = { intervalSeconds: 24 * 3600, anchorSecondsOfDay: 3600 };
const EVERY_SEVEN_HOURS: ScheduleSettings = { intervalSeconds: 7 * 3600, anchorSecondsOfDay: 3600 };

const at = (iso: string): Date => new Date(iso);
const iso = (d: Date | undefined): string | undefined => d?.toISOString();

describe('firstSlotAfter', () => {
  it('finds the slot later the same day', () => {
    expect(iso(firstSlotAfter(at('2026-11-16T00:30:00Z'), DAILY_AT_ONE))).toBe(
      '2026-11-16T01:00:00.000Z',
    );
  });

  it('finds the slot of the next day once today has passed', () => {
    expect(iso(firstSlotAfter(at('2026-11-16T12:00:00Z'), DAILY_AT_ONE))).toBe(
      '2026-11-17T01:00:00.000Z',
    );
  });

  it('moves on to the next slot when the time lies exactly on a slot', () => {
    expect(iso(firstSlotAfter(at('2026-11-16T01:00:00.000Z'), DAILY_AT_ONE))).toBe(
      '2026-11-17T01:00:00.000Z',
    );
  });

  it('treats a millisecond before or after a slot correctly', () => {
    expect(iso(firstSlotAfter(at('2026-11-16T00:59:59.999Z'), DAILY_AT_ONE))).toBe(
      '2026-11-16T01:00:00.000Z',
    );
    expect(iso(firstSlotAfter(at('2026-11-16T01:00:00.001Z'), DAILY_AT_ONE))).toBe(
      '2026-11-17T01:00:00.000Z',
    );
  });

  it('places the slots by the anchor', () => {
    const atMidnight: ScheduleSettings = { intervalSeconds: 24 * 3600, anchorSecondsOfDay: 0 };
    expect(iso(firstSlotAfter(at('2026-11-16T00:30:00Z'), atMidnight))).toBe(
      '2026-11-17T00:00:00.000Z',
    );
    const hourlyAtHalfPast: ScheduleSettings = { intervalSeconds: 3600, anchorSecondsOfDay: 1800 };
    expect(iso(firstSlotAfter(at('2026-11-16T12:00:00Z'), hourlyAtHalfPast))).toBe(
      '2026-11-16T12:30:00.000Z',
    );
  });

  it('keeps one continuous grid when the interval does not divide a day', () => {
    // 1970-01-01T01:00Z + k·7 h: am 16.11.2026 liegen die Punkte bei 03, 10, 17 Uhr, am 17.11. bei
    // 00, 07, 14, 21 Uhr — das Raster beginnt nicht jeden Tag neu bei der Uhrzeit.
    expect(iso(firstSlotAfter(at('2026-11-16T00:00:00Z'), EVERY_SEVEN_HOURS))).toBe(
      '2026-11-16T03:00:00.000Z',
    );
    expect(iso(firstSlotAfter(at('2026-11-16T12:00:00Z'), EVERY_SEVEN_HOURS))).toBe(
      '2026-11-16T17:00:00.000Z',
    );
    expect(iso(firstSlotAfter(at('2026-11-17T00:00:00Z'), EVERY_SEVEN_HOURS))).toBe(
      '2026-11-17T07:00:00.000Z',
    );
    expect(iso(firstSlotAfter(at('2026-11-17T00:30:00Z'), EVERY_SEVEN_HOURS))).toBe(
      '2026-11-17T07:00:00.000Z',
    );
  });

  it('steps exactly one interval from slot to slot', () => {
    const first = firstSlotAfter(at('2026-11-16T05:43:21Z'), EVERY_SEVEN_HOURS);
    const second = firstSlotAfter(first, EVERY_SEVEN_HOURS);
    expect(second.getTime() - first.getTime()).toBe(7 * 3600 * 1000);
  });

  it('works for times before 1970', () => {
    expect(iso(firstSlotAfter(at('1969-12-30T12:00:00Z'), DAILY_AT_ONE))).toBe(
      '1969-12-31T01:00:00.000Z',
    );
    expect(iso(firstSlotAfter(at('1969-12-31T12:00:00Z'), DAILY_AT_ONE))).toBe(
      '1970-01-01T01:00:00.000Z',
    );
  });
});

describe('nextRunAt', () => {
  it('has no planned time before the first backup: due at once', () => {
    expect(nextRunAt(undefined, DAILY_AT_ONE)).toBeUndefined();
  });

  it('plans the slot after the last success, not one interval after it', () => {
    // Ein Lauf, der um 01:00 begann und um 01:07 fertig war, verschiebt das Raster nicht.
    expect(iso(nextRunAt(at('2026-11-16T01:07:42Z'), DAILY_AT_ONE))).toBe(
      '2026-11-17T01:00:00.000Z',
    );
  });
});

describe('isDue', () => {
  it('is due without any earlier backup', () => {
    expect(isDue(undefined, at('2026-11-16T12:00:00Z'), DAILY_AT_ONE)).toBe(true);
  });

  it('is not due before the next slot', () => {
    expect(isDue(at('2026-11-16T01:05:00Z'), at('2026-11-17T00:59:59.999Z'), DAILY_AT_ONE)).toBe(
      false,
    );
  });

  it('is due exactly at the next slot', () => {
    expect(isDue(at('2026-11-16T01:05:00Z'), at('2026-11-17T01:00:00.000Z'), DAILY_AT_ONE)).toBe(
      true,
    );
  });

  it('runs exactly once after several missed slots', () => {
    // Letzter Erfolg vor sechs Tagen, der Container lag still. Der Neustart holt genau einmal nach.
    let lastSuccess: Date | undefined = at('2026-11-10T01:03:00Z');
    let runs = 0;
    const restart = at('2026-11-16T12:00:00Z');
    for (let minute = 0; minute <= 12 * 60; minute += 1) {
      const now = new Date(restart.getTime() + minute * 60_000);
      if (isDue(lastSuccess, now, DAILY_AT_ONE)) {
        runs += 1;
        lastSuccess = now;
      }
    }
    // 12:00 bis 24:00 am 16.11.: ein Nachhol-Lauf beim Neustart, der nächste Termin erst am 17.11.
    expect(runs).toBe(1);
    expect(iso(lastSuccess)).toBe('2026-11-16T12:00:00.000Z');
    expect(iso(nextRunAt(lastSuccess, DAILY_AT_ONE))).toBe('2026-11-17T01:00:00.000Z');
  });

  it('runs on every slot after the catch-up and not in between', () => {
    let lastSuccess: Date | undefined = at('2026-11-10T01:03:00Z');
    const runTimes: string[] = [];
    const restart = at('2026-11-16T12:00:00Z');
    for (let minute = 0; minute <= 2 * 24 * 60; minute += 1) {
      const now = new Date(restart.getTime() + minute * 60_000);
      if (isDue(lastSuccess, now, DAILY_AT_ONE)) {
        runTimes.push(now.toISOString());
        lastSuccess = now;
      }
    }
    expect(runTimes).toEqual([
      '2026-11-16T12:00:00.000Z',
      '2026-11-17T01:00:00.000Z',
      '2026-11-18T01:00:00.000Z',
    ]);
  });

  it('starts at once on a fresh folder and then follows the grid', () => {
    let lastSuccess: Date | undefined;
    const runTimes: string[] = [];
    const start = at('2026-11-16T02:00:00Z');
    for (let minute = 0; minute <= 24 * 60; minute += 30) {
      const now = new Date(start.getTime() + minute * 60_000);
      if (isDue(lastSuccess, now, EVERY_SEVEN_HOURS)) {
        runTimes.push(now.toISOString());
        lastSuccess = now;
      }
    }
    expect(runTimes).toEqual([
      '2026-11-16T02:00:00.000Z',
      '2026-11-16T03:00:00.000Z',
      '2026-11-16T10:00:00.000Z',
      '2026-11-16T17:00:00.000Z',
      '2026-11-17T00:00:00.000Z',
    ]);
  });
});
