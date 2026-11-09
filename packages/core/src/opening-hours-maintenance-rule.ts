import type { OpeningWindowInput, OpeningWindowIssue, OpeningWindowProblem } from '@fluvo/schemas';
import { isOpenAt, type DatedClosure, type OpeningWindow } from './opening-hours-rule.js';
import { minutesOfDay } from './time-of-day.js';

// Reine Regeln der Oeffnungszeiten-Pflege (FA-18, Q47), ohne DB und ohne Uhr. Ein Fenster gehoert zu seinem
// Beginntag und darf ueber Mitternacht gehen. Gespeichert wird nur, was spaeter eindeutig gilt:
//  - Von und Bis sind verschieden (ein Fenster `open === close` waere nie offen und saehe gepflegt aus).
//  - Die Tagesgrenze liegt in keinem Fenster (FA-18-T12), sonst schluege der Geschaeftstag mitten im Betrieb um.
//    Auf Beginn oder Ende darf sie liegen.
//  - Kein Fenster ueberschneidet sich mit einem anderen derselben Woche, auch ueber Mitternacht in den Folgetag und
//    von Samstag in den Sonntag; Fenster, die sich nur beruehren, sind erlaubt.
// Betroffen ist eine Vorbestellung, deren Wunschzeit vor der Aenderung in der Oeffnungszeit lag und danach nicht.

const MINUTES_PER_DAY = 1440;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;

export interface OpeningRulesSnapshot {
  readonly windows: readonly OpeningWindow[];
  readonly closures: readonly DatedClosure[];
}

interface WeekInterval {
  readonly start: number;
  readonly length: number;
}

function cutoffInside(open: number, close: number, cutoff: number): boolean {
  return open < close ? cutoff > open && cutoff < close : cutoff > open || cutoff < close;
}

function intervalOf(weekday: number, open: number, close: number): WeekInterval {
  return {
    start: weekday * MINUTES_PER_DAY + open,
    length: close > open ? close - open : close + MINUTES_PER_DAY - open,
  };
}

// Die Woche ist ein Kreis: Samstag Nacht laeuft in den Sonntag.
function overlaps(a: WeekInterval, b: WeekInterval): boolean {
  return [-MINUTES_PER_WEEK, 0, MINUTES_PER_WEEK].some((shift) => {
    const start = b.start + shift;
    return a.start < start + b.length && start < a.start + a.length;
  });
}

// Die Probleme der neuen Fenster eines Wochentags, je Fenster das erste: Von gleich Bis, Tagesgrenze darin,
// Ueberschneidung. Zwei neue Fenster, die sich ueberschneiden, melden das spaeter beginnende. `otherWindows` ist die
// gespeicherte Woche; die alten Fenster des bearbeiteten Tags zaehlen nicht, sie werden ersetzt.
export function openingWindowIssues(
  weekday: number,
  windows: readonly OpeningWindowInput[],
  otherWindows: readonly OpeningWindow[],
  cutoff: string,
): OpeningWindowIssue[] {
  const cutoffAt = minutesOfDay(cutoff);
  const problems = new Map<number, OpeningWindowProblem>();
  const fresh = windows.map((window, index) => {
    const open = minutesOfDay(window.open);
    const close = minutesOfDay(window.close);
    if (open === close) problems.set(index, 'same_times');
    else if (cutoffInside(open, close, cutoffAt)) problems.set(index, 'cutoff_inside');
    return { index, interval: intervalOf(weekday, open, close) };
  });
  // Ein gespeichertes Fenster mit Von gleich Bis ist nie offen und belegt keine Zeit.
  const others = otherWindows
    .filter((w) => w.weekday !== weekday)
    .map((w) => ({
      weekday: w.weekday,
      open: minutesOfDay(w.open_time),
      close: minutesOfDay(w.close_time),
    }))
    .filter((w) => w.open !== w.close)
    .map((w) => intervalOf(w.weekday, w.open, w.close));

  const usable = fresh.filter((f) => problems.get(f.index) !== 'same_times');
  for (const current of usable) {
    if (problems.has(current.index)) continue;
    const clashesWithWeek = others.some((other) => overlaps(current.interval, other));
    const clashesWithDay = usable.some(
      (other) =>
        other.index !== current.index &&
        overlaps(current.interval, other.interval) &&
        (other.interval.start < current.interval.start ||
          (other.interval.start === current.interval.start && other.index < current.index)),
    );
    if (clashesWithWeek || clashesWithDay) problems.set(current.index, 'overlap');
  }
  return [...problems.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, problem]) => ({ index, problem }));
}

// Andere Zeiten eines datierten Tags ersetzen dessen Wochenregel; dieselben Regeln fuer das eine Fenster.
export function specialHoursIssue(
  open: string,
  close: string,
  cutoff: string,
): Exclude<OpeningWindowProblem, 'overlap'> | null {
  const from = minutesOfDay(open);
  const to = minutesOfDay(close);
  if (from === to) return 'same_times';
  return cutoffInside(from, to, minutesOfDay(cutoff)) ? 'cutoff_inside' : null;
}

// Die Vorbestellungen, die durch die Aenderung aus der Oeffnungszeit fallen, in der gegebenen Reihenfolge. Eine, die
// schon vorher ausserhalb lag, nennt diese Aenderung nicht.
export function preordersClosedBy<T extends { readonly requested_time: string }>(
  orders: readonly T[],
  timezone: string,
  before: OpeningRulesSnapshot,
  after: OpeningRulesSnapshot,
): T[] {
  return orders.filter((order) => {
    const at = new Date(order.requested_time);
    return (
      isOpenAt(at, timezone, before.windows, before.closures) &&
      !isOpenAt(at, timezone, after.windows, after.closures)
    );
  });
}
