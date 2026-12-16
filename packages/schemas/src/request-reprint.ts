import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { OrderIdSchema } from './order-id.js';
import { PrintCopyLabelSchema } from './print-job.js';

// Nachdruck eines Bons (FA-06 4d): eine ausdrueckliche Aktion des Personals je Exemplar. Der Kern protokolliert nur
// den Wunsch als `order.reprinted`; den Druckauftrag legt das Druck-Modul an, wenn es das Ereignis erhaelt (Regel 2,
// ADR 0056 Punkt 4). Dasselbe Exemplar darf beliebig oft nachgedruckt werden, jeder Tipp traegt einen eigenen
// Schluessel. Akteur setzt der Server aus der Sitzung, nie der Client-Body.
export const RequestReprintInputSchema = z
  .object({
    order_id: OrderIdSchema,
    actor: ActorSchema,
    copy_label: PrintCopyLabelSchema,
    // Pflicht: Ein Doppeltipp muss einmal zaehlen, ein zweiter bewusster Tipp braucht deshalb einen neuen Schluessel.
    idempotency_key: IdempotencyKeySchema,
  })
  .strict();
export type RequestReprintInput = z.infer<typeof RequestReprintInputSchema>;

// Payload von `order.reprinted`: nur das Exemplar. Bestellung, Akteur und Zeit stehen in der Ereigniszeile; Name,
// Rufnummer und Adresse nie (Regel 8). Das Druck-Modul liest die Payload mit diesem Schema.
export const OrderReprintedPayloadSchema = z.object({ copy_label: PrintCopyLabelSchema }).strict();
export type OrderReprintedPayload = z.infer<typeof OrderReprintedPayloadSchema>;

// Erwartbare Ablehnungen, nie geworfen. Nicht selbsterklaerend sind:
//  - not_acknowledged: noch nicht quittiert; nachgedruckt wird erst danach, auch wenn der Bon schon von selbst kam
//    (FA-06 2a).
//  - copy_not_for_order_type: das Exemplar gibt es bei dieser Bestellart nicht (ADR 0008).
//  - replay_mismatch: der Schluessel gehoert schon zu einem Nachdruck dieser Bestellung, aber fuer ein anderes
//    Exemplar; ein Erfolg verloere den neuen Wunsch still.
//  - idempotency_key_reused: der Schluessel gehoert schon zu einer anderen Bestellung oder einem anderen Befehl.
export const RequestReprintErrorSchema = z.enum([
  'not_found',
  'order_cancelled',
  'not_acknowledged',
  'copy_not_for_order_type',
  'replay_mismatch',
  'idempotency_key_reused',
  'invalid_input',
]);
export type RequestReprintError = z.infer<typeof RequestReprintErrorSchema>;

// `changed:false`: Wiederholung mit demselben Schluessel, kein zweites Ereignis.
const RequestReprintOkSchema = z.object({ ok: z.literal(true), changed: z.boolean() }).strict();
const RequestReprintErrSchema = z
  .object({ ok: z.literal(false), error: RequestReprintErrorSchema })
  .strict();
export const RequestReprintResultSchema = z.discriminatedUnion('ok', [
  RequestReprintOkSchema,
  RequestReprintErrSchema,
]);
export type RequestReprintResult = z.infer<typeof RequestReprintResultSchema>;
