import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IDEMPOTENCY_KEY_PATTERN, MAX_IDEMPOTENCY_KEY_LENGTH } from './create-order.js';
import { CancelReasonSchema, MAX_END_REASON_NOTE_LENGTH } from './order-end-reason.js';
import { OrderStatusSchema } from './order-status.js';
import { UserRoleSchema } from './user-role.js';

// Eingabe des Kern-Befehls `cancelOrder` (AP-022, Plan B1) — eigener, protokollierter Storno-Pfad
// (K3, FA-11). Pflicht-Grund aus der festen Storno-Grundliste (Basis; Verweisform nimmt der Befehl
// NICHT an), optionaler Freitext ≤ 200 (nur bei `sonstiges`, das prueft der Kern) und ein optionaler
// `idempotency_key`. Der Zahlungsstand ist KEIN Eingabefeld mehr (B3, ADR 0023 Punkt 2): der Kern
// leitet ihn serverseitig aus `order_collections` unter der `FOR UPDATE`-Sperre ab — ein vom Client
// gemeldetes `payment_recorded` wird vom strikten Schema abgelehnt. `.strict()`; Rolle und Akteur
// getrennt und serverseitig (Muster menu-commands.ts).

export const CancelOrderInputSchema = z
  .object({
    order_id: z.uuid(),
    role: UserRoleSchema,
    actor: ActorSchema,
    reason: CancelReasonSchema,
    note: z.string().min(1).max(MAX_END_REASON_NOTE_LENGTH).optional(),
    idempotency_key: z
      .string()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_LENGTH)
      .regex(IDEMPOTENCY_KEY_PATTERN)
      .optional(),
  })
  .strict();
export type CancelOrderInput = z.infer<typeof CancelOrderInputSchema>;

// Typisiertes Ergebnis wie bei `advanceOrder`, zusaetzlich `day_closed`: Storno aus einem Endzustand
// ist nur bis zum Tagesabschluss des Faelligkeitstags moeglich (K3/Runde 56) — danach abgelehnt, nie
// stumm. `invalid_input` fuer schemawidrige Eingaben (wie bei createOrder).
const CancelOrderOkSchema = z
  .object({ ok: z.literal(true), status: OrderStatusSchema, changed: z.boolean() })
  .strict();
// Fehlermenge als Referenz; die Ergebnis-Schemas sind je Fehler eigene, strikte Glieder, damit
// `from`/`to` NUR (und dann Pflicht) im `invalid_transition`-Glied vorkommen.
export const CancelOrderErrorSchema = z.enum([
  'not_found',
  'invalid_transition',
  'invalid_reason',
  'forbidden',
  'day_closed',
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
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const CancelOrderResultSchema = z.union([CancelOrderOkSchema, CancelOrderErrSchema]);
export type CancelOrderResult = z.infer<typeof CancelOrderResultSchema>;
