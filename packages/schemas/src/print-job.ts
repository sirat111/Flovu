import { z } from 'zod';
import type { OrderType } from './order-type.js';

// Druckauftrag `print_jobs` (ADR 0056 Punkt 6). Zustand und Herkunft sind getrennte Felder: `status` traegt nur den
// Zustand, `triggered_by` nur den Ausloeser. Die Datenbank prueft dieselben Werte per CHECK (Migration 0037).

// `queued` und `fetched` sind offen: hoechstens ein offener Auftrag je Bestellung und Exemplar.
export const PrintJobStatusSchema = z.enum(['queued', 'fetched', 'printed', 'failed', 'withdrawn']);
export type PrintJobStatus = z.infer<typeof PrintJobStatusSchema>;

// Exemplar: bei Lieferung Station und Fahrer/Kunde, sonst ein einzelnes (ADR 0008).
export const PrintCopyLabelSchema = z.enum(['station', 'fahrer_kunde', 'single']);
export type PrintCopyLabel = z.infer<typeof PrintCopyLabelSchema>;

// Welche Exemplare eine Bestellart hat, zuerst das fuer die Station. Hier, damit der Kern ein angefragtes Exemplar
// pruefen kann, ohne das Druck-Modul zu kennen (Regel 2).
const PRINT_COPIES: Readonly<Record<OrderType, readonly PrintCopyLabel[]>> = {
  delivery: ['station', 'fahrer_kunde'],
  pickup: ['single'],
  takeaway: ['single'],
};

export function printCopiesFor(orderType: OrderType): readonly PrintCopyLabel[] {
  return PRINT_COPIES[orderType];
}

export const PrintBonTypeSchema = z.enum(['initial', 'changed', 'reprint']);
export type PrintBonType = z.infer<typeof PrintBonTypeSchema>;

// `ack`: Bestaetigung (auch die Handanlage), `timeout`: nach zwei Minuten ohne Bestaetigung, `manual`: bewusster Tipp.
export const PrintJobTriggerSchema = z.enum(['ack', 'timeout', 'manual']);
export type PrintJobTrigger = z.infer<typeof PrintJobTriggerSchema>;

// Wo der Bon eines Exemplars steht, für die Annahme nach dem Ändern (FA-11):
//  - none: es gibt keinen (kein Drucker, weder quittiert noch von selbst angefordert, oder vor dem Abholen
//    zurückgezogen),
//  - pending: nichts auf Papier, ein Bon wartet an einem aktiven Drucker und druckt beim Abholen schon die neue Fassung,
//  - out: ein Bon ist auf Papier — abgeholt, auch ohne Bestätigung, aber nicht als gescheitert gemeldet; der alte Bon
//    kann in der Küche liegen,
//  - failed: nichts auf Papier, nichts wartet, und der jüngste Auftrag ist gescheitert (vor oder nach dem Abholen).
export const CopyPrintSchema = z.enum(['none', 'pending', 'out', 'failed']);
export type CopyPrint = z.infer<typeof CopyPrintSchema>;
export const CopyPrintStateSchema = z
  .object({ copy_label: PrintCopyLabelSchema, print: CopyPrintSchema })
  .strict();
export type CopyPrintState = z.infer<typeof CopyPrintStateSchema>;
