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

export const ReprintDecisionInputSchema = z
  .object({
    order_id: OrderIdSchema,
    actor: ActorSchema,
    decision: ReprintDecisionSchema,
    // Betrag des bereits gedruckten Bons. Kommt von aussen, weil nur die Druck-Stufe weiss, was auf dem
    // Papier steht; bis es sie gibt, reicht der Aufrufer ihn herein. Die neue Summe steht bewusst nicht
    // in der Eingabe, der Server liest sie aus dem Bestellkopf.
    from_total_cents: NonNegativeCentsSchema,
    // Pflicht: eine doppelt zugestellte Wahl darf nur ein Ereignis ergeben.
    idempotency_key: IdempotencyKeySchema,
  })
  .strict();
export type ReprintDecisionInput = z.infer<typeof ReprintDecisionInputSchema>;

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
