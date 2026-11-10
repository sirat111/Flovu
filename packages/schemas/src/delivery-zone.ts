import { z } from 'zod';
import { NonNegativeCentsSchema } from './money.js';

// Lieferzone (FA-17, ADR 0053): ein benannter Ortsteil mit genau einer PLZ. Mehrere Zonen duerfen dieselbe PLZ
// haben, der im Restaurant eindeutige Name unterscheidet sie. `tenant_id` ist eine reine DB-Spalte und steht hier
// nicht.
//
// Die Zonenwerte sind nullable: eine Zone darf ohne Lieferzeit, Gebuehr oder Mindestbestellwert
// existieren (FA-17). Fehlt Gebuehr oder Mindestbestellwert, lehnt `createOrder` typisiert mit
// `delivery_unavailable` ab statt mit einem DB-Fehler.

// Gegen Aufblaehung.
export const MAX_ZONE_NAME_LENGTH = 100;
export const MAX_POSTAL_CODE_LENGTH = 20;
export const MAX_DISTRICT_LENGTH = 100;

export const DeliveryZoneSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1).max(MAX_ZONE_NAME_LENGTH),
    // `null` = Altbestand ohne eindeutige PLZ (Migration 0028): Pflege-Hinweis, die Zone trifft keine Adresse.
    postal_code: z.string().min(1).max(MAX_POSTAL_CODE_LENGTH).nullable(),
    delivery_time_minutes: z.number().int().nonnegative().nullable(),
    delivery_fee_cents: NonNegativeCentsSchema.nullable(),
    // Gilt fuer den Warenwert ohne Gebuehr (FA-01).
    min_order_cents: NonNegativeCentsSchema.nullable(),
  })
  .strict();
export type DeliveryZone = z.infer<typeof DeliveryZoneSchema>;

// Ein Satz der frueheren PLZ-/Ortsteil-Liste einer Zone. Die Liste ist seit ADR 0053 stillgelegt; die Form bleibt
// fuer die alten Protokoll-Ereignisse (`delivery_zone.area_added`/`area_removed`), die lesbar bleiben.
// PLZ-Format bewusst nicht fest verdrahtet, weil die Laengen im DACH-Raum je Land verschieden sind
// (ADR 0019). Gematcht wird ueber eine normalisierte Form (zone-assignment.ts), gespeichert wie
// gepflegt.
export const DeliveryZoneAreaSchema = z
  .object({
    id: z.uuid(),
    zone_id: z.uuid(),
    postal_code: z.string().min(1).max(MAX_POSTAL_CODE_LENGTH),
    // `null` = Zone nur ueber die PLZ definiert.
    district: z.string().min(1).max(MAX_DISTRICT_LENGTH).nullable(),
  })
  .strict();
export type DeliveryZoneArea = z.infer<typeof DeliveryZoneAreaSchema>;

// Die eine Vergleichsform eines Ortsteils und eines Zonennamens (Zuordnung Adresse → Zone, Orte der Annahme,
// Eindeutigkeit des Namens):
// NFC zuerst — Umlaute koennen vorkomponiert (ü = U+00FC) oder als Grundbuchstabe + kombinierendes
// Trema (u + U+0308) ankommen —, dann Raender weg und deutsche Kleinschreibung. Leer heisst „kein
// Ortsteil" (= ganze PLZ). Dieselbe Invariante traegt der normalisierte Unique-Index auf
// den Zonennamen, soweit SQL sie ausdruecken kann. Die PLZ vergleicht `normalizePostalCode`.
export function normalizeDistrict(district: string | null | undefined): string | null {
  if (district === undefined || district === null) return null;
  const trimmed = district.normalize('NFC').trim().toLocaleLowerCase('de-DE');
  return trimmed.length === 0 ? null : trimmed;
}
