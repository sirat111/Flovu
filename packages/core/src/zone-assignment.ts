// Zuordnung Adresse → Lieferzone (AP-020, Plan B3; FA-17 Runde 60; architect-Entscheidung 2, Sirat
// 2026-10-06 „genauere gewinnt"). DETERMINISTISCH ueber die PLZ-/Ortsteil-Liste
// `delivery_zone_areas` — nie per Geocoder, nie geraten. Reine Funktion, keine DB.
//
// Regeln:
//  - Ein Satz trifft bei gleicher normalisierter PLZ und (Ortsteil des Satzes leer ODER gleich dem
//    Adress-Ortsteil). Normalisierung auf beiden Seiten: NFC, PLZ ohne Leerzeichen; Ortsteil trim +
//    Kleinschreibung. Gespeichert wird die Adresse trotzdem wie erfasst (Beleg).
//  - Genauere gewinnt: ein Ortsteil-Treffer (Spezifitaet 1) schlaegt einen Nur-PLZ-Treffer (0).
//  - Bleiben auf der obersten Spezifitaet >= 2 verschiedene Zonen → `ambiguous` (nichts raten; der
//    Kern macht daraus `outside_delivery_area`, KI uebergibt an Mensch FA-03).
//
// Die Datenformen kommen aus @fluvo/schemas (eine Definition je Datenform): die Zuordnung braucht nur
// einen Ausschnitt davon, deshalb `Pick`. `city_district` darf zusaetzlich `null` sein, weil die
// Adresse auch als DB-Zeile (nullable Spalte) hereinkommen kann.

import type { DeliveryAddress, DeliveryZoneArea } from '@fluvo/schemas';

export type ZoneLookupAddress = Pick<DeliveryAddress, 'postal_code'> & {
  readonly city_district?: DeliveryAddress['city_district'] | null;
};

// `district` null = Satz gilt fuer die ganze PLZ.
export type ZoneArea = Pick<DeliveryZoneArea, 'zone_id' | 'postal_code' | 'district'>;

export type ZoneResolution =
  | { readonly kind: 'zone'; readonly zone_id: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'ambiguous' };

// NFC zuerst: Umlaute koennen vorkomponiert (ü = U+00FC) oder als Grundbuchstabe + kombinierendes
// Trema (u + U+0308) ankommen — visuell gleich, als Bytes verschieden. Ohne Normalform treffen
// „Süd" und „Süd" nicht aufeinander. Dieselbe Invariante traegt der normalisierte Unique-Index auf
// `delivery_zone_areas` (Migration 0003), soweit SQL sie ausdruecken kann.
function normalizePostalCode(postalCode: string): string {
  return postalCode.normalize('NFC').replace(/\s+/g, '');
}

function normalizeDistrict(district: string | null | undefined): string | null {
  if (district === undefined || district === null) return null;
  const trimmed = district.normalize('NFC').trim().toLocaleLowerCase('de-DE');
  return trimmed.length === 0 ? null : trimmed;
}

export function resolveDeliveryZone(
  address: ZoneLookupAddress,
  areas: readonly ZoneArea[],
): ZoneResolution {
  const postalCode = normalizePostalCode(address.postal_code);
  const district = normalizeDistrict(address.city_district);

  // Je Spezifitaet die Menge der getroffenen Zonen (Set: derselbe Zonen-Treffer ueber zwei Saetze ist
  // keine Mehrdeutigkeit).
  const byDistrict = new Set<string>();
  const byPostalOnly = new Set<string>();
  for (const area of areas) {
    if (normalizePostalCode(area.postal_code) !== postalCode) continue;
    const areaDistrict = normalizeDistrict(area.district);
    if (areaDistrict === null) {
      byPostalOnly.add(area.zone_id);
    } else if (district !== null && areaDistrict === district) {
      byDistrict.add(area.zone_id);
    }
  }

  const top = byDistrict.size > 0 ? byDistrict : byPostalOnly;
  if (top.size === 0) return { kind: 'none' };
  if (top.size > 1) return { kind: 'ambiguous' };
  const [zoneId] = top;
  if (zoneId === undefined) return { kind: 'none' };
  return { kind: 'zone', zone_id: zoneId };
}
