// Zuordnung Adresse → Lieferzone, deterministisch ueber PLZ und Namen der Zone, nie per Geocoder und nie geraten
// (FA-17, ADR 0053). Eine Zone ist ein benannter Ortsteil mit genau einer PLZ. Regeln:
//  - Kandidaten sind die Zonen mit gleicher normalisierter PLZ (NFC, ohne Leerraum). Keine → `none`. Eine Zone ohne
//    PLZ ist nie Kandidat (Pflege-Hinweis, ADR 0041).
//  - Ist der Adress-Ortsteil gleich dem Namen genau einer Kandidatin (NFC, trim, deutsche Kleinschreibung), gilt sie.
//  - Sonst gilt die einzige Kandidatin fuer die ganze PLZ.
//  - Sonst `ambiguous` (nichts raten; der Kern macht daraus `outside_delivery_area`, die KI uebergibt an einen
//    Menschen, FA-03, die Annahme waehlt die Zone beim Namen).
// Gespeichert wird die Adresse trotzdem wie erfasst, nur ohne Rand-Leerraum (Beleg).
//
// `city_district` darf zusaetzlich `null` sein, weil die Adresse auch als DB-Zeile hereinkommen kann.

import {
  normalizeDistrict,
  normalizePostalCode,
  type DeliveryAddress,
  type DeliveryZone,
} from '@fluvo/schemas';

export type ZoneLookupAddress = Pick<DeliveryAddress, 'postal_code'> & {
  readonly city_district?: DeliveryAddress['city_district'] | null;
};

export type ZoneCandidate = { readonly zone_id: DeliveryZone['id'] } & Pick<
  DeliveryZone,
  'name' | 'postal_code'
>;

export type ZoneResolution =
  | { readonly kind: 'zone'; readonly zone_id: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'ambiguous' };

// PLZ und Name werden verglichen wie ueberall (`normalizePostalCode`, `normalizeDistrict` aus `@fluvo/schemas`, eine
// Definition).

export function resolveDeliveryZone(
  address: ZoneLookupAddress,
  zones: readonly ZoneCandidate[],
): ZoneResolution {
  const postalCode = normalizePostalCode(address.postal_code);
  const district = normalizeDistrict(address.city_district);

  const candidates = zones.filter(
    (zone) => zone.postal_code !== null && normalizePostalCode(zone.postal_code) === postalCode,
  );
  if (candidates.length === 0) return { kind: 'none' };

  const byName =
    district === null ? [] : candidates.filter((zone) => normalizeDistrict(zone.name) === district);
  if (byName.length > 1) return { kind: 'ambiguous' };
  const [hit] = byName.length === 1 ? byName : candidates.length === 1 ? candidates : [];
  if (hit === undefined) return { kind: 'ambiguous' };
  return { kind: 'zone', zone_id: hit.zone_id };
}
