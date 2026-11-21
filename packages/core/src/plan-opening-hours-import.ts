import {
  ClockInputSchema,
  importLookupKey,
  OPENING_HOURS_REQUIRED_COLUMNS,
  OPENING_HOURS_SHEET,
  OpeningHoursColumnNameSchema,
  OpeningHoursHintSchema,
  OpeningHoursImportPlanSchema,
  OpeningHoursIssueSchema,
  MAX_OPENING_WINDOWS_PER_DAY,
  type CreateTenantInput,
  type OpeningHoursHint,
  type OpeningHoursImportPlan,
  type OpeningHoursIssue,
  type OpeningHoursIssueReason,
  type OpeningWindowProblem,
  type PlannedOpeningWindow,
} from '@fluvo/schemas';
import {
  orderSetupFindings,
  readSetupSheet,
  SetupFindings,
  type SetupRow,
} from './delivery-setup-sheet.js';
import { openingWindowIssues } from './opening-hours-maintenance-rule.js';
import type { OpeningWindow } from './opening-hours-rule.js';

// Wochen-Öffnungszeiten eines neuen Restaurants aus `oeffnungszeiten.csv` (Format in @fluvo/schemas,
// delivery-setup-import.ts), rein und ohne Datenbank: entweder die ganze Woche mit der Herkunft jedes Fensters, oder
// alle Fehler der Datei auf einmal; Hinweise in beiden Fällen. Uhrzeiten prüft das Eingabe-Schema des Befehls für
// einen Wochentag, die Fensterregeln (Von ungleich Bis, Tagesgrenze in keinem Fenster, keine Überschneidung in der
// Woche) sind die der Öffnungszeiten-Pflege (`openingWindowIssues`). Ein Wochentag ohne Zeile ist Ruhetag. Die Datei
// ist freiwillig. Meldungen nennen nie einen Zelleninhalt.

export type OpeningHoursImportPlanResult =
  | {
      readonly ok: true;
      // `null`: Die Datei liegt nicht im Ordner.
      readonly plan: OpeningHoursImportPlan | null;
      readonly hints: readonly OpeningHoursHint[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly OpeningHoursIssue[];
      readonly hints: readonly OpeningHoursHint[];
    };

const COLUMNS = OpeningHoursColumnNameSchema.options;
// 0 = Sonntag … 6 = Samstag, wie der Kern die Woche zählt.
const WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

// Feiertage sind datierte Ausnahmen, keine Wochenregel: Eine Zeile mit diesem Tag wird nicht übernommen, nur
// angezeigt, gleich was in Von und Bis steht.
const HOLIDAY_DAY_NAMES: ReadonlySet<string> = new Set(['feiertag', 'feiertage']);

function isHolidayRow(day: string): boolean {
  return HOLIDAY_DAY_NAMES.has(importLookupKey(day));
}

// Montag zuerst, so wird ein Bereich gelesen (Sa-So, nicht So-Mo); dazu der Wochentag des Kerns.
const DAY_NAMES: readonly (readonly [short: string, long: string, weekday: number])[] = [
  ['mo', 'montag', 1],
  ['di', 'dienstag', 2],
  ['mi', 'mittwoch', 3],
  ['do', 'donnerstag', 4],
  ['fr', 'freitag', 5],
  ['sa', 'samstag', 6],
  ['so', 'sonntag', 0],
];

// Platz in DAY_NAMES; das Kürzel auch mit Punkt.
function dayPosition(name: string): number | undefined {
  const index = DAY_NAMES.findIndex(
    ([short, long]) => name === short || name === `${short}.` || name === long,
  );
  return index === -1 ? undefined : index;
}

// Ein Tag oder ein Bereich mit Bindestrich oder Halbgeviertstrich. `undefined`: kein Tag oder ein Bereich rückwärts.
function weekdaysOf(text: string): number[] | undefined {
  const parts = importLookupKey(text).split(/ ?[-–] ?/);
  if (parts.length > 2) return undefined;
  const positions = parts.map(dayPosition);
  const from = positions[0];
  const to = positions.length === 2 ? positions[1] : from;
  if (from === undefined || to === undefined || to < from) return undefined;
  return DAY_NAMES.slice(from, to + 1).map(([, , weekday]) => weekday);
}

// H:MM oder HH:MM, Sekunden nur :00. Geschrieben wird HH:MM, wie der Befehl es annimmt.
const CLOCK = /^(\d{1,2}):(\d{2})(?::00)?$/;

function clockOf(text: string, end: boolean): string | undefined {
  const match = CLOCK.exec(text.trim());
  const hours = match?.[1];
  const minutes = match?.[2];
  if (hours === undefined || minutes === undefined) return undefined;
  // 24:00 als Ende ist Mitternacht; so schreiben es viele Aushänge.
  if (end && hours === '24' && minutes === '00') return '00:00';
  const clock = ClockInputSchema.safeParse(`${hours.padStart(2, '0')}:${minutes}`);
  return clock.success ? clock.data : undefined;
}

const PROBLEM_REASON: Readonly<Record<OpeningWindowProblem, OpeningHoursIssueReason>> = {
  same_times: 'window_same_times',
  cutoff_inside: 'window_cutoff_inside',
  overlap: 'window_overlap',
};

interface RowWindow {
  readonly weekday: number;
  readonly open: string;
  readonly close: string;
  readonly row: number;
}

type HoursFindings = SetupFindings<OpeningHoursIssueReason>;

// Die Fenster einer Zeile, je Tag des Bereichs eines; `undefined` bei einem Fehler, gemeldet.
function windowsOfRow(
  r: SetupRow<'Tag' | 'Von' | 'Bis'>,
  findings: HoursFindings,
): RowWindow[] | undefined {
  const weekdays = weekdaysOf(r.cell('Tag'));
  if (weekdays === undefined) findings.error(r.row, 'Tag', 'weekday_invalid');
  const open = clockOf(r.cell('Von'), false);
  if (open === undefined) findings.error(r.row, 'Von', 'time_invalid');
  const close = clockOf(r.cell('Bis'), true);
  if (close === undefined) findings.error(r.row, 'Bis', 'time_invalid');
  if (weekdays === undefined || open === undefined || close === undefined) return undefined;
  return weekdays.map((weekday) => ({ weekday, open, close, row: r.row }));
}

// Die Regeln der Öffnungszeiten-Pflege, Tag für Tag gegen die übrige Woche. Ein Bereich meldet einen Fehler an seiner
// Zeile einmal, auch wenn er an mehreren Tagen auftritt. Hat ein Tag zu viele Fenster, bleibt es bei diesem Fehler:
// Die Prüfung jedes Fensters gegen alle anderen wüchse mit einer langen Datei quadratisch.
function checkWeek(windows: readonly RowWindow[], cutoff: string, findings: HoursFindings): void {
  const days = WEEKDAYS.map((weekday) => windows.filter((w) => w.weekday === weekday));
  let tooMany = false;
  for (const day of days) {
    const extra = day.slice(MAX_OPENING_WINDOWS_PER_DAY);
    extra.forEach((w) => findings.error(w.row, null, 'too_many_windows'));
    if (extra.length > 0) tooMany = true;
  }
  if (tooMany) return;
  for (const weekday of WEEKDAYS) {
    const day = days[weekday] ?? [];
    const others: OpeningWindow[] = windows
      .filter((w) => w.weekday !== weekday)
      .map((w) => ({ weekday: w.weekday, open_time: w.open, close_time: w.close }));
    for (const { index, problem } of openingWindowIssues(weekday, day, others, cutoff)) {
      const row = day[index]?.row;
      if (row !== undefined) findings.error(row, null, PROBLEM_REASON[problem]);
    }
  }
}

export function planOpeningHoursImport(
  bytes: Uint8Array | undefined,
  tenant: Pick<CreateTenantInput, 'business_day_cutoff'>,
): OpeningHoursImportPlanResult {
  if (bytes === undefined) return { ok: true, plan: null, hints: [] };
  const findings: HoursFindings = new SetupFindings();
  const hints: OpeningHoursHint[] = [];

  const rows = readSetupSheet(
    bytes,
    { columns: COLUMNS, required: OPENING_HOURS_REQUIRED_COLUMNS },
    findings,
  );
  const windows: RowWindow[] = [];
  let taken = 0;
  if (rows !== undefined) {
    for (const r of rows) {
      if (findings.isStopped) break;
      if (isHolidayRow(r.cell('Tag'))) {
        hints.push({
          sheet: OPENING_HOURS_SHEET,
          row: r.row,
          column: 'Tag',
          reason: 'holiday_row_ignored',
        });
        continue;
      }
      taken++;
      windows.push(...(windowsOfRow(r, findings) ?? []));
    }
    if (!findings.isStopped) checkWeek(windows, tenant.business_day_cutoff, findings);
    if (taken === 0)
      hints.push({ sheet: OPENING_HOURS_SHEET, row: null, column: null, reason: 'no_rows' });
  }

  const days = WEEKDAYS.map((weekday) => ({
    weekday,
    windows: windows
      .filter((w) => w.weekday === weekday)
      .map((w): PlannedOpeningWindow => ({
        open: w.open,
        close: w.close,
        source: { sheet: OPENING_HOURS_SHEET, row: w.row },
      })),
  }));
  const ok = findings.errors.length === 0 && rows !== undefined;
  // Ein Ruhetag ist nur auffällig, wenn die Datei sonst stimmt und überhaupt etwas übernimmt; bei Fehlern wäre er
  // vielleicht nur die Folge einer abgelehnten Zeile.
  if (ok && taken > 0) {
    for (const day of days) {
      if (day.windows.length === 0) {
        hints.push({
          sheet: OPENING_HOURS_SHEET,
          row: null,
          column: null,
          reason: 'day_closed',
          weekday: day.weekday,
        });
      }
    }
  }

  // Meldungen tragen nur Werte aus dem Format; die Prüfung am Schema hält das fest.
  const orderedHints = OpeningHoursHintSchema.array().parse(orderSetupFindings(hints, COLUMNS));
  if (!ok) {
    const errors = findings.errors.map((f) => ({ sheet: OPENING_HOURS_SHEET, ...f }));
    return {
      ok: false,
      errors: OpeningHoursIssueSchema.array().parse(orderSetupFindings(errors, COLUMNS)),
      hints: orderedHints,
    };
  }
  // Der Plan baut auf der Eingabe des Befehls für einen Wochentag auf; scheitert er daran, ist oben eine Regel
  // verletzt.
  return { ok: true, plan: OpeningHoursImportPlanSchema.parse({ days }), hints: orderedHints };
}
