import { z } from 'zod';
import { multiLineText } from './street.js';

// Pflichtgruende fuer End- und Storno-Uebergaenge: feste Grundlisten je Art, fuer jedes Restaurant
// gleich. Im Ereignis steht nur der Code, nie Freitext.

export const EndedUnpaidReasonSchema = z.enum([
  'nicht_abgeholt',
  'nicht_zustellbar',
  'annahme_verweigert',
  'sonstiges',
]);
export type EndedUnpaidReason = z.infer<typeof EndedUnpaidReasonSchema>;

export const CancelReasonSchema = z.enum([
  'kunde_abgesagt',
  'fehleingabe',
  'artikel_nicht_lieferbar',
  'restaurant_kann_nicht_liefern',
  // Nur Inhaber, nur aus einem Endzustand — das prueft die Rechte-/Grundregel im Kern, nicht das Schema.
  'reklamation',
  'sonstiges',
]);
export type CancelReason = z.infer<typeof CancelReasonSchema>;

// Grund-Code der Lesewege als Literal-Union (ended_unpaid- ODER Storno-Grund) — nie Freitext. Die
// Verweisform `tenant_end_reason:<uuid>` gehoert bewusst nicht dazu (siehe unten).
export const OrderEndReasonCodeSchema = z.union([EndedUnpaidReasonSchema, CancelReasonSchema]);
export type OrderEndReasonCode = z.infer<typeof OrderEndReasonCodeSchema>;

// Verweisform auf einen eigenen Grund je Restaurant: `tenant_end_reason:<uuid>`. Vorsorge fuer die
// Ereignis-Seite, damit dort spaeter ein solcher Code stehen kann, ohne die Union zu brechen. Die
// Befehle nehmen die Form noch nicht an, weil sich der Verweis ohne Tabelle nicht pruefen laesst.
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const TENANT_REASON_PATTERN = new RegExp(`^tenant_end_reason:${UUID}$`);
const TenantReasonRefSchema = z.string().regex(TENANT_REASON_PATTERN);

export const EndedUnpaidReasonCodeSchema = z.union([
  EndedUnpaidReasonSchema,
  TenantReasonRefSchema,
]);
export type EndedUnpaidReasonCode = z.infer<typeof EndedUnpaidReasonCodeSchema>;

export const CancelReasonCodeSchema = z.union([CancelReasonSchema, TenantReasonRefSchema]);
export type CancelReasonCode = z.infer<typeof CancelReasonCodeSchema>;

// Freitext nur bei `sonstiges`, Klasse a. Die Grenze schuetzt die Spalte gegen Aufblaehung; die
// Oberflaeche weist darauf hin, keine Namen, Nummern oder Adressen einzutragen.
export const MAX_END_REASON_NOTE_LENGTH = 200;
// Storno und Ende ohne Zahlung tragen dieselbe Notiz.
export const EndReasonNoteSchema = multiLineText(MAX_END_REASON_NOTE_LENGTH);
