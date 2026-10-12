import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_SETTLEMENT_COMMENT_LENGTH } from './settle-shift.js';
import { UserRoleSchema } from './user-role.js';

// Eingabe/Ergebnis des Kern-Befehls `confirmSettlement` (AP-024, Plan B4; FA-16 Schritt a/5/5a/5c,
// ADR 0023 Punkt 3/7). Die Inhaber-Bestaetigung eines Mitarbeiter-Abschlusses ist ein GETRENNTER
// append-only Fakt: eine Zeile in `cash_settlement_confirmations` UND ein Ereignis
// `counter.settlement_confirmed` (Payload: settlement_id, shift_id, self_confirmed,
// closed_with_discrepancy, Betrage — NIE `comment`/`discrepancy_reason`/Namen). Nur der Inhaber darf
// bestaetigen (sonst `forbidden`); kassierte der Inhaber selbst, ist es eine Selbstbestaetigung
// (`self_confirmed`). Bei Abweichung ist eine Begruendung Pflicht (`discrepancy_reason_required`).
// Wiederholung (unique je settlement): gleiche Werte → `changed:false`; inhaltlich andere → typisierter
// Fehler `already_confirmed` mit dem gespeicherten Stand (Review 3).

export const ConfirmSettlementInputSchema = z
  .object({
    settlement_id: z.uuid(),
    // Nur der Inhaber darf bestaetigen (prueft der Kern → `forbidden` bei `annahme`).
    role: UserRoleSchema,
    actor: ActorSchema,
    // Bestaetigende Person (reine ID); Selbstbestaetigung, wenn sie die kassierende Person der Schicht ist.
    confirmed_by: z.uuid(),
    // Begruendung bei Abweichung — Belegfreitext OHNE Personenbezug; NIE im Ereignis, nur in der
    // Bestaetigungszeile. Pflicht bei Abweichung (prueft der Kern → `discrepancy_reason_required`).
    discrepancy_reason: z.string().min(1).max(MAX_SETTLEMENT_COMMENT_LENGTH).optional(),
  })
  .strict();
export type ConfirmSettlementInput = z.infer<typeof ConfirmSettlementInputSchema>;

// Erwartbare Fehler: nicht der Inhaber → `forbidden` (FA-16-T11); Abschluss unbekannt/fremd (RLS) →
// `not_found`; Abweichung ohne Begruendung → `discrepancy_reason_required` (FA-16-T10); bereits
// bestaetigt mit ANDEREN Werten → `already_confirmed` (Review 3, mit gespeichertem Stand); schemawidrig →
// `invalid_input`.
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
// `already_confirmed` traegt den GESPEICHERTEN Stand (Review 3).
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
