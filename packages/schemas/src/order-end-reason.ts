import { z } from 'zod';

// Pflichtgruende fuer End-/Storno-Uebergaenge (AP-022, K3/Runde 56+57, architect-Entscheidung 5).
// Feste Grundlisten als Literal-Union — eine je Art; sie gelten fuer JEDES Restaurant gleich. Im
// Ereignis (`order_events`) steht nur ein Code, nie Freitext. Keine `enum`s, kein freier String
// (typescript.md).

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

// Verweisform auf einen eigenen Grund je Restaurant (K3-T20, `tenant_end_reasons` folgt spaeter):
// `tenant_end_reason:<uuid>`. VORSORGE fuer die EREIGNIS-Seite — im Ereignis darf spaeter ein solcher
// Code stehen, ohne dass sich die Union bricht. Die BEFEHLE (advanceOrder/cancelOrder) nehmen diese
// Form heute NICHT an (ohne Tabelle laesst sich der Verweis nicht pruefen; stilles Durchwinken waere
// falsch) — dafuer gelten `EndedUnpaidReasonSchema`/`CancelReasonSchema`.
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

// Hoechstlaenge des eigenen Freitexts (nur bei Kategorie `sonstiges`, Klasse a): Schutz gegen
// Aufblaehung der Klasse-a-Spalte; Hinweis an der Oberflaeche „keine Namen/Nummern/Adressen".
export const MAX_END_REASON_NOTE_LENGTH = 200;
