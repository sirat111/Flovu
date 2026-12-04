import { z } from 'zod';
import { PrintCopyLabelSchema } from '../print-job.js';

// Lesewege des Druckzustands fuer Annahme und Inhaber. Nur Bestell-ID, Nummer, Exemplar, Ursache und Zeiten — keine
// Personendaten (Regel 8): Der Zustand eines Bons sagt nichts ueber den Kunden.

// Zustand der Drucker eines Restaurants, zusammengefasst zum schlechtesten: `none` ohne aktiven Drucker, `silent`
// wenn einer zu lange nicht abgefragt hat (`last_seen_at` null: nie), `fault` wenn einer einen Geraetefehler meldet.
export const PrinterFaultCauseSchema = z.enum(['paper_out', 'cover_open', 'other']);
export type PrinterFaultCause = z.infer<typeof PrinterFaultCauseSchema>;

export const PrinterStateSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('none') }),
  z.strictObject({ state: z.literal('ok') }),
  z.strictObject({ state: z.literal('silent'), last_seen_at: z.iso.datetime().nullable() }),
  z.strictObject({
    state: z.literal('fault'),
    cause: PrinterFaultCauseSchema,
    since: z.iso.datetime(),
  }),
]);
export type PrinterState = z.infer<typeof PrinterStateSchema>;

// Warum ein Exemplar nicht gedruckt ist, aus Sicht seines eigenen Druckers: dessen gemeldeter Fehler, `printer_silent`
// wenn er sich nicht mehr meldet, `printer_revoked` wenn sein Schluessel widerrufen ist (er holt nie mehr ab),
// `fetched_unconfirmed` wenn er den Bon geholt, aber nie bestaetigt hat; sonst `still_waiting`. `failed` ist
// endgueltig: Der Drucker hat den Bon abgelehnt, er muss noch einmal gedruckt werden.
export const NotPrintedReasonSchema = z.enum([
  'paper_out',
  'cover_open',
  'printer_silent',
  'printer_fault',
  'printer_revoked',
  'fetched_unconfirmed',
  'still_waiting',
  'failed',
]);
export type NotPrintedReason = z.infer<typeof NotPrintedReasonSchema>;

// Ein Bon, der zu lange auf den Drucker wartet oder endgueltig nicht gedruckt wurde, mit der Ursache seines Druckers.
export const WaitingPrintJobSchema = z.strictObject({
  order_id: z.uuid(),
  order_number: z.string().min(1),
  copy_label: PrintCopyLabelSchema,
  cause: NotPrintedReasonSchema,
  waiting_since: z.iso.datetime(),
});
export type WaitingPrintJob = z.infer<typeof WaitingPrintJobSchema>;

// `GET /api/printing/status`: aelteste wartende Bons zuerst, gedeckelt; `waiting_more` zaehlt die uebrigen.
export const PrintingStatusResponseSchema = z.strictObject({
  printer: PrinterStateSchema,
  waiting: z.array(WaitingPrintJobSchema),
  waiting_more: z.number().int().min(0),
  checked_at: z.iso.datetime(),
});
export type PrintingStatusResponse = z.infer<typeof PrintingStatusResponseSchema>;

export const PrintCopyStateSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('not_requested') }),
  z.strictObject({ state: z.literal('waiting') }),
  z.strictObject({ state: z.literal('printed'), at: z.iso.datetime() }),
  z.strictObject({ state: z.literal('not_printed'), reason: NotPrintedReasonSchema }),
]);
export type PrintCopyState = z.infer<typeof PrintCopyStateSchema>;

// `GET /api/orders/:id/print-copies`: je Exemplar der Bestellart eine Zeile.
export const OrderPrintCopiesResponseSchema = z.strictObject({
  copies: z.array(
    z.strictObject({ copy_label: PrintCopyLabelSchema, state: PrintCopyStateSchema }),
  ),
});
export type OrderPrintCopiesResponse = z.infer<typeof OrderPrintCopiesResponseSchema>;
