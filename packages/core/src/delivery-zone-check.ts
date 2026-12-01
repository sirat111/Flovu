import type { Tx } from '@fluvo/db';
import {
  normalizeDistrict,
  normalizePostalCode,
  type DeliveryTerms,
  type Place,
} from '@fluvo/schemas';
import { readZoneCandidates, termsOfZone } from './delivery-terms.js';
import {
  resolveDeliveryZone,
  type ZoneCandidate,
  type ZoneLookupAddress,
} from './zone-assignment.js';

// Wie `resolveDeliveryTerms`, aber ohne die Antworten zusammenzulegen: keine Zone, mehrdeutige Zone und eine Zone,
// die nicht liefert, bleiben unterscheidbar. Bei mehrdeutiger Zone die Orte zur Auswahl (PLZ und Zonenname).
export type DeliveryZoneCheck =
  | { readonly kind: 'zone'; readonly terms: DeliveryTerms; readonly postal_code: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'ambiguous'; readonly places: readonly Place[] }
  | { readonly kind: 'unavailable' };

export async function checkDeliveryZone(
  tx: Tx,
  address: ZoneLookupAddress,
): Promise<DeliveryZoneCheck> {
  const zones = await readZoneCandidates(tx);
  const resolution = resolveDeliveryZone(address, zones);
  if (resolution.kind === 'none') return { kind: 'none' };
  if (resolution.kind === 'ambiguous') {
    // Ein genannter Ortsteil, der trotzdem keine Zone bestimmt (er passt auf zwei gleichnamige oder auf keine), fuehrt
    // nicht zur selben Frage zurueck: Wer bei seiner Antwort bleibt, landete im Kreis.
    if (normalizeDistrict(address.city_district) !== null) return { kind: 'unavailable' };
    const places = choosablePlaces(zones, address.postal_code);
    return places.length < 2 ? { kind: 'unavailable' } : { kind: 'ambiguous', places };
  }
  const zone = zones.find((candidate) => candidate.zone_id === resolution.zone_id);
  // Die Zuordnung waehlt nur unter Zonen mit PLZ; fehlt sie, ist das eine verletzte Invariante.
  if (zone === undefined || zone.postal_code === null) {
    throw new Error('checkDeliveryZone: zugeordnete Zone nicht in der Liste');
  }
  const terms = await termsOfZone(tx, resolution.zone_id);
  return terms.ok
    ? { kind: 'zone', terms: terms.terms, postal_code: zone.postal_code }
    : { kind: 'unavailable' };
}

// Zur Auswahl nur Zonen der PLZ, die PLZ und Name eindeutig wieder finden. Zwei Zonen gleichen Namens auf einer PLZ
// (Fehlpflege) fallen beide heraus: Wer den Namen waehlte, landete wieder bei „mehrdeutig“, und das Gespraech liefe im
// Kreis.
function choosablePlaces(zones: readonly ZoneCandidate[], postalCode: string): Place[] {
  const wanted = normalizePostalCode(postalCode);
  const onPostalCode = zones.filter(
    (zone) => zone.postal_code !== null && normalizePostalCode(zone.postal_code) === wanted,
  );
  const count = new Map<string, number>();
  for (const zone of onPostalCode) {
    const key = normalizeDistrict(zone.name) ?? '';
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return onPostalCode.flatMap((zone) =>
    zone.postal_code !== null && count.get(normalizeDistrict(zone.name) ?? '') === 1
      ? [{ postal_code: zone.postal_code, city_district: zone.name }]
      : [],
  );
}
