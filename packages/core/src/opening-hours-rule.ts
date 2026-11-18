import {
  BusinessDateSchema,
  ClosureKindSchema,
  type BusinessDate,
  OPENING_LOOKAHEAD_DAYS,
  type Closure,
  type OpeningHours,
  type OpeningWindowText,
  type RestDayReason,
  type Weekday,
} from '@fluvo/schemas';
import { zonedWallTimeToUtc } from './business-date.js';
import { clockOfMinutes, minutesOfDay } from './time-of-day.js';

// „Ist zur Zeit X geoeffnet?" (FA-18). Regeln:
//  - Kalender-Wochentag + Ortszeit in `timezone`; `weekday` 0 = Sonntag … 6 = Samstag.
//  - Fenster `[open, close)`: open inklusive, close exklusiv.
//  - `close < open` = ueber Mitternacht; das Fenster gehoert zum BEGINNTAG `weekday`. Deshalb werden
//    zwei Beginntage geprueft: der heutige (Fenster, die heute beginnen) und der gestrige (nur dessen
//    Fenster ueber Mitternacht, solange `now < close`).
//  - Datierte `closures` haben Vorrang und wirken auf den Beginntag: `ruhetag|urlaub|feiertag` → der
//    Beginntag hat kein Fenster (auch nicht nach Mitternacht); `sonderzeit` → nur
//    `special_open..special_close` statt der Wochenregel. Volle Schliessung schlaegt Sonderzeit.
//  - Unabhaengig von `business_day_cutoff` (Geschaeftstag ist eine andere Frage, business-date.ts).
// „Wann wird wieder geoeffnet?" (`nextOpeningAt`) liest dieselben Fenster und Ausnahmen.

export type OpeningWindow = Pick<OpeningHours, 'weekday' | 'open_time' | 'close_time'>;

// `Omit` auf der Union `Closure` ist nicht distributiv: `special_open`/`special_close` werden hier
// bewusst zu `string | null` zusammengefasst, denn die Zeile kommt aus der DB, wo die Kopplung an
// `kind` ein CHECK traegt. `kind` bleibt auf `string` geweitet (DB-Zeile) und wird in
// `windowsForBeginDay` gegen `ClosureKindSchema` revalidiert — ein fremder Wert ist eine verletzte
// DB-Invariante und wird geworfen, nie geraten.
export type DatedClosure = Omit<Closure, 'id' | 'kind'> & { readonly kind: string };

interface MinuteWindow {
  readonly open: number;
  readonly close: number;
}

interface LocalDay {
  // ISO-Datum `YYYY-MM-DD` des Ortsdatums.
  readonly date: string;
  readonly weekday: number;
}

const MS_PER_DAY = 86_400_000;

function partValue(parts: readonly Intl.DateTimeFormatPart[], type: string): number {
  const value = parts.find((p) => p.type === type)?.value;
  if (value === undefined) throw new Error(`Intl.DateTimeFormat lieferte kein Feld ${type}`);
  return Number(value);
}

// Ortsdatum als UTC-Mitternacht abgebildet: Wochentag und „ein Tag zurueck" sind dann reine
// Kalenderarithmetik ohne Sommerzeit-Faelle.
function localDayFromUtcMidnight(utcMidnight: number): LocalDay {
  const date = new Date(utcMidnight).toISOString().slice(0, 10);
  return { date, weekday: weekdayOf(date) };
}

// Wochentag eines Kalenderdatums `YYYY-MM-DD`, 0 = Sonntag wie `opening_hours.weekday`. Das Datum wird als
// UTC-Mitternacht gelesen, damit keine Zeitzone und keine Sommerzeit den Tag verschiebt.
// `Date.parse` rollt einen unmoeglichen Tag wie 2026-02-30 still in den Folgemonat; das Schema lehnt ihn ab.
export function weekdayOf(date: BusinessDate): Weekday {
  if (!BusinessDateSchema.safeParse(date).success) throw new RangeError('date must be YYYY-MM-DD');
  return new Date(Date.parse(`${date}T00:00:00.000Z`)).getUTCDay();
}

// Ergibt die Fenster (in Minuten), die am Beginntag `day` gelten — nach Vorrang der Ausnahmen.
function windowsForBeginDay(
  day: LocalDay,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
): readonly MinuteWindow[] {
  const dated = closures.filter((c) => c.date_from <= day.date && day.date <= c.date_to);
  let specialWindows: MinuteWindow[] | undefined;
  for (const closure of dated) {
    const kind = ClosureKindSchema.safeParse(closure.kind);
    if (!kind.success) throw new Error('isOpenAt: unbekannte Art einer Ausnahme (closures.kind)');
    if (kind.data !== 'sonderzeit') return [];
    specialWindows ??= [];
    // Sonderzeit ohne beide Zeiten ist unvollstaendig gepflegt → kein Fenster (zu), nie raten.
    if (closure.special_open !== null && closure.special_close !== null) {
      specialWindows.push({
        open: minutesOfDay(closure.special_open),
        close: minutesOfDay(closure.special_close),
      });
    }
  }
  if (specialWindows !== undefined) return specialWindows;
  return openingHours
    .filter((w) => w.weekday === day.weekday)
    .map((w) => ({ open: minutesOfDay(w.open_time), close: minutesOfDay(w.close_time) }));
}

function crossesMidnight(window: MinuteWindow): boolean {
  return window.close < window.open;
}

// Ortszeit des Zeitpunkts: Minute des Tages und das Ortsdatum als UTC-Mitternacht.
function localClock(
  now: Date,
  timezone: string,
): { readonly nowMinutes: number; readonly todayUtc: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  return {
    nowMinutes: partValue(parts, 'hour') * 60 + partValue(parts, 'minute'),
    todayUtc: Date.UTC(
      partValue(parts, 'year'),
      partValue(parts, 'month') - 1,
      partValue(parts, 'day'),
    ),
  };
}

function windowText(window: MinuteWindow): OpeningWindowText {
  return { open: clockOfMinutes(window.open), close: clockOfMinutes(window.close) };
}

// Das Fenster, das den Zeitpunkt traegt, nach den Regeln oben; `null`, wenn zu ist. Es kann vom Vortag stammen.
export function windowCarrying(
  now: Date,
  timezone: string,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
): OpeningWindowText | null {
  const { nowMinutes, todayUtc } = localClock(now, timezone);
  const today = localDayFromUtcMidnight(todayUtc);
  const yesterday = localDayFromUtcMidnight(todayUtc - MS_PER_DAY);

  // Heute beginnende Fenster: normal bis `close`, ueber Mitternacht bis Tagesende.
  const fromToday = windowsForBeginDay(today, openingHours, closures).find((w) =>
    crossesMidnight(w) ? nowMinutes >= w.open : w.open <= nowMinutes && nowMinutes < w.close,
  );
  if (fromToday !== undefined) return windowText(fromToday);

  // Gestern begonnene Fenster ueber Mitternacht reichen bis `close` heute.
  const fromYesterday = windowsForBeginDay(yesterday, openingHours, closures).find(
    (w) => crossesMidnight(w) && nowMinutes < w.close,
  );
  return fromYesterday === undefined ? null : windowText(fromYesterday);
}

export function isOpenAt(
  now: Date,
  timezone: string,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
): boolean {
  return windowCarrying(now, timezone, openingHours, closures) !== null;
}

// Die Fenster, die an einem Kalendertag beginnen, nach Uhrzeit. Ein Fenster mit `open === close` ist nie offen.
export function openingWindowsOn(
  date: string,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
): readonly OpeningWindowText[] {
  const day = localDayFromUtcMidnight(Date.parse(`${date}T00:00:00.000Z`));
  return windowsForBeginDay(day, openingHours, closures)
    .filter((w) => w.open !== w.close)
    .sort((a, b) => a.open - b.open)
    .map(windowText);
}

// Warum ein Tag kein Fenster hat: die datierte Ausnahme, sonst der Ruhetag der Woche.
export function restDayReasonOn(date: string, closures: readonly DatedClosure[]): RestDayReason {
  for (const closure of closures) {
    if (closure.date_from > date || date > closure.date_to) continue;
    if (closure.kind === 'urlaub' || closure.kind === 'feiertag') return closure.kind;
  }
  return 'ruhetag';
}

// Der naechste Fensterbeginn nach `now`, nach denselben Regeln wie `isOpenAt`; `null`, wenn im Vorausblick
// keiner liegt (keine Zeiten gepflegt, langer Urlaub). Ein Fenster mit `open === close` ist nie offen und
// zaehlt nicht.
export function nextOpeningAt(
  now: Date,
  timezone: string,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
): Date | null {
  const { todayUtc } = localClock(now, timezone);
  for (let offset = 0; offset <= OPENING_LOOKAHEAD_DAYS; offset += 1) {
    const dayUtc = todayUtc + offset * MS_PER_DAY;
    const calendar = new Date(dayUtc);
    const opens = windowsForBeginDay(localDayFromUtcMidnight(dayUtc), openingHours, closures)
      .filter((w) => w.open !== w.close)
      .map((w) => w.open)
      .sort((a, b) => a - b);
    for (const open of opens) {
      const opening = zonedWallTimeToUtc(
        calendar.getUTCFullYear(),
        calendar.getUTCMonth() + 1,
        calendar.getUTCDate(),
        open,
        timezone,
      );
      if (opening.getTime() > now.getTime()) return opening;
    }
  }
  return null;
}
