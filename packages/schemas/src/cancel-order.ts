import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { IdempotencyKeyReusedSchema, IdempotencyKeySchema } from './idempotency-key.js';
import { CancelReasonSchema, EndReasonNoteSchema } from './order-end-reason.js';
import { OrderStatusSchema } from './order-status.js';
import { UserRoleSchema } from './user-role.js';

// Storno (FA-11). Der Zahlungsstand ist bewusst kein Eingabefeld: der Kern leitet ihn serverseitig ab,
// ein vom Client gemeldetes `payment_recorded` lehnt das strikte Schema ab (ADR 0023). Rolle und Akteur
// setzt der Server.

export const CancelOrderInputSchema = z
  .object({
    order_id: OrderIdSchema,
    role: UserRoleSchema,
    actor: ActorSchema,
    reason: CancelReasonSchema,
    note: EndReasonNoteSchema.optional(),
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CancelOrderInput = z.infer<typeof CancelOrderInputSchema>;

// Wie bei `advanceOrder`, zusaetzlich `day_closed`: Storno aus einem Endzustand ist nur bis zum
// Tagesabschluss des Faelligkeitstags moeglich.
const CancelOrderOkSchema = z
  .object({ ok: z.literal(true), status: OrderStatusSchema, changed: z.boolean() })
  .strict();
// Je Fehler ein eigenes striktes Glied, damit `from`/`to` nur im `invalid_transition`-Glied und dort
// als Pflicht vorkommen.
export const CancelOrderErrorSchema = z.enum([
  'not_found',
  'invalid_transition',
  'invalid_reason',
  'forbidden',
  'day_closed',
  'idempotency_key_reused',
  'invalid_input',
]);
export type CancelOrderError = z.infer<typeof CancelOrderErrorSchema>;
const CancelOrderErrSchema = z.discriminatedUnion('error', [
  z
    .object({
      ok: z.literal(false),
      error: z.literal('invalid_transition'),
      from: OrderStatusSchema,
      to: OrderStatusSchema,
    })
    .strict(),
  z.object({ ok: z.literal(false), error: z.literal('not_found') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_reason') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('forbidden') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('day_closed') }).strict(),
  IdempotencyKeyReusedSchema,
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const CancelOrderResultSchema = z.union([CancelOrderOkSchema, CancelOrderErrSchema]);
export type CancelOrderResult = z.infer<typeof CancelOrderResultSchema>;

// Was beim Storno mit dem Bon ist (ADR 0009: kein Storno-Bon), damit die Annahme den richtigen Satz sagt:
//  - none: Es gab keinen Bon (kein Drucker, weder quittiert noch von selbst angefordert, oder er scheiterte).
//  - withdrawn: Er wartete noch und wird nicht gedruckt.
//  - already_out: Ein Exemplar ist schon abgeholt oder gedruckt; die Küche muss Bescheid wissen.
export const CancelPrintOutcomeSchema = z.enum(['none', 'withdrawn', 'already_out']);
export type CancelPrintOutcome = z.infer<typeof CancelPrintOutcomeSchema>;

// Antwort der Storno-Route: der Ausgang des Kern-Befehls, bei Erfolg mit dem Ausgang des Bons. Ohne das Feld (älterer
// Server) bleibt die Antwort gültig.
export const CancelOrderResponseSchema = z.union([
  CancelOrderOkSchema.extend({ print_outcome: CancelPrintOutcomeSchema.optional() }).strict(),
  CancelOrderErrSchema,
]);
export type CancelOrderResponse = z.infer<typeof CancelOrderResponseSchema>;
