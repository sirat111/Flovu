import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { NonNegativeCentsSchema } from './money.js';
import { OrderStatusSchema } from './order-status.js';

// Kassieren einer Abhol-/Mitnehmen-Bestellung am Tresen (ADR 0023). `collected_at` (erfasst) kommt
// aus der Server-Uhr; `occurred_at` (tatsaechlich) weicht nur beim Nachtrag nach einem Ausfall ab
// (FA-15).

// Die Felder ohne die Verfeinerung unten, paketintern exportiert: Zod 4 verweigert `.omit()` auf
// verfeinerten Objekten, und `http/` leitet die Route-Form hieraus ab. Die Verfeinerung prueft der
// Kern ueber `RecordCollectionInputSchema` in jedem Fall.
export const RecordCollectionFieldsSchema = z
  .object({
    order_id: OrderIdSchema,
    shift_id: z.uuid(),
    // Muss die Person der offenen Schicht sein; das prueft der Kern.
    collected_by: z.uuid(),
    // Getrennt, weil nur der Bar-Teil ins Bar-Soll des Abschlusses zaehlt (FA-15, FA-16).
    cash_cents: NonNegativeCentsSchema,
    voucher_cents: NonNegativeCentsSchema,
    actor: ActorSchema,
    // Nachtrag nach Internetausfall: markiert und mit der tatsaechlichen Zeit neben der erfassten.
    collected_late: z.boolean().optional(),
    occurred_at: z.iso.datetime().optional(),
  })
  .strict();

// `occurred_at` ist nur beim Nachtrag sinnvoll: ohne `collected_late: true` wird sie abgelehnt statt
// still verworfen.
export const RecordCollectionInputSchema = RecordCollectionFieldsSchema.refine(
  (v) => v.occurred_at === undefined || v.collected_late === true,
  {
    message: 'occurred_at is only allowed together with collected_late: true',
    path: ['occurred_at'],
  },
);
export type RecordCollectionInput = z.infer<typeof RecordCollectionInputSchema>;

// `not_counter_order`: eine Lieferung wird nicht am Tresen kassiert. `already_collected`: je Bestellung
// gibt es genau eine Kassierung.
export const RecordCollectionErrorSchema = z.enum([
  'not_found',
  'no_active_shift',
  'collector_mismatch',
  'not_counter_order',
  'invalid_transition',
  'already_collected',
  'invalid_input',
]);
export type RecordCollectionError = z.infer<typeof RecordCollectionErrorSchema>;

const RecordCollectionOkSchema = z
  .object({
    ok: z.literal(true),
    order_id: OrderIdSchema,
    status: OrderStatusSchema,
    collected_late: z.boolean(),
    changed: z.boolean(),
  })
  .strict();
const RecordCollectionErrSchema = z
  .object({ ok: z.literal(false), error: RecordCollectionErrorSchema })
  .strict();
export const RecordCollectionResultSchema = z.union([
  RecordCollectionOkSchema,
  RecordCollectionErrSchema,
]);
export type RecordCollectionResult = z.infer<typeof RecordCollectionResultSchema>;
