import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IDEMPOTENCY_KEY_PATTERN, MAX_IDEMPOTENCY_KEY_LENGTH } from './create-order.js';
import { NonNegativeCentsSchema } from './money.js';

// Eingabe/Ergebnis des Kern-Befehls `recordReprintDecision` (AP-023, Plan B1/B6; FA-11 Runde 64,
// ADR 0022 Punkt 9). Aendert sich der Betrag einer Lieferung mit bereits gedrucktem Bon, waehlt die
// Annahme „Drucken" oder „Fahrer anders informiert"; die Wahl wird als Ereignis `order.reprint_decision`
// protokolliert (personenfrei: actor-ID, von/nach-Summe, decision — nie Adresse/Notiz). Eigener,
// schlanker Befehl, NICHT Teil des Aenderungsbefehls; der Druckzustand kommt als Parameter herein,
// bis die Druck-Stufe ihn liefert. `.strict()`; Akteur serverseitig.

// Die zwei Wahlen aus dem nicht wegklickbaren Hinweis (FA-11 Runde 64). Literal-Union, kein freier String.
export const ReprintDecisionSchema = z.enum(['printed', 'driver_informed']);
export type ReprintDecision = z.infer<typeof ReprintDecisionSchema>;

export const ReprintDecisionInputSchema = z
  .object({
    order_id: z.uuid(),
    actor: ActorSchema,
    decision: ReprintDecisionSchema,
    // Stand des BEREITS gedruckten Bons (Cent, Ganzzahl, personenfrei). Kommt von aussen, weil nur die
    // Druck-Stufe weiss, welcher Betrag auf dem Papier steht; bis es sie gibt, reicht der Aufrufer ihn
    // herein. Die NEUE Summe (`to_total_cents`) steht NICHT in der Eingabe — der Server liest sie
    // serverseitig aus dem Bestellkopf ([FEST 5]/[FEST 8], Pruefrunde 1 SOLLTE 5).
    from_total_cents: NonNegativeCentsSchema,
    // Pflicht (schreibender Befehl, Pruefrunde 1 SOLLTE 4): doppelte Zustellung derselben Wahl → ein
    // Ereignis. Ohne Schluessel greift die versprochene Idempotenz nicht.
    idempotency_key: z
      .string()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_LENGTH)
      .regex(IDEMPOTENCY_KEY_PATTERN),
  })
  .strict();
export type ReprintDecisionInput = z.infer<typeof ReprintDecisionInputSchema>;

// Erwartbare Fehler: Bestellung unbekannt/fremd (RLS) → `not_found`; schemawidrige Eingabe →
// `invalid_input`. Kein Statuswechsel, keine Kopfaenderung — nur ein Ereignis.
export const ReprintDecisionErrorSchema = z.enum(['not_found', 'invalid_input']);
export type ReprintDecisionError = z.infer<typeof ReprintDecisionErrorSchema>;

export type ReprintDecisionResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: ReprintDecisionError };

const ReprintDecisionOkSchema = z.object({ ok: z.literal(true), changed: z.boolean() }).strict();
const ReprintDecisionErrSchema = z
  .object({ ok: z.literal(false), error: ReprintDecisionErrorSchema })
  .strict();
export const ReprintDecisionResultSchema = z.union([
  ReprintDecisionOkSchema,
  ReprintDecisionErrSchema,
]);
