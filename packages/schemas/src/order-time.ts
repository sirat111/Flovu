import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { BusinessDateSchema } from './business-date.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { TimeOfDaySchema } from './opening-hours.js';
import { UserRoleSchema } from './user-role.js';

// Zeit einer Bestellung (FA-05 Schritt 5 und 1c): eine Dauer aus dem Raster oder eine Wunschzeit. Die Wunschzeit
// kommt als Wanduhr des Restaurants, Datum und Uhrzeit; das Datum ist der Kalendertag. In UTC rechnet nur der
// Server, damit das Tablet keine Zeitzone kennen muss (Regel 5).

// Grenze am Eingang gegen Tippfehler und Fehlgriffe; ob der Wert passt, entscheidet das Raster des Restaurants.
export const MAX_CONFIRMED_MINUTES = 24 * 60;
export const ConfirmedMinutesSchema = z.number().int().positive().max(MAX_CONFIRMED_MINUTES);

export const RequestedTimeSchema = z
  .object({ date: BusinessDateSchema, time: TimeOfDaySchema })
  .strict();
export type RequestedTime = z.infer<typeof RequestedTimeSchema>;

// In der Vorschau darf die Uhrzeit noch fehlen: Der Server nennt dann die Oeffnungszeiten des Tages.
export const RequestedTimeDraftSchema = RequestedTimeSchema.extend({
  time: TimeOfDaySchema.nullable(),
}).strict();
export type RequestedTimeDraft = z.infer<typeof RequestedTimeDraftSchema>;

// Dauer und Wunschzeit schliessen sich aus (FA-05). Steht an den Unions, nicht an den Objekten: Zod 4 erlaubt
// `.omit()` nicht auf verfeinerten Objekten, und der Route-Body leitet daraus ab. Paketintern.
export function refineOneTime(
  input: { readonly confirmed_minutes?: number | undefined; readonly requested_time?: unknown },
  ctx: z.core.$RefinementCtx,
): void {
  if (input.confirmed_minutes !== undefined && input.requested_time !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['requested_time'],
      message: 'a duration and a requested time exclude each other',
    });
  }
}

// Dasselbe an dem, was einem Gast nach dem Anlegen vorgelesen wird: Minuten oder Wunschzeit, nie beides. Paketintern.
export function refineOnePromise(
  terms: { readonly quoted_minutes: number | null; readonly requested_time?: unknown },
  ctx: z.core.$RefinementCtx,
): void {
  if (terms.quoted_minutes !== null && terms.requested_time !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['requested_time'],
      message: 'promised minutes and a requested time exclude each other',
    });
  }
}

// --- Umstellen ---------------------------------------------------------------------------------------

// Zeit einer offenen Bestellung umstellen: ein Merkmal, keine Fassung und kein Betrag, daher ein eigener Befehl
// neben `amendOrder` (Muster ADR 0022, Nachtrag 2026-11-04). Eine sofortige Bestellung bekommt eine Dauer, eine
// Vorbestellung nur eine neue Uhrzeit: Der Geschaeftstag bleibt fest. Rolle und Akteur setzt der Server.
const RescheduleBaseShape = {
  order_id: OrderIdSchema,
  // Wird heute nicht gelesen; Annahme und Inhaber duerfen beide umstellen.
  role: UserRoleSchema,
  actor: ActorSchema,
  // Pflicht, weil daran die Wiederholung haengt: Eine zweite Anfrage kann einen anderen Wert tragen.
  idempotency_key: IdempotencyKeySchema,
} as const;

// Paketintern exportiert (nicht ueber index.ts), damit `http/` die Route-Form daraus ableitet.
export const RescheduleToMinutesSchema = z
  .object({ ...RescheduleBaseShape, confirmed_minutes: ConfirmedMinutesSchema })
  .strict();
export const RescheduleToClockSchema = z
  .object({ ...RescheduleBaseShape, requested_clock: TimeOfDaySchema })
  .strict();
export const RescheduleOrderInputSchema = z.union([
  RescheduleToMinutesSchema,
  RescheduleToClockSchema,
]);
export type RescheduleOrderInput = z.infer<typeof RescheduleOrderInputSchema>;

// `changed:false`: Wiederholung mit demselben Schluessel oder derselbe Wert wie gespeichert, kein Ereignis.
const RescheduleOrderOkSchema = z.object({ ok: z.literal(true), changed: z.boolean() }).strict();
// `not_open`: schon beendet. `not_today`: gehoert nicht zum heutigen Geschaeftstag. `time_past`: die neue Zeit
// laege in der Vergangenheit. `closed`: zur neuen Uhrzeit hat der Betrieb zu. `replay_mismatch`: Der Schluessel
// wurde schon benutzt, aber der Wert stimmt nicht mit dem gespeicherten ueberein. `idempotency_key_reused`: Der
// Schluessel gehoert schon zu einer anderen Bestellung oder einem anderen Befehl.
export const RescheduleOrderErrorSchema = z.enum([
  'not_found',
  'not_open',
  'not_today',
  'time_past',
  'closed',
  'replay_mismatch',
  'idempotency_key_reused',
  'invalid_input',
]);
export type RescheduleOrderError = z.infer<typeof RescheduleOrderErrorSchema>;
const RescheduleOrderErrSchema = z
  .object({ ok: z.literal(false), error: RescheduleOrderErrorSchema })
  .strict();
export const RescheduleOrderResultSchema = z.union([
  RescheduleOrderOkSchema,
  RescheduleOrderErrSchema,
]);
export type RescheduleOrderResult = z.infer<typeof RescheduleOrderResultSchema>;
