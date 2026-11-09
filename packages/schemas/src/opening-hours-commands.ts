import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { StoredIdSchema } from './http/read-shared.js';
import { NonNegativeCentsSchema } from './money.js';
import { ClosureKindSchema, TimeOfDaySchema, WeekdaySchema } from './opening-hours.js';
import { OrderTypeSchema } from './order-type.js';
import { UserRoleSchema } from './user-role.js';

// Pflege der Oeffnungszeiten und der datierten Ausnahmen (FA-18, Q47). Rolle und Akteur setzt die aufrufende
// Schicht aus der Sitzung, nie aus dem Body. Ob die Tagesgrenze in einem Fenster liegt, ob sich Fenster ueberschneiden
// und welche Vorbestellungen eine Aenderung trifft, entscheidet der Kern, weil Tagesgrenze, uebrige Woche und
// Bestellungen beim Restaurant liegen. Trifft eine Aenderung angenommene Vorbestellungen, lehnt der Kern ab und
// nennt sie (`preorders_affected`); gespeichert wird erst, wenn die Eingabe genau diese Bestellungen bestaetigt.
// Storniert wird nie etwas.

// Mehr Fenster an einem Tag pflegt niemand (Mittagspause, Abend, Nacht).
export const MAX_OPENING_WINDOWS_PER_DAY = 6;
// Ein Urlaub ueber mehr als ein Jahr ist ein Tippfehler.
export const MAX_CLOSURE_DAYS = 366;
// Obergrenze der bestaetigten Bestellungen in einer Eingabe, gegen Aufblaehung.
export const MAX_CONFIRMED_ORDERS = 1000;

// Eingabe nur als `HH:MM`; die Lese-Form toleriert Sekunden aus der `time`-Spalte (`TimeOfDaySchema`).
export const ClockInputSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM');

export const OpeningWindowInputSchema = z
  .object({ open: ClockInputSchema, close: ClockInputSchema })
  .strict();
export type OpeningWindowInput = z.infer<typeof OpeningWindowInputSchema>;

// Die Vorbestellungen, die der Mensch nach der Warnung bestaetigt hat. Fehlt das Feld, ist nichts bestaetigt.
const ConfirmedOrdersShape = {
  confirmed_order_ids: z.array(z.uuid()).max(MAX_CONFIRMED_ORDERS).optional(),
} as const;

const OpeningDayShape = {
  // Leer = Ruhetag.
  windows: z.array(OpeningWindowInputSchema).max(MAX_OPENING_WINDOWS_PER_DAY),
  ...ConfirmedOrdersShape,
} as const;

export const SetOpeningDayInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, weekday: WeekdaySchema, ...OpeningDayShape })
  .strict();
export type SetOpeningDayInput = z.infer<typeof SetOpeningDayInputSchema>;

const MS_PER_DAY = 86_400_000;

// Tage einschliesslich beider Enden; reine Kalenderarithmetik auf UTC-Mitternacht.
export function closureDays(dateFrom: string, dateTo: string): number {
  return (
    (Date.parse(`${dateTo}T00:00:00.000Z`) - Date.parse(`${dateFrom}T00:00:00.000Z`)) / MS_PER_DAY +
    1
  );
}

const ClosureDatesShape = { date_from: z.iso.date(), date_to: z.iso.date() } as const;

// Wie `ClosureSchema`: Ganztags-Arten ohne Zeiten, die Sonderzeit mit beiden Zeiten. Eine Annahme-Person darf
// datierte Ausnahmen eintragen (FA-18 2a), die Wochenregel nicht.
const FullDayClosureShape = {
  ...ClosureDatesShape,
  kind: ClosureKindSchema.extract(['ruhetag', 'urlaub', 'feiertag']),
  ...ConfirmedOrdersShape,
} as const;

const SpecialHoursClosureShape = {
  ...ClosureDatesShape,
  kind: z.literal('sonderzeit'),
  special_open: ClockInputSchema,
  special_close: ClockInputSchema,
  ...ConfirmedOrdersShape,
} as const;

const SessionShape = { role: UserRoleSchema, actor: ActorSchema } as const;

function datesInOrder(c: { readonly date_from: string; readonly date_to: string }): boolean {
  return c.date_to >= c.date_from;
}

function withinMaxDays(c: { readonly date_from: string; readonly date_to: string }): boolean {
  return closureDays(c.date_from, c.date_to) <= MAX_CLOSURE_DAYS;
}

const DATES_IN_ORDER = { message: 'date_to must not be before date_from', path: ['date_to'] };
const WITHIN_MAX_DAYS = { message: 'closure too long', path: ['date_to'] };

export const AddClosureInputSchema = z
  .discriminatedUnion('kind', [
    z.object({ ...SessionShape, ...FullDayClosureShape }).strict(),
    z.object({ ...SessionShape, ...SpecialHoursClosureShape }).strict(),
  ])
  .refine(datesInOrder, DATES_IN_ORDER)
  .refine(withinMaxDays, WITHIN_MAX_DAYS);
export type AddClosureInput = z.infer<typeof AddClosureInputSchema>;

export const RemoveClosureInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    closure_id: z.uuid(),
    ...ConfirmedOrdersShape,
  })
  .strict();
export type RemoveClosureInput = z.infer<typeof RemoveClosureInputSchema>;

// --- Route-Bodies: ohne Rolle, Akteur und IDs aus dem Pfad; ein mitgeschicktes Fremdfeld ist 400. -------------

export const SetOpeningDayBodySchema = z.object(OpeningDayShape).strict();
export type SetOpeningDayBody = z.input<typeof SetOpeningDayBodySchema>;

export const AddClosureBodySchema = z
  .discriminatedUnion('kind', [
    z.object(FullDayClosureShape).strict(),
    z.object(SpecialHoursClosureShape).strict(),
  ])
  .refine(datesInOrder, DATES_IN_ORDER)
  .refine(withinMaxDays, WITHIN_MAX_DAYS);
export type AddClosureBody = z.input<typeof AddClosureBodySchema>;

export const RemoveClosureBodySchema = z.object(ConfirmedOrdersShape).strict();
export type RemoveClosureBody = z.input<typeof RemoveClosureBodySchema>;

// --- Antworten -------------------------------------------------------------------------------------------------

// `changed: false`: Der Zielzustand bestand schon, etwa nach einer verlorenen Antwort.
export const OpeningCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type OpeningCommandResponse = z.infer<typeof OpeningCommandResponseSchema>;

export const AddClosureResponseSchema = z
  .object({ ok: z.literal(true), closureId: z.uuid() })
  .strict();
export type AddClosureResponse = z.infer<typeof AddClosureResponseSchema>;

// Eine Vorbestellung, die nach der Aenderung ausserhalb der Oeffnungszeit laege. Der Inhaber ruft die Kunden selbst
// an; die Liste nennt deshalb Nummer, Zeit, Art, Betrag und den Namen wie in der Bestellliste. Die Rufnummer steht
// nur im Detail der Bestellung (ADR 0038).
export const AffectedPreorderSchema = z
  .object({
    id: StoredIdSchema,
    order_number: z.string().min(1),
    requested_time: z.iso.datetime(),
    order_type: OrderTypeSchema,
    total_cents: NonNegativeCentsSchema,
    contact_name: z.string().nullable(),
  })
  .strict();
export type AffectedPreorder = z.infer<typeof AffectedPreorderSchema>;

export const PreordersAffectedResponseSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('preorders_affected'),
    orders: z.array(AffectedPreorderSchema).min(1).readonly(),
  })
  .strict();
export type PreordersAffectedResponse = z.infer<typeof PreordersAffectedResponseSchema>;

// Warum ein Fenster nicht gespeichert wird: Von gleich Bis, die Tagesgrenze liegt darin (FA-18-T12), oder es
// ueberschneidet sich mit einem anderen Fenster derselben Woche (auch ueber Mitternacht in den Folgetag).
export const OpeningWindowProblemSchema = z.enum(['same_times', 'cutoff_inside', 'overlap']);
export type OpeningWindowProblem = z.infer<typeof OpeningWindowProblemSchema>;

export const OpeningWindowIssueSchema = z
  .object({ index: z.number().int().nonnegative(), problem: OpeningWindowProblemSchema })
  .strict();
export type OpeningWindowIssue = z.infer<typeof OpeningWindowIssueSchema>;

export const InvalidWindowsResponseSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('invalid_windows'),
    windows: z.array(OpeningWindowIssueSchema).min(1).readonly(),
  })
  .strict();
export type InvalidWindowsResponse = z.infer<typeof InvalidWindowsResponseSchema>;

// Eine neue Ausnahme ueberschneidet sich mit einer eingetragenen; die Antwort nennt nur deren ID.
export const ClosureOverlapResponseSchema = z
  .object({ ok: z.literal(false), error: z.literal('closure_overlap'), closure_id: z.uuid() })
  .strict();
export type ClosureOverlapResponse = z.infer<typeof ClosureOverlapResponseSchema>;

// --- Leseweg der Pflege-Seite ----------------------------------------------------------------------------------

export const OwnerOpeningWindowSchema = z
  .object({ id: StoredIdSchema, open: TimeOfDaySchema, close: TimeOfDaySchema })
  .strict();
export type OwnerOpeningWindow = z.infer<typeof OwnerOpeningWindowSchema>;

export const OwnerOpeningDaySchema = z
  .object({ weekday: WeekdaySchema, windows: z.array(OwnerOpeningWindowSchema).readonly() })
  .strict();
export type OwnerOpeningDay = z.infer<typeof OwnerOpeningDaySchema>;

const OwnerClosureBase = {
  id: StoredIdSchema,
  date_from: z.iso.date(),
  date_to: z.iso.date(),
  // Wer eingetragen hat; `null` fuer Altbestand vor dem Pflegebefehl.
  created_by_name: z.string().nullable(),
} as const;

export const OwnerClosureSchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...OwnerClosureBase,
      kind: ClosureKindSchema.extract(['ruhetag', 'urlaub', 'feiertag']),
      special_open: z.null(),
      special_close: z.null(),
    })
    .strict(),
  z
    .object({
      ...OwnerClosureBase,
      kind: z.literal('sonderzeit'),
      special_open: TimeOfDaySchema,
      special_close: TimeOfDaySchema,
    })
    .strict(),
]);
export type OwnerClosure = z.infer<typeof OwnerClosureSchema>;

export const OpeningHoursResponseSchema = z
  .object({
    // Die Tagesgrenze des Restaurants: Kein Fenster darf sie enthalten, der Zeitbalken beginnt bei ihr.
    business_day_cutoff: TimeOfDaySchema,
    // Genau sieben Tage, 0 = Sonntag; Fenster je Tag nach Beginn.
    week: z.array(OwnerOpeningDaySchema).length(7).readonly(),
    // Ausnahmen, die heute oder spaeter enden, nach Beginn.
    closures: z.array(OwnerClosureSchema).readonly(),
  })
  .strict();
export type OpeningHoursResponse = z.infer<typeof OpeningHoursResponseSchema>;

// --- Ereignisse (personenfrei: Wochentag, Zeiten, Daten, IDs) ---------------------------------------------------

export const OpeningWindowEventSchema = z
  .object({ open: TimeOfDaySchema, close: TimeOfDaySchema })
  .strict();

export const OpeningHoursChangedPayloadSchema = z
  .object({
    weekday: WeekdaySchema,
    from: z.array(OpeningWindowEventSchema),
    to: z.array(OpeningWindowEventSchema),
    // Die Vorbestellungen, die die Aenderung traf und die der Mensch bestaetigt hat; keine wurde storniert.
    confirmed_order_ids: z.array(z.uuid()),
  })
  .strict();
export type OpeningHoursChangedPayload = z.infer<typeof OpeningHoursChangedPayloadSchema>;

export const ClosureEventPayloadSchema = z
  .object({
    closure_id: z.uuid(),
    kind: ClosureKindSchema,
    date_from: z.iso.date(),
    date_to: z.iso.date(),
    special_open: TimeOfDaySchema.nullable(),
    special_close: TimeOfDaySchema.nullable(),
    confirmed_order_ids: z.array(z.uuid()),
  })
  .strict();
export type ClosureEventPayload = z.infer<typeof ClosureEventPayloadSchema>;
