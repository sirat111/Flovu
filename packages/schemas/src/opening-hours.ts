import { z } from 'zod';

// Oeffnungszeiten und datierte Ausnahmen (FA-18). `tenant_id` ist eine reine DB-Spalte und steht hier
// nicht.

// Die eine Formatregel fuer Uhrzeiten. `HH:MM:SS[.fff]` wird toleriert, weil PostgreSQL eine
// `time`-Spalte so liefert. Gruppen 1/2 = Stunde/Minute; `minutesOfDay` in core nutzt dieselbe
// Konstante, damit Schema und Parser nie auseinanderlaufen.
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

export const TimeOfDaySchema = z.string().regex(TIME_OF_DAY_PATTERN, 'time must be HH:MM');
export type TimeOfDay = z.infer<typeof TimeOfDaySchema>;

// So weit schaut die Regel „wann wird wieder geoeffnet?" voraus; dahinter ist keine Oeffnung bekannt. Hier,
// damit Kern und Oberflaeche dieselbe Zahl nennen (die Oberflaeche importiert nur dieses Paket).
export const OPENING_LOOKAHEAD_DAYS = 14;

// 0 = Sonntag … 6 = Samstag wie JS `Date.getDay()`. Es ist der Beginntag des Fensters.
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

export const ClosureKindSchema = z.enum(['ruhetag', 'urlaub', 'feiertag', 'sonderzeit']);
export type ClosureKind = z.infer<typeof ClosureKindSchema>;

// Diskriminierte Union auf `kind`: `ruhetag|urlaub|feiertag` schliessen den Beginntag ganz und tragen
// keine Sonderzeiten; `sonderzeit` ersetzt die Wochenregel und braucht beide Zeiten. Eine flache Form
// mit zwei unabhaengig nullbaren Zeiten liesse unvollstaendige oder widerspruechliche Saetze zu.
// Dieselbe Kopplung erzwingt die DB per CHECK (`closures_special_times_ck`).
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
