import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IDEMPOTENCY_KEY_PATTERN, MAX_IDEMPOTENCY_KEY_LENGTH } from './create-order.js';
import { MAX_END_REASON_NOTE_LENGTH } from './order-end-reason.js';
import { OrderStatusSchema } from './order-status.js';
import { UserRoleSchema } from './user-role.js';

// Eingabe des Kern-Befehls `advanceOrder` (AP-022, Plan B1) — Vorwaerts-Ende aus `received`. Eine
// diskriminierte Union auf `to` ([FEST 4]): `delivered` | `handed_over` (ohne Grund) und
// `ended_unpaid` (Pflicht-Grund als feste Kategorie, optionaler Freitext ≤ 200 — nur bei `sonstiges`,
// das prueft der Kern). `.strict()` lehnt unbekannte Felder ab. Rolle und Akteur sind GETRENNTE,
// serverseitige Eingaben (Muster menu-commands.ts) — nie aus dem Client-Body.

const AdvanceOrderBaseShape = {
  order_id: z.uuid(),
  role: UserRoleSchema,
  actor: ActorSchema,
  idempotency_key: z
    .string()
    .min(1)
    .max(MAX_IDEMPOTENCY_KEY_LENGTH)
    .regex(IDEMPOTENCY_KEY_PATTERN)
    .optional(),
} as const;

// Die drei Glieder sind paketintern exportiert (nicht ueber index.ts), damit `http/` daraus die engere
// Route-Projektion ABLEITET (AP-026) — eine Definition je Datenform.
export const AdvanceToDeliveredSchema = z
  .object({ ...AdvanceOrderBaseShape, to: z.literal('delivered') })
  .strict();
export const AdvanceToHandedOverSchema = z
  .object({ ...AdvanceOrderBaseShape, to: z.literal('handed_over') })
  .strict();
// Nur `ended_unpaid` traegt `reason` (und optional `note`). `reason` ist hier bewusst nur ein
// optionaler String: Die Grund-PFLICHT und die Gueltigkeit des Codes entscheidet an EINER Stelle die
// reine Regel `checkEndReason` im Kern (fehlt → `reason_required`, ungueltiger/leerer Code →
// `invalid_reason`) — nicht das Schema. Die Verweisform `tenant_end_reason:<id>` nimmt der Befehl
// NICHT an (ohne Tabelle nicht pruefbar); maßgeblich ist die feste Basisliste in `checkEndReason`.
export const AdvanceToEndedUnpaidSchema = z
  .object({
    ...AdvanceOrderBaseShape,
    to: z.literal('ended_unpaid'),
    reason: z.string().optional(),
    note: z.string().min(1).max(MAX_END_REASON_NOTE_LENGTH).optional(),
  })
  .strict();

export const AdvanceOrderInputSchema = z.discriminatedUnion('to', [
  AdvanceToDeliveredSchema,
  AdvanceToHandedOverSchema,
  AdvanceToEndedUnpaidSchema,
]);
export type AdvanceOrderInput = z.infer<typeof AdvanceOrderInputSchema>;

// Typisiertes Ergebnis (AP-022, architect-Entscheidung 2). Erfolg traegt den (neuen) Status und
// `changed` (Idempotenz: bereits im Ziel → `changed:false`, kein Ereignis). Erwartbare Fehler sind
// eine feste Menge; `invalid_transition` traegt zusaetzlich `from`/`to` (nie stumm). `invalid_input`
// deckt schemawidrige Eingaben ab (wie bei createOrder seit AP-021).
const AdvanceOrderOkSchema = z
  .object({ ok: z.literal(true), status: OrderStatusSchema, changed: z.boolean() })
  .strict();
// `advanceOrder` ist NICHT rollen-gated (jeder Endzustand aus `received` steht Annahme und Inhaber
// offen) → KEIN `forbidden`. Fehlermenge als Referenz; die Ergebnis-Schemas sind je Fehler eigene,
// strikte Glieder, damit `from`/`to` NUR (und dann Pflicht) im `invalid_transition`-Glied vorkommen.
export const AdvanceOrderErrorSchema = z.enum([
  'not_found',
  'invalid_transition',
  'reason_required',
  'invalid_reason',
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
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const AdvanceOrderResultSchema = z.union([AdvanceOrderOkSchema, AdvanceOrderErrSchema]);
export type AdvanceOrderResult = z.infer<typeof AdvanceOrderResultSchema>;
