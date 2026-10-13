import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { NonNegativeCentsSchema } from './money.js';
import { OrderStatusSchema } from './order-status.js';

// Eingabe/Ergebnis des Kern-Befehls `recordCollection` (AP-024, Plan B2; FA-15, K3-T2, ADR 0023
// Punkt 1). Kassieren einer Abhol-/Mitnehmen-Bestellung am Tresen: eine append-only Zeile in
// `order_collections` (bar und/oder Gutschein, Schicht, kassierende Person) UND der Vorwaerts-Uebergang
// `received → handed_over` ueber den bestehenden Schreibweg, mit genau einem `order.handed_over` (Betrage,
// `collected_late`, tatsaechliche/erfasste Zeit — personenfrei). `collected_at` (erfasst) kommt aus der
// Uhr; `occurred_at` (tatsaechlich) weicht nur beim Nachtrag nach Ausfall ab (FA-15 4d, `collected_late`).
// `.strict()`; Akteur serverseitig.

// Die Felder OHNE die Verfeinerung unten — paketintern exportiert (nicht ueber index.ts), weil Zod 4 ein
// `.omit()` auf verfeinerten Objekten verweigert und `http/` die Route-Projektion hieraus ABLEITET
// (AP-026). Die Verfeinerung prueft der Kern ueber `RecordCollectionInputSchema` in jedem Fall.
export const RecordCollectionFieldsSchema = z
  .object({
    order_id: z.uuid(),
    shift_id: z.uuid(),
    // Kassierende Person (reine ID); MUSS die Person der offenen Schicht sein (prueft der Kern →
    // `collector_mismatch`).
    collected_by: z.uuid(),
    // Bar und Gutschein getrennt (FA-15): nur der Bar-Teil zaehlt spaeter ins Bar-Soll (FA-16).
    cash_cents: NonNegativeCentsSchema,
    voucher_cents: NonNegativeCentsSchema,
    actor: ActorSchema,
    // Nachtrag nach Internetausfall (FA-15 4d): markiert und mit der TATSAECHLICHEN Zeit (`occurred_at`)
    // neben der erfassten Zeit (Uhr). Ohne Nachtrag `false` (Standard im Kern) und keine abweichende Zeit.
    collected_late: z.boolean().optional(),
    occurred_at: z.iso.datetime().optional(),
  })
  .strict();

// `occurred_at` (die abweichende tatsaechliche Zeit) ist NUR beim Nachtrag sinnvoll: ohne
// `collected_late: true` wird sie nicht still verworfen, sondern als `invalid_input` abgelehnt.
export const RecordCollectionInputSchema = RecordCollectionFieldsSchema.refine(
  (v) => v.occurred_at === undefined || v.collected_late === true,
  {
    message: 'occurred_at is only allowed together with collected_late: true',
    path: ['occurred_at'],
  },
);
export type RecordCollectionInput = z.infer<typeof RecordCollectionInputSchema>;

// Erwartbare Fehler (typisierte Ergebnisse, nie geworfen): Bestellung unbekannt/fremd (RLS) →
// `not_found`; keine offene Schicht → `no_active_shift`; `collected_by` ist nicht die Person der Schicht
// → `collector_mismatch`; Bestellung ist keine Tresen-Bestellung (Lieferung) → `not_counter_order`;
// Bestellung nicht mehr offen (z. B. storniert) → `invalid_transition`; genau eine Kassierung je
// Bestellung (unique) → bei einer zweiten `already_collected`; schemawidrig → `invalid_input`.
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
    order_id: z.uuid(),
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
