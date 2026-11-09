import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { MAX_NOTE_LENGTH } from './create-order.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS } from './street.js';
import { UserRoleSchema } from './user-role.js';

// Notiz einer offenen Bestellung aendern (FA-11 3d): Klasse a (ADR 0016), keine Fassung und kein Betrag,
// daher ein eigener Befehl neben `amendOrder` (Muster ADR 0022, Nachtrag 2026-11-04). Dieselben Grenzen wie
// beim Anlegen und dieselbe Zeichenregel: Zeilenumbrueche bleiben erlaubt, Steuer- und unsichtbare
// Zeichen nicht (ein Nullbyte scheiterte sonst erst in der Datenbank).
// `null` raeumt die Notiz. Rolle und Akteur setzt der Server, nie der Client-Body.
export const ChangeOrderNoteInputSchema = z
  .object({
    order_id: OrderIdSchema,
    // Wird heute nicht gelesen; Annahme und Inhaber duerfen beide aendern.
    role: UserRoleSchema,
    actor: ActorSchema,
    // Pflicht, weil daran die Wiederholung haengt: Eine zweite Anfrage kann einen anderen Text tragen.
    idempotency_key: IdempotencyKeySchema,
    note: z
      .string()
      .trim()
      .min(1)
      .max(MAX_NOTE_LENGTH)
      .regex(NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS)
      .nullable(),
  })
  .strict();
export type ChangeOrderNoteInput = z.infer<typeof ChangeOrderNoteInputSchema>;

// `changed:false`: Wiederholung mit demselben Schluessel oder derselbe Text wie gespeichert, kein Ereignis.
// Der Text geht nie zurueck.
const ChangeOrderNoteOkSchema = z.object({ ok: z.literal(true), changed: z.boolean() }).strict();
// `not_amendable`: nicht mehr offen oder bereits Zahlung erfasst, dieselbe Regel wie beim Aendern.
// `replay_mismatch`: Der Schluessel wurde schon benutzt, aber der Text stimmt nicht mit dem gespeicherten
// ueberein. Ein Erfolg waere hier falsch, denn die neue Eingabe waere nicht gespeichert.
// `idempotency_key_reused`: Der Schluessel gehoert schon zu einer anderen Bestellung oder einem anderen Befehl.
export const ChangeOrderNoteErrorSchema = z.enum([
  'not_found',
  'not_amendable',
  'replay_mismatch',
  'idempotency_key_reused',
  'invalid_input',
]);
export type ChangeOrderNoteError = z.infer<typeof ChangeOrderNoteErrorSchema>;
const ChangeOrderNoteErrSchema = z
  .object({ ok: z.literal(false), error: ChangeOrderNoteErrorSchema })
  .strict();
export const ChangeOrderNoteResultSchema = z.union([
  ChangeOrderNoteOkSchema,
  ChangeOrderNoteErrSchema,
]);
export type ChangeOrderNoteResult = z.infer<typeof ChangeOrderNoteResultSchema>;
