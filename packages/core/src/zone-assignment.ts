// Zuordnung Adresse → Lieferzone, deterministisch ueber die PLZ-/Ortsteil-Liste, nie per Geocoder und
// nie geraten (FA-17). Regeln:
//  - Ein Satz trifft bei gleicher normalisierter PLZ und (Ortsteil des Satzes leer ODER gleich dem
//    Adress-Ortsteil). Normalisierung auf beiden Seiten: NFC, PLZ ohne Leerzeichen; Ortsteil trim +
//    Kleinschreibung. Gespeichert wird die Adresse trotzdem wie erfasst, nur ohne Rand-Leerraum (Beleg).
//  - Genauere gewinnt: ein Ortsteil-Treffer (Spezifitaet 1) schlaegt einen Nur-PLZ-Treffer (0).
//  - Bleiben auf der obersten Spezifitaet >= 2 verschiedene Zonen → `ambiguous` (nichts raten; der
//    Kern macht daraus `outside_delivery_area`, die KI uebergibt an einen Menschen, FA-03).
//
// `city_district` darf zusaetzlich `null` sein, weil die Adresse auch als DB-Zeile hereinkommen kann.

import {
  normalizeDistrict,
  normalizePostalCode,
  type DeliveryAddress,
  type DeliveryZoneArea,
} from '@fluvo/schemas';

export type ZoneLookupAddress = Pick<DeliveryAddress, 'postal_code'> & {
  readonly city_district?: DeliveryAddress['city_district'] | null;
};

// `district` null = Satz gilt fuer die ganze PLZ.
export type ZoneArea = Pick<DeliveryZoneArea, 'zone_id' | 'postal_code' | 'district'>;

export type ZoneResolution =
  | { readonly kind: 'zone'; readonly zone_id: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'ambiguous' };

// PLZ und Ortsteil werden verglichen wie ueberall (`normalizePostalCode`, `normalizeDistrict` aus
// `@fluvo/schemas`, eine Definition).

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
