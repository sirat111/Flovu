import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { ReprintNoticeSchema } from './reprint-decision.js';
import { UserRoleSchema } from './user-role.js';

// Nachtrag fehlender Strasse und Hausnummer (ADR 0022, Nachtrag 2026-11-04). PLZ und Ort kommen nicht
// vor: Der Befehl kann sie nicht aendern, und das haengt an der Form, nicht an einer Pruefung. Fehlt
// `floor`, bleibt eine vorhandene Etage stehen. Rolle und Akteur setzt der Server, nie der Client-Body.
export const CompleteDeliveryAddressInputSchema = DeliveryAddressSchema.pick({
  street: true,
  house_number: true,
  floor: true,
})
  .extend({
    order_id: OrderIdSchema,
    // Wird heute nicht gelesen; Annahme und Inhaber duerfen beide nachtragen. Das Rollenrecht wird bewusst
    // erst mit dem Fahrer-Bau festgelegt (Entscheidung 2026-11-08).
    role: UserRoleSchema,
    actor: ActorSchema,
    // Pflicht, weil daran die Wiederholung haengt: Eine zweite Anfrage kann andere Werte tragen.
    idempotency_key: IdempotencyKeySchema,
  })
  .strict();
export type CompleteDeliveryAddressInput = z.infer<typeof CompleteDeliveryAddressInputSchema>;

// `changed:false`: Wiederholung mit demselben Schluessel, kein Ereignis. Die Adresse geht nie zurueck.
const CompleteDeliveryAddressOkSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
// `not_pending`: nichts nachzutragen (Abholung, Mitnehmen, vollstaendige Adresse, kaputter Beleg).
// `replay_mismatch`: Der Schluessel wurde schon benutzt, aber die Werte stimmen nicht mit der gespeicherten
// Adresse ueberein. Ein Erfolg waere hier falsch, denn die neue Eingabe waere nicht gespeichert.
// `idempotency_key_reused`: Der Schluessel gehoert schon zu einer anderen Bestellung oder einem anderen Befehl.
export const CompleteDeliveryAddressErrorSchema = z.enum([
  'not_found',
  'not_open',
  'not_pending',
  'replay_mismatch',
  'idempotency_key_reused',
  'invalid_input',
]);
export type CompleteDeliveryAddressError = z.infer<typeof CompleteDeliveryAddressErrorSchema>;
const CompleteDeliveryAddressErrSchema = z
  .object({ ok: z.literal(false), error: CompleteDeliveryAddressErrorSchema })
  .strict();
export const CompleteDeliveryAddressResultSchema = z.union([
  CompleteDeliveryAddressOkSchema,
  CompleteDeliveryAddressErrSchema,
]);
export type CompleteDeliveryAddressResult = z.infer<typeof CompleteDeliveryAddressResultSchema>;

// Antwort der Nachtrags-Route: bei Erfolg, wenn fällig, der Pflicht-Hinweis (ADR 0022 Punkt 9). Er sperrt den Nachtrag
// nicht, er steht nur neben dem Erfolg. Ohne das Feld (älterer Server) bleibt die Antwort gültig.
export const CompleteDeliveryAddressResponseSchema = z.union([
  CompleteDeliveryAddressOkSchema.extend({ reprint_notice: ReprintNoticeSchema.optional() })
    .strict()
    .readonly(),
  CompleteDeliveryAddressErrSchema,
]);
export type CompleteDeliveryAddressResponse = z.infer<typeof CompleteDeliveryAddressResponseSchema>;
