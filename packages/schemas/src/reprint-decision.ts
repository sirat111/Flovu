import { z } from 'zod';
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
    order_id: z.uuid(),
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

export const ReprintDecisionErrorSchema = z.enum(['not_found', 'invalid_input']);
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
