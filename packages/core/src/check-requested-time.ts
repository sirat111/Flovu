import type { Tx } from '@fluvo/db';
import type { BusinessDate, RequestedDay, RequestedTimeCheck } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { weekdayOf } from './opening-hours-rule.js';
import { readOpeningRules, type OpeningRules } from './opening-state.js';
import type { OrderCheckContext } from './order-check-context.js';
import { clockIn, requestedInstantOf, requestedTimeStateOf } from './order-time.js';
import { readTenantClock, type TenantClock } from './tenant-clock.js';
import { clockOfMinutes, minutesOfDay } from './time-of-day.js';

// Die Wunschzeit einer Vorbestellung im Gespraech (FA-01 3b): Der Gast sagt „Freitag um 19 Uhr“, das Datum rechnet der
// Server in der Zeitzone des Restaurants. Weiter als sieben Tage reicht kein Kennwort. Ob das Restaurant dann offen hat,
// sagt dieselbe Regel wie in der Annahme (`requestedTimeStateOf`). Liest nur.

// Ein Tag, der ein Datum ergibt.
export type DatedDay = Exclude<RequestedDay, 'none' | 'later'>;

// 0 = Sonntag, wie `weekdayOf`.
const WEEKDAYS: Readonly<
  Record<Exclude<DatedDay, 'today' | 'tomorrow' | 'day_after_tomorrow'>, number>
> = {
  sonntag: 0,
  montag: 1,
  dienstag: 2,
  mittwoch: 3,
  donnerstag: 4,
  freitag: 5,
  samstag: 6,
};
const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;

// Das Kalenderdatum, das der Gast meint. `time` ist `HH:MM` oder `null`, solange sie fehlt; dann gilt der heutige
// Wochentag als heute. Ist die Uhrzeit heute vorbei, meint der Name des heutigen Tages den in einer Woche; „heute“ bleibt
// heute, das berichtigt der Gast. Ausnahme ist die kommende Nacht: „heute um halb eins“, abends gesagt, liegt vor der
// Tagesgrenze und damit am naechsten Kalendertag.
export function requestedDateOf(
  day: DatedDay,
  time: string | null,
  clock: TenantClock,
  now: Date,
): BusinessDate {
  const { timezone, business_day_cutoff: cutoff } = clock;
  const today = businessDateFor(now, timezone, '00:00');
  if (day === 'tomorrow') return daysAfter(today, 1);
  if (day === 'day_after_tomorrow') return daysAfter(today, 2);
  const ahead =
    day === 'today' ? 0 : (WEEKDAYS[day] - weekdayOf(today) + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  if (ahead > 0 || time === null) return daysAfter(today, ahead);
  const passed = requestedInstantOf({ date: today, time }, timezone).getTime() <= now.getTime();
  if (!passed) return today;
  const isNight = (at: string): boolean => minutesOfDay(at) < minutesOfDay(cutoff);
  if (isNight(time) && !isNight(clockIn(now, timezone))) return daysAfter(today, 1);
  return day === 'today' ? today : daysAfter(today, DAYS_PER_WEEK);
}

// Reine Datumsrechnung in UTC, damit keine Sommerzeit einen Tag verschiebt.
function daysAfter(date: BusinessDate, days: number): BusinessDate {
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  return new Date(midnight + days * MS_PER_DAY).toISOString().slice(0, 10);
}

// „19:00“, „19.30“, „19 Uhr“, „19 Uhr 30“.
const SPOKEN_CLOCK = /^(\d{1,2})(?:[:.](\d{2})(?:\s*uhr)?|\s*uhr(?:\s*(\d{2}))?)?$/i;

// Die genannte Uhrzeit als `HH:MM`, oder `undefined`: Raten waere eine Zusage, die der Gast nicht wollte.
export function spokenClockOf(spoken: string): string | undefined {
  const match = SPOKEN_CLOCK.exec(spoken.trim());
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? match[3] ?? 0);
  return hours < 24 && minutes < 60 ? clockOfMinutes(hours * 60 + minutes) : undefined;
}

export interface SaidTime {
  readonly day?: RequestedDay | undefined;
  readonly time?: string | undefined;
}
export interface RequestedTimeRules extends OpeningRules {
  readonly clock: TenantClock;
}

const isDated = (day: RequestedDay): day is DatedDay => day !== 'none' && day !== 'later';

// `undefined`: Der Gast hat keine Wunschzeit genannt, es gilt „so bald wie moeglich“. Eine Uhrzeit ohne Tag faellt nie
// still weg, sonst kaeme die Bestellung sofort.
function undatedCheck(
  day: Exclude<RequestedDay, DatedDay>,
  time: string | undefined,
): RequestedTimeCheck | undefined {
  if (day === 'later') return { outcome: 'preorder_too_far', next_step: 'hand_to_human' };
  return time === undefined ? undefined : { outcome: 'day_missing', next_step: 'ask_time' };
}

export async function checkRequestedTime(
  tx: Tx,
  { day = 'none', time }: SaidTime,
  { now }: Pick<OrderCheckContext, 'now'>,
): Promise<RequestedTimeCheck | undefined> {
  // Ohne Tag zaehlen Uhr und Oeffnungszeiten nicht; gelesen wird dann nichts.
  if (!isDated(day)) return undatedCheck(day, time);
  const clock = await readTenantClock(tx);
  const opening = await readOpeningRules(tx, clock.timezone, now);
  return datedCheck(day, time, { clock, ...opening }, now);
}

// Dasselbe Urteil ohne Datenbank: Uhr, Oeffnungszeiten und Ausnahmen kommen herein.
export function requestedTimeCheckOf(
  { day = 'none', time }: SaidTime,
  rules: RequestedTimeRules,
  now: Date,
): RequestedTimeCheck | undefined {
  return isDated(day) ? datedCheck(day, time, rules, now) : undatedCheck(day, time);
}

function datedCheck(
  day: DatedDay,
  said: string | undefined,
  { clock, windows, closures }: RequestedTimeRules,
  now: Date,
): RequestedTimeCheck {
  const time = spokenClockOf(said ?? '') ?? null;
  const date = requestedDateOf(day, time, clock, now);
  const state = requestedTimeStateOf(
    { date, time },
    clock.timezone,
    now,
    windows,
    closures,
    clock.business_day_cutoff,
  );
  const next_step = 'ask_time';
  switch (state.state) {
    case 'past':
      return { outcome: 'time_past', next_step };
    case 'rest_day':
      return { outcome: 'rest_day', next_step, date, reason: state.reason };
    case 'closed':
      return { outcome: 'closed_at_time', next_step, date, hours: state.hours };
    case 'time_missing':
      return { outcome: 'time_missing', next_step };
    case 'ok':
      if (time === null) throw new Error('datedCheck: geoeffnet ohne Uhrzeit');
      return { outcome: 'ok', next_step: 'proceed', requested_time: { date, time } };
  }
}
