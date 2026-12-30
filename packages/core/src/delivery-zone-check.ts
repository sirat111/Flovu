import type { Tx } from '@fluvo/db';
import {
  normalizeDistrict,
  normalizePostalCode,
  type DeliveryTerms,
  type Place,
  type ZoneProblem,
} from '@fluvo/schemas';
import { readZoneCandidates, termsOfZone } from './delivery-terms.js';
import { byLikeness } from './spoken-place.js';
import {
  resolveDeliveryZone,
  type ZoneCandidate,
  type ZoneLookupAddress,
} from './zone-assignment.js';

// Wie `resolveDeliveryTerms`, aber ohne die Antworten zusammenzulegen: keine Zone, mehrdeutige Zone und eine Zone,
// die nicht liefert, bleiben unterscheidbar. Bei mehrdeutiger Zone die Orte zur Auswahl (PLZ und Zonenname); `reason`
// sagt, ob der Gast schon einen Ortsteil nannte, den die PLZ nicht kennt.
export type DeliveryZoneCheck =
  | { readonly kind: 'zone'; readonly terms: DeliveryTerms; readonly postal_code: string }
  | { readonly kind: 'none' }
  | {
      readonly kind: 'ambiguous';
      readonly places: readonly Place[];
      readonly reason?: 'district_unknown';
    }
  | { readonly kind: 'unavailable'; readonly reason: ZoneProblem };

export async function checkDeliveryZone(
  tx: Tx,
  address: ZoneLookupAddress,
): Promise<DeliveryZoneCheck> {
  const zones = await readZoneCandidates(tx);
  const resolution = resolveDeliveryZone(address, zones);
  if (resolution.kind === 'none') return { kind: 'none' };
  if (resolution.kind === 'ambiguous') return unassignedOf(address, zones);
  const zone = zones.find((candidate) => candidate.zone_id === resolution.zone_id);
  // Die Zuordnung waehlt nur unter Zonen mit PLZ; fehlt sie, ist das eine verletzte Invariante.
  if (zone === undefined || zone.postal_code === null) {
    throw new Error('checkDeliveryZone: zugeordnete Zone nicht in der Liste');
  }
  const terms = await termsOfZone(tx, resolution.zone_id);
  return terms.ok
    ? { kind: 'zone', terms: terms.terms, postal_code: zone.postal_code }
    : { kind: 'unavailable', reason: 'zone_incomplete' };
}

// Mehrere Zonen teilen die PLZ, und die Angaben bestimmen keine. Passt der genannte Ortsteil auf zwei gleichnamige, hilft
// keine Frage: Wer bei seiner Antwort bleibt, landete im Kreis. Passt er auf keine, fragt das Gespraech nach und nennt die
// Orte, die aehnlich klingenden zuerst (FA-01 7b); wie oft, zaehlt es selbst. Geraten wird nie.
function unassignedOf(
  address: ZoneLookupAddress,
  zones: readonly ZoneCandidate[],
): DeliveryZoneCheck {
  const onPostalCode = zonesOfPostalCode(zones, address.postal_code);
  const district = normalizeDistrict(address.city_district);
  const places = choosablePlaces(onPostalCode);
  const isTwin = onPostalCode.some((zone) => normalizeDistrict(zone.name) === district);
  if (isTwin || places.length < 2) return { kind: 'unavailable', reason: 'name_not_unique' };
  if (district === null) return { kind: 'ambiguous', places };
  return {
    kind: 'ambiguous',
    places: byLikeness(district, places, (place) => place.city_district),
    reason: 'district_unknown',
  };
}

function zonesOfPostalCode(
  zones: readonly ZoneCandidate[],
  postalCode: string,
): readonly ZoneCandidate[] {
  const wanted = normalizePostalCode(postalCode);
  return zones.filter(
    (zone) => zone.postal_code !== null && normalizePostalCode(zone.postal_code) === wanted,
  );
}

// Zur Auswahl nur Zonen der PLZ, die PLZ und Name eindeutig wieder finden. Zwei Zonen gleichen Namens auf einer PLZ
// (Fehlpflege) fallen beide heraus: Wer den Namen waehlte, landete wieder bei „mehrdeutig“, und das Gespraech liefe im
// Kreis.
function choosablePlaces(onPostalCode: readonly ZoneCandidate[]): readonly Place[] {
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
