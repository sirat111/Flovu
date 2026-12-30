import { z } from 'zod';
import { BusinessDateSchema } from './business-date.js';
import { OpeningWindowTextSchema, RestDayReasonSchema } from './http/order-preview.js';
import { RequestedTimeSchema } from './order-time.js';
import { PREORDER_TOO_FAR } from './quote-handovers.js';
import { singleLineText } from './street.js';

// Die Wunschzeit im Gespraech (FA-01 3b): Die KI nennt den Tag als Kennwort und die Uhrzeit, wie der Gast sie sagt. Das
// Datum rechnet nur der Server, in der Zeitzone des Restaurants; ein Datum als Argument gibt es nicht. Ein Wochentag ist
// der naechste dieses Namens. `later`: weiter weg, als sich so sagen laesst. `none`: keine Wunschzeit.
export const RequestedDaySchema = z.enum([
  'none',
  'today',
  'tomorrow',
  'day_after_tomorrow',
  'montag',
  'dienstag',
  'mittwoch',
  'donnerstag',
  'freitag',
  'samstag',
  'sonntag',
  'later',
]);
export type RequestedDay = z.infer<typeof RequestedDaySchema>;

// „19:00“, „19 Uhr“: Was sich nicht lesen laesst, ist eine Rueckfrage an den Gast, kein Fehler der KI.
const MAX_SPOKEN_TIME_LENGTH = 20;
export const REQUESTED_TIME_ARGS = {
  requested_day: RequestedDaySchema.optional(),
  requested_time: singleLineText(MAX_SPOKEN_TIME_LENGTH).optional(),
} as const;

const askTime = z.literal('ask_time');
const HoursSchema = z.array(OpeningWindowTextSchema).min(1).readonly();

// Was der Gast zur Wunschzeit noch sagen oder aendern muss. `closed_at_time` nennt die Fenster des Tages.
const REQUESTED_TIME_QUESTIONS = [
  z.object({ outcome: z.literal('day_missing'), next_step: askTime }).strict(),
  z.object({ outcome: z.literal('time_missing'), next_step: askTime }).strict(),
  z.object({ outcome: z.literal('time_past'), next_step: askTime }).strict(),
  z
    .object({
      outcome: z.literal('rest_day'),
      next_step: askTime,
      date: BusinessDateSchema,
      reason: RestDayReasonSchema,
    })
    .strict(),
  z
    .object({
      outcome: z.literal('closed_at_time'),
      next_step: askTime,
      date: BusinessDateSchema,
      hours: HoursSchema,
    })
    .strict(),
] as const;

export const RequestedTimeCheckSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('ok'),
      next_step: z.literal('proceed'),
      requested_time: RequestedTimeSchema,
    })
    .strict(),
  ...REQUESTED_TIME_QUESTIONS,
  PREORDER_TOO_FAR,
]);
export type RequestedTimeCheck = z.infer<typeof RequestedTimeCheckSchema>;

// Rueckfragen von `quote_order`, bevor ein Angebot entsteht: was die KI nicht genannt hat, und die Wunschzeit.
export const QUOTE_QUESTIONS = [
  z.object({ outcome: z.literal('name_missing'), next_step: z.literal('ask_name') }).strict(),
  z.object({ outcome: z.literal('street_missing'), next_step: z.literal('ask_street') }).strict(),
  // Eine Lieferung ohne uebermittelte und ohne brauchbare genannte Rufnummer. Die KI fragt hoechstens zweimal; danach
  // geht die Bestellung ohne Nummer durch.
  z.object({ outcome: z.literal('phone_missing'), next_step: z.literal('ask_phone') }).strict(),
  ...REQUESTED_TIME_QUESTIONS,
  // Frueher, als das Restaurant gewoehnlich fertig ist oder liefert.
  z.object({ outcome: z.literal('time_too_soon'), next_step: askTime }).strict(),
] as const;
