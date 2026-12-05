import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { NonNegativeCentsSchema } from './money.js';

// Aendert sich der Betrag einer Lieferung mit bereits gedrucktem Bon, waehlt die Annahme „Drucken"
// oder „Fahrer anders informiert"; die Wahl wird protokolliert (ADR 0022). Eigener Befehl, nicht Teil
// der Aenderung.
export const ReprintDecisionSchema = z.enum(['printed', 'driver_informed']);
export type ReprintDecision = z.infer<typeof ReprintDecisionSchema>;

// Warum der Hinweis kam: nur ein Code, nie die Adresse (Klasse a gehört nicht ins Ereignis). `order_type`: Aus einer
// gedruckten Abholung ist eine Lieferung geworden; der Fahrer hat noch gar keinen Bon.
export const ReprintReasonSchema = z.enum([
  'amount',
  'address',
  'amount_and_address',
  'order_type',
  'order_type_and_amount',
]);
export type ReprintReason = z.infer<typeof ReprintReasonSchema>;

// Welche Exemplare „Drucken“ anfordert, entscheidet der Server, nie der Client. `reprintCopiesOf` ist der Teil, den der
// Grund allein sagt: Mit geändertem Betrag immer beide. Ohne ihn nur dann allein der Fahrer, wenn die Küche nach der
// Fassung auf ihrem Papier dasselbe kocht — das prüft der Server zusätzlich (Druck-Modul, `readReprintCopies`).
export const ReprintCopiesSchema = z.enum(['both', 'driver_only']);
export type ReprintCopies = z.infer<typeof ReprintCopiesSchema>;
export function reprintCopiesOf(reason: ReprintReason): ReprintCopies {
  return reason === 'address' || reason === 'order_type' ? 'driver_only' : 'both';
}

// Pflicht-Hinweis, den der Server nach einer Änderung oder einem Adress-Nachtrag einer gedruckten Lieferung meldet.
// Beide Summen rechnet der Server: `from_total_cents` ist der zahlbare Betrag der zuletzt gedruckten Fassung.
// `notice_seq` ist die Folgenummer des Ereignisses der letzten Änderung, für die der Hinweis steht; die Wahl nennt sie
// zurück, damit sie nur dem gesehenen Hinweis gilt. `copies`: welche Exemplare „Drucken“ heute anfordern würde; die
// Annahme nennt sie in der Frage.
export const NoticeSeqSchema = z.number().int().positive();
export const ReprintNoticeSchema = z
  .object({
    reason: ReprintReasonSchema,
    from_total_cents: NonNegativeCentsSchema,
    to_total_cents: NonNegativeCentsSchema,
    notice_seq: NoticeSeqSchema,
    copies: ReprintCopiesSchema,
  })
  .strict()
  .readonly();
export type ReprintNotice = z.infer<typeof ReprintNoticeSchema>;

export const ReprintDecisionInputSchema = z
  .object({
    order_id: OrderIdSchema,
    actor: ActorSchema,
    decision: ReprintDecisionSchema,
    // Betrag des bereits gedruckten Bons. Kommt von aussen, weil nur die Druck-Stufe weiss, was auf dem
    // Papier steht; bis es sie gibt, reicht der Aufrufer ihn herein. Die neue Summe steht bewusst nicht
    // in der Eingabe, der Server liest sie aus dem Bestellkopf.
    from_total_cents: NonNegativeCentsSchema,
    // Fehlt bei Aufrufern, die den Grund nicht kennen; das Ereignis trägt ihn dann nicht.
    reason: ReprintReasonSchema.optional(),
    // Pflicht: eine doppelt zugestellte Wahl darf nur ein Ereignis ergeben.
    idempotency_key: IdempotencyKeySchema,
  })
  .strict();
export type ReprintDecisionInput = z.infer<typeof ReprintDecisionInputSchema>;

// Payload von `order.reprint_decision`. `reason` fehlt in älteren Ereignissen.
export const OrderReprintDecisionPayloadSchema = z
  .object({
    decision: ReprintDecisionSchema,
    from_total_cents: NonNegativeCentsSchema,
    to_total_cents: NonNegativeCentsSchema,
    reason: ReprintReasonSchema.optional(),
  })
  .strict();
export type OrderReprintDecisionPayload = z.infer<typeof OrderReprintDecisionPayloadSchema>;

// `replay_mismatch`: Der Schluessel wurde schon benutzt, aber mit einer anderen Wahl oder einem anderen
// gedruckten Betrag; ein Erfolg verloere die neue Wahl still. `idempotency_key_reused`: Der Schluessel gehoert
// schon zu einer anderen Bestellung oder einem anderen Befehl.
export const ReprintDecisionErrorSchema = z.enum([
  'not_found',
  'replay_mismatch',
  'idempotency_key_reused',
  'invalid_input',
]);
export type ReprintDecisionError = z.infer<typeof ReprintDecisionErrorSchema>;

const ReprintDecisionOkSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict()
  .readonly();
const ReprintDecisionErrSchema = z
  .object({ ok: z.literal(false), error: ReprintDecisionErrorSchema })
  .strict()
  .readonly();
export const ReprintDecisionResultSchema = z.union([
  ReprintDecisionOkSchema,
  ReprintDecisionErrSchema,
]);
export type ReprintDecisionResult = z.infer<typeof ReprintDecisionResultSchema>;
