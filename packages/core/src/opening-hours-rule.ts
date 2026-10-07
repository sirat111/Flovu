import { ClosureKindSchema, type Closure, type OpeningHours } from '@fluvo/schemas';
import { minutesOfDay } from './time-of-day.js';

// Betriebspruefung „ist zur Zeit X geoeffnet?" (AP-020, Plan B3; FA-18 Runde 61; architect-
// Entscheidung 3). Reine Funktion: Uhr hereingereicht, Zeitzonen-Arithmetik ueber
// `Intl.DateTimeFormat` der Laufzeit (wie business-date.ts, keine neue Abhaengigkeit).
//
// Regeln:
//  - Kalender-Wochentag + Ortszeit in `timezone`; `weekday` 0 = Sonntag … 6 = Samstag.
//  - Fenster `[open, close)`: open inklusive, close exklusiv.
//  - `close < open` = ueber Mitternacht; das Fenster gehoert zum BEGINNTAG `weekday`. Deshalb werden
//    zwei Beginntage geprueft: der heutige (Fenster, die heute beginnen) und der gestrige (nur dessen
//    Fenster ueber Mitternacht, solange `now < close`).
//  - Datierte `closures` haben Vorrang und wirken auf den Beginntag: `ruhetag|urlaub|feiertag` → der
//    Beginntag hat kein Fenster (auch nicht nach Mitternacht); `sonderzeit` → nur
//    `special_open..special_close` statt der Wochenregel. Volle Schliessung schlaegt Sonderzeit.
//  - Unabhaengig von `business_day_cutoff` (Geschaeftstag ist eine andere Frage, business-date.ts).

// Eingabeformen als Ausschnitt der Schema-Typen (eine Definition je Datenform, @fluvo/schemas).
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
  const d = new Date(utcMidnight);
  return { date: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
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

export function isOpenAt(
  now: Date,
  timezone: string,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const nowMinutes = partValue(parts, 'hour') * 60 + partValue(parts, 'minute');
  const todayUtc = Date.UTC(
    partValue(parts, 'year'),
    partValue(parts, 'month') - 1,
    partValue(parts, 'day'),
  );
  const today = localDayFromUtcMidnight(todayUtc);
  const yesterday = localDayFromUtcMidnight(todayUtc - MS_PER_DAY);

  // Heute beginnende Fenster: normal bis `close`, ueber Mitternacht bis Tagesende.
  const openToday = windowsForBeginDay(today, openingHours, closures).some((w) =>
    crossesMidnight(w) ? nowMinutes >= w.open : w.open <= nowMinutes && nowMinutes < w.close,
  );
  if (openToday) return true;

  // Gestern begonnene Fenster ueber Mitternacht reichen bis `close` heute.
  return windowsForBeginDay(yesterday, openingHours, closures).some(
    (w) => crossesMidnight(w) && nowMinutes < w.close,
  );
}
