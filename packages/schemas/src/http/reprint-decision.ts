import { z } from 'zod';
import {
  ReprintCopiesSchema,
  ReprintDecisionErrorSchema,
  ReprintNoticeSchema,
} from '../reprint-decision.js';
import { RequestChangedBonRefusalSchema } from './request-changed-bon.js';

// Antwort von `POST /orders/:id/reprint-decision` (FA-11 3d, ADR 0022 Punkt 9). Erfolg heißt: die Wahl ist
// protokolliert, bei „Drucken“ zusätzlich der geänderte Bon angefordert. Eine Wiederholung mit demselben Schlüssel
// bekommt dieselbe Antwort. `copies`: bei „Drucken“ die Exemplare, die der Server angefordert hat.
const ReprintDecisionRecordedSchema = z
  .object({ ok: z.literal(true), copies: ReprintCopiesSchema.optional() })
  .strict();
export type ReprintDecisionRecorded = z.infer<typeof ReprintDecisionRecordedSchema>;

// Ablehnungen mit 409 und dieser Form; geschrieben ist dann nichts:
//  - nothing_to_decide: kein Hinweis offen — nichts auf Papier, nichts geändert, keine Lieferung, oder schon gewählt.
//  - order_cancelled: die Bestellung ist inzwischen storniert, bei beiden Wahlen.
//  - order_ended: die Bestellung ist inzwischen geliefert oder übergeben, bei beiden Wahlen.
//  - replay_mismatch, idempotency_key_reused: wie beim Kern-Befehl.
//  - bei „Drucken“ die Ablehnungen des geänderten Bons (no_printer, changed_bon_copy_busy, order_cancelled, …).
// `not_found` (404) und `invalid_input` (400) behalten die allgemeinen Formen ohne Details.
export const ReprintDecisionRefusalSchema = z.enum([
  'nothing_to_decide',
  ...ReprintDecisionErrorSchema.exclude(['not_found', 'invalid_input']).options,
  ...RequestChangedBonRefusalSchema.exclude(['replay_mismatch', 'idempotency_key_reused']).options,
]);
export type ReprintDecisionRefusal = z.infer<typeof ReprintDecisionRefusalSchema>;

const ReprintDecisionRefusedSchema = z
  .object({ ok: z.literal(false), error: ReprintDecisionRefusalSchema })
  .strict();

// Ebenfalls 409, geschrieben ist nichts: Der Hinweis ist nicht mehr der gesehene — eine Änderung kam dazwischen. Die
// Antwort trägt den heutigen Hinweis, damit die Annahme ihn zeigt und neu wählt.
const ReprintDecisionNoticeChangedSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('notice_changed'),
    reprint_notice: ReprintNoticeSchema,
  })
  .strict();
export type ReprintDecisionNoticeChanged = z.infer<typeof ReprintDecisionNoticeChangedSchema>;

export const ReprintDecisionResponseSchema = z.union([
  ReprintDecisionRecordedSchema,
  ReprintDecisionNoticeChangedSchema,
  ReprintDecisionRefusedSchema,
]);
export type ReprintDecisionResponse = z.infer<typeof ReprintDecisionResponseSchema>;
