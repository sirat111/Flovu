import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_SETTLEMENT_COMMENT_LENGTH } from './settle-shift.js';
import { UserRoleSchema } from './user-role.js';

// Inhaber-Bestaetigung eines Mitarbeiter-Abschlusses, ein eigener append-only Fakt (ADR 0023).
// Eine Wiederholung mit gleichen Werten ist `changed:false`, mit anderen Werten `already_confirmed`.

export const ConfirmSettlementInputSchema = z
  .object({
    settlement_id: z.uuid(),
    // Nur der Inhaber darf bestaetigen; das prueft der Kern, nicht das Schema.
    role: UserRoleSchema,
    actor: ActorSchema,
    // Ist sie die kassierende Person der Schicht, ist es eine Selbstbestaetigung.
    confirmed_by: z.uuid(),
    // Belegfreitext ohne Personenbezug; steht nur in der Bestaetigungszeile, nie im Ereignis. Die
    // Pflicht bei Abweichung prueft der Kern.
    discrepancy_reason: z.string().min(1).max(MAX_SETTLEMENT_COMMENT_LENGTH).optional(),
  })
  .strict();
export type ConfirmSettlementInput = z.infer<typeof ConfirmSettlementInputSchema>;

export const ConfirmSettlementErrorSchema = z.enum([
  'forbidden',
  'not_found',
  'discrepancy_reason_required',
  'already_confirmed',
  'invalid_input',
]);
export type ConfirmSettlementError = z.infer<typeof ConfirmSettlementErrorSchema>;

const ConfirmSettlementOkSchema = z
  .object({
    ok: z.literal(true),
    settlement_id: z.uuid(),
    self_confirmed: z.boolean(),
    closed_with_discrepancy: z.boolean(),
    changed: z.boolean(),
  })
  .strict();
// Traegt den gespeicherten Stand, damit der Aufrufer den Widerspruch sieht.
const ConfirmSettlementAlreadyConfirmedSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('already_confirmed'),
    settlement_id: z.uuid(),
    self_confirmed: z.boolean(),
    closed_with_discrepancy: z.boolean(),
  })
  .strict();
const ConfirmSettlementErrSchema = z.discriminatedUnion('error', [
  ConfirmSettlementAlreadyConfirmedSchema,
  z.object({ ok: z.literal(false), error: z.literal('forbidden') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('not_found') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('discrepancy_reason_required') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const ConfirmSettlementResultSchema = z.union([
  ConfirmSettlementOkSchema,
  ConfirmSettlementErrSchema,
]);
export type ConfirmSettlementResult = z.infer<typeof ConfirmSettlementResultSchema>;
