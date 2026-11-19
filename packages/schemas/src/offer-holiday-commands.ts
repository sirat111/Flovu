import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { StoredIdSchema } from './http/read-shared.js';
import { CONTROL_OR_FORMAT } from './text-rules.js';
import { UserRoleSchema } from './user-role.js';

// Feiertage fuer Angebote (ADR 0065, Variante B): Der Inhaber traegt ein Datum ein, an dem Angebote mit
// Feiertags-Geltung zusaetzlich gelten, und entfernt es wieder. Rolle und Akteur setzt die aufrufende Schicht aus der
// Sitzung, nie aus dem Body (siehe offer-commands.ts). Das Datum ist ein Geschaeftstag des Restaurants.

// Wie `offer_holidays_label_ck` (Migration 0044): hoechstens 60 Zeichen, nie nur Leerzeichen.
export const MAX_OFFER_HOLIDAY_LABEL_LENGTH = 60;

// So weit voraus nimmt der Server einen Feiertag an, gerechnet ab dem laufenden Geschaeftstag. Ein Datum weiter weg ist
// fast immer ein Tippfehler im Jahr.
export const MAX_OFFER_HOLIDAY_YEARS_AHEAD = 2;

// Der letzte Tag, den der Server ab einem Geschaeftstag als Feiertag annimmt und liest: derselbe Kalendertag
// `MAX_OFFER_HOLIDAY_YEARS_AHEAD` Jahre spaeter, als ISO-Text. Datumstexte gleicher Form vergleichen sich wie die Daten;
// vom 29. Februar aus gilt der Text auch, wenn das Zieljahr keinen hat.
export function latestOfferHolidayDate(businessDate: string): string {
  const year = Number(businessDate.slice(0, 4)) + MAX_OFFER_HOLIDAY_YEARS_AHEAD;
  return `${String(year).padStart(4, '0')}${businessDate.slice(4)}`;
}

// Zugeschnitten wie der Name eines Angebots; leer heisst ohne Bezeichnung (`null`), damit die Datenbank nie eine leere
// Bezeichnung sieht.
export const OfferHolidayLabelInputSchema = z
  .string()
  .max(MAX_OFFER_HOLIDAY_LABEL_LENGTH * 4)
  .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
  .transform((raw) => raw.normalize('NFC').trim().replace(/\s+/g, ' '))
  .pipe(z.string().max(MAX_OFFER_HOLIDAY_LABEL_LENGTH))
  .transform((label) => (label === '' ? null : label));

const AddFields = {
  holiday_date: BusinessDateSchema,
  label: OfferHolidayLabelInputSchema.nullable().optional(),
} as const;

export const AddOfferHolidayInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    ...AddFields,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type AddOfferHolidayInput = z.input<typeof AddOfferHolidayInputSchema>;

// Route-Body: Eintragen verlangt den Schluessel, eine verlorene Antwort darf beim Wiederholen nicht „gibt es schon“
// ergeben.
export const AddOfferHolidayBodySchema = z
  .object({ ...AddFields, idempotency_key: IdempotencyKeySchema })
  .strict();
export type AddOfferHolidayBody = z.infer<typeof AddOfferHolidayBodySchema>;

// Entfernen heisst archivieren; der Koerper ist leer (`EmptyCommandBodySchema`).
export const RemoveOfferHolidayInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, holiday_id: z.uuid() })
  .strict();
export type RemoveOfferHolidayInput = z.infer<typeof RemoveOfferHolidayInputSchema>;

export const AddOfferHolidayResponseSchema = z
  .object({ ok: z.literal(true), holidayId: StoredIdSchema })
  .strict();
export type AddOfferHolidayResponse = z.infer<typeof AddOfferHolidayResponseSchema>;

// Fachliche Ablehnungen (409), nur Codes. `holiday_exists`: Am Datum steht schon ein Eintrag. `date_in_past`: Das
// Datum liegt vor dem laufenden Geschaeftstag, `date_too_far` mehr als `MAX_OFFER_HOLIDAY_YEARS_AHEAD` Jahre danach.
// `request_in_progress` wie bei den Angeboten.
export const OfferHolidayRejectionResponseSchema = z
  .object({
    ok: z.literal(false),
    error: z.enum([
      'holiday_exists',
      'date_in_past',
      'date_too_far',
      'idempotency_key_reused',
      'request_in_progress',
    ]),
  })
  .strict();
export type OfferHolidayRejectionResponse = z.infer<typeof OfferHolidayRejectionResponseSchema>;

// Payload von `offer_holiday.added` und `offer_holiday.removed`: Kennung und Datum, nie die Bezeichnung (ADR 0052, sie
// kommt beim Lesen aus `offer_holidays`). An ihr erkennt das Eintragen eine Wiederholung.
export const OfferHolidayEventPayloadSchema = z
  .object({ holiday_id: z.uuid(), holiday_date: BusinessDateSchema })
  .strict();
export type OfferHolidayEventPayload = z.infer<typeof OfferHolidayEventPayloadSchema>;
