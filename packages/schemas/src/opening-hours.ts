import { z } from 'zod';

// Oeffnungszeiten und datierte Ausnahmen (AP-020, Plan B1; K5 `opening_hours`, `closures`, FA-18
// Runde 61). Eine Definition je Datenform; Typ per z.infer; snake_case wie die DB-Spalten; `.strict()`.
// `tenant_id` ist eine reine DB-Spalte und steht hier nicht.

// DIE EINE Formatregel fuer Uhrzeiten (Pruefrunde 1 AP-020): `HH:MM`, 00:00–23:59; `HH:MM:SS[.fff]`
// wird toleriert, weil PostgreSQL eine `time`-Spalte so liefert (gleiches Muster wie
// `business_day_cutoff`). Gruppen 1/2 = Stunde/Minute — `minutesOfDay` in core nutzt dieselbe
// Konstante, damit Schema und Parser nie auseinanderlaufen.
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

export const TimeOfDaySchema = z.string().regex(TIME_OF_DAY_PATTERN, 'time must be HH:MM');
export type TimeOfDay = z.infer<typeof TimeOfDaySchema>;

// Wochentag 0 = Sonntag … 6 = Samstag (JS `Date.getDay()`-Konvention, festgelegt in AP-020 Phase 2;
// K5 sagt nur „0–6"). Es ist der BEGINNTAG des Fensters.
export const WeekdaySchema = z.number().int().min(0).max(6);
export type Weekday = z.infer<typeof WeekdaySchema>;

// Ein Zeitfenster; mehrere Zeilen je Tag erlaubt (Mittagspause). Ist `close_time < open_time`, geht
// das Fenster ueber Mitternacht und gehoert zum Beginntag — die Bedeutung liegt in `isOpenAt`, die
// Form erlaubt es bewusst ohne Einschraenkung.
export const OpeningHoursSchema = z
  .object({
    id: z.uuid(),
    weekday: WeekdaySchema,
    open_time: TimeOfDaySchema,
    close_time: TimeOfDaySchema,
  })
  .strict();
export type OpeningHours = z.infer<typeof OpeningHoursSchema>;

// Art der datierten Ausnahme als Literal-Union (kein freier String, kein DB-ENUM).
export const ClosureKindSchema = z.enum(['ruhetag', 'urlaub', 'feiertag', 'sonderzeit']);
export type ClosureKind = z.infer<typeof ClosureKindSchema>;

// Datierte Ausnahme von der Wochenregel als DISKRIMINIERTE UNION auf `kind` (Pruefrunde 1 AP-020):
// `ruhetag|urlaub|feiertag` schliessen den Beginntag ganz und tragen KEINE Sonderzeiten (beide
// `null`); `sonderzeit` ersetzt die Wochenregel durch `special_open..special_close` und BRAUCHT
// beide. Eine flache Form mit zwei unabhaengig nullbaren Zeiten liesse unvollstaendige oder
// widerspruechliche Saetze zu. Dieselbe Kopplung erzwingt die DB per CHECK (`closures_special_times_ck`).
const ClosureBaseShape = {
  id: z.uuid(),
  date_from: z.iso.date(),
  date_to: z.iso.date(),
} as const;

export const FullDayClosureSchema = z
  .object({
    ...ClosureBaseShape,
    kind: z.enum(['ruhetag', 'urlaub', 'feiertag']),
    special_open: z.null(),
    special_close: z.null(),
  })
  .strict();

export const SpecialHoursClosureSchema = z
  .object({
    ...ClosureBaseShape,
    kind: z.literal('sonderzeit'),
    special_open: TimeOfDaySchema,
    special_close: TimeOfDaySchema,
  })
  .strict();

export const ClosureSchema = z.discriminatedUnion('kind', [
  FullDayClosureSchema,
  SpecialHoursClosureSchema,
]);
export type Closure = z.infer<typeof ClosureSchema>;
