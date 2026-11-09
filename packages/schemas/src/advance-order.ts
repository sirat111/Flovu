import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { IdempotencyKeyReusedSchema, IdempotencyKeySchema } from './idempotency-key.js';
import { MAX_END_REASON_NOTE_LENGTH } from './order-end-reason.js';
import { OrderStatusSchema } from './order-status.js';
import { UserRoleSchema } from './user-role.js';
import { NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS } from './street.js';

// Rolle und Akteur setzt der Server, nie der Client-Body.

const AdvanceOrderBaseShape = {
  order_id: OrderIdSchema,
  role: UserRoleSchema,
  actor: ActorSchema,
  idempotency_key: IdempotencyKeySchema.optional(),
} as const;

// Paketintern exportiert (nicht ueber index.ts), damit `http/` die engere Route-Form daraus ableitet
// statt sie neu zu definieren.
export const AdvanceToDeliveredSchema = z
  .object({ ...AdvanceOrderBaseShape, to: z.literal('delivered') })
  .strict();
export const AdvanceToHandedOverSchema = z
  .object({ ...AdvanceOrderBaseShape, to: z.literal('handed_over') })
  .strict();
// `reason` ist bewusst nur ein optionaler String: Pflicht und Gueltigkeit entscheidet an einer Stelle
// `checkEndReason` im Kern, damit ein fehlender Grund `reason_required` statt `invalid_input` ergibt.
// Die Verweisform `tenant_end_reason:<id>` wird nicht angenommen, weil sie ohne Tabelle nicht pruefbar
// ist.
export const AdvanceToEndedUnpaidSchema = z
  .object({
    ...AdvanceOrderBaseShape,
    to: z.literal('ended_unpaid'),
    reason: z.string().optional(),
    note: z
      .string()
      .trim()
      .min(1)
      .max(MAX_END_REASON_NOTE_LENGTH)
      .regex(NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS)
      .optional(),
  })
  .strict();

export const AdvanceOrderInputSchema = z.discriminatedUnion('to', [
  AdvanceToDeliveredSchema,
  AdvanceToHandedOverSchema,
  AdvanceToEndedUnpaidSchema,
]);
export type AdvanceOrderInput = z.infer<typeof AdvanceOrderInputSchema>;

// `changed:false`: bereits im Ziel, kein Ereignis.
const AdvanceOrderOkSchema = z
  .object({ ok: z.literal(true), status: OrderStatusSchema, changed: z.boolean() })
  .strict();
// Kein `forbidden`: jeder Endzustand aus `received` steht Annahme und Inhaber offen. Je Fehler ein
// eigenes striktes Glied, damit `from`/`to` nur im `invalid_transition`-Glied und dort als Pflicht
// vorkommen.
export const AdvanceOrderErrorSchema = z.enum([
  'not_found',
  'invalid_transition',
  'reason_required',
  'invalid_reason',
  'idempotency_key_reused',
  'invalid_input',
]);
export type AdvanceOrderError = z.infer<typeof AdvanceOrderErrorSchema>;
const AdvanceOrderErrSchema = z.discriminatedUnion('error', [
  z
    .object({
      ok: z.literal(false),
      error: z.literal('invalid_transition'),
      from: OrderStatusSchema,
      to: OrderStatusSchema,
    })
    .strict(),
  z.object({ ok: z.literal(false), error: z.literal('not_found') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('reason_required') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_reason') }).strict(),
  IdempotencyKeyReusedSchema,
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const AdvanceOrderResultSchema = z.union([AdvanceOrderOkSchema, AdvanceOrderErrSchema]);
export type AdvanceOrderResult = z.infer<typeof AdvanceOrderResultSchema>;
