import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';

// Notdruck (FA-06 2a, ADR 0010): Der Takt des Servers haelt fest, dass eine nicht quittierte Bestellung von selbst
// gedruckt wird. Ohne Akteur und Rolle in der Eingabe: Ausgeloest wird er nie von einem Menschen.
export const RecordUnacknowledgedPrintInputSchema = z.object({ order_id: OrderIdSchema }).strict();
export type RecordUnacknowledgedPrintInput = z.infer<typeof RecordUnacknowledgedPrintInputSchema>;

// `not_due`: Die Frist zum Quittieren laeuft noch. `too_old`: so spaet kaeme der Bon ueberraschend.
export const RecordUnacknowledgedPrintErrorSchema = z.enum([
  'invalid_input',
  'not_found',
  'not_open',
  'acknowledged',
  'not_due',
  'too_old',
]);
export type RecordUnacknowledgedPrintError = z.infer<typeof RecordUnacknowledgedPrintErrorSchema>;

// `changed: false`: Der Notdruck war schon festgehalten, kein weiteres Ereignis.
export const RecordUnacknowledgedPrintResultSchema = z.union([
  z.object({ ok: z.literal(true), changed: z.boolean() }).strict(),
  z.object({ ok: z.literal(false), error: RecordUnacknowledgedPrintErrorSchema }).strict(),
]);
export type RecordUnacknowledgedPrintResult = z.infer<typeof RecordUnacknowledgedPrintResultSchema>;
