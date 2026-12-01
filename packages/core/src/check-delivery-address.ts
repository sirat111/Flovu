import type { Tx } from '@fluvo/db';
import {
  MAX_PLACE_CANDIDATES,
  normalizeDistrict,
  normalizeStreetName,
  type AddressCheck,
  type ValidateAddressArgs,
} from '@fluvo/schemas';
import { checkDeliveryZone, type DeliveryZoneCheck } from './delivery-zone-check.js';
import { listDeliveryPlaces, suggestDeliveryStreets } from './delivery-places.js';
import { MAX_STREET_SUGGESTIONS } from './street-suggestions.js';
import type { ZoneLookupAddress } from './zone-assignment.js';

// Adresse und Zone pruefen: mit PLZ ueber die Zuordnung der Zone, ohne PLZ ueber die Strassenliste des eigenen
// Liefergebiets. Die Hausnummer wird nicht geprueft (kein Geocoder, Q6). Liest nur.
export async function checkDeliveryAddress(
  tx: Tx,
  args: ValidateAddressArgs,
): Promise<AddressCheck> {
  if (args.postal_code !== undefined) {
    const address: ZoneLookupAddress =
      args.city_district === undefined
        ? { postal_code: args.postal_code }
        : { postal_code: args.postal_code, city_district: args.city_district };
    return addressCheckOf(await checkDeliveryZone(tx, address));
  }
  if (args.street === undefined) {
    // Das Schema verlangt Strasse oder PLZ; ohne beides ist das eine verletzte Invariante.
    throw new Error('checkDeliveryAddress: weder Strasse noch PLZ');
  }
  return checkByStreet(tx, args.street, args.city_district);
}

function addressCheckOf(zone: DeliveryZoneCheck): AddressCheck {
  switch (zone.kind) {
    case 'zone':
      return {
        outcome: 'in_area',
        next_step: 'proceed',
        ...zone.terms,
        postal_code: zone.postal_code,
        city_district: zone.terms.zone_name,
      };
    case 'none':
      return { outcome: 'outside_area', next_step: 'offer_alternative' };
    case 'unavailable':
      return { outcome: 'zone_unavailable', next_step: 'hand_to_human' };
    case 'ambiguous':
      return {
        outcome: 'ambiguous',
        next_step: 'ask_district',
        candidates: zone.places.slice(0, MAX_PLACE_CANDIDATES),
      };
  }
}

const NOT_FOUND = { outcome: 'street_not_found', next_step: 'ask_postal_code' } as const;

// Die Strassen dieses Namens im eigenen Gebiet (`suggestDeliveryStreets`) mit dem Ort, zu dem jede eindeutig gehoert.
// Geraten wird nie: Liegt die Strasse auch dort, wo keine Zone sicher ist (PLZ zweier Zonen ohne passenden Ortsteil,
// eine Zone, die nicht liefert), ist die Liste voll oder fiel ein Eintrag heraus, fragt die KI nach der PLZ, und die
// Zuordnung entscheidet mit ihr. Liegt sie in mehreren Orten, waehlt der genannte Ortsteil (normalisiert verglichen),
// sonst wird nach ihm gefragt.
async function checkByStreet(
  tx: Tx,
  street: string,
  district: string | undefined,
): Promise<AddressCheck> {
  let dropped = 0;
  const found = await suggestDeliveryStreets(tx, street, {
    limit: MAX_STREET_SUGGESTIONS,
    onInvalid: () => {
      dropped += 1;
    },
  });
  if (dropped > 0 || found.length >= MAX_STREET_SUGGESTIONS) return NOT_FOUND;
  const name = normalizeStreetName(street);
  const matches = found.filter((s) => normalizeStreetName(s.street) === name);
  const zoneIds = new Set<string>();
  for (const match of matches) {
    if (match.zone_id === null) return NOT_FOUND;
    zoneIds.add(match.zone_id);
  }
  // Je Zone PLZ und Zonenname, mit denen die Zuordnung (und die Rechnung) genau diese Zone wieder findet.
  const { places } = await listDeliveryPlaces(tx);
  const candidates = places
    .filter((place) => zoneIds.has(place.zone_id))
    .map((place) => ({ postal_code: place.postal_code, city_district: place.name }));
  if (candidates.length !== zoneIds.size || candidates.length === 0) return NOT_FOUND;
  const wanted = district === undefined ? null : normalizeDistrict(district);
  if (wanted !== null) {
    // Ein genannter Ortsteil muss zu einem Ort der Strasse passen, auch wenn sie nur einen hat: Sonst entschiede eine
    // nur aus dem Strassennamen erschlossene PLZ. Passt er auf keinen, fragt die KI nach der PLZ; der Weg ueber die
    // PLZ fragt nie wieder nach ihr, es entsteht kein Kreis.
    const [hit, other] = candidates.filter((c) => normalizeDistrict(c.city_district) === wanted);
    if (hit === undefined) return NOT_FOUND;
    if (other !== undefined) return { outcome: 'zone_unavailable', next_step: 'hand_to_human' };
    return addressCheckOf(await checkDeliveryZone(tx, hit));
  }
  const [only, second] = candidates;
  if (only !== undefined && second === undefined) {
    return addressCheckOf(await checkDeliveryZone(tx, only));
  }
  return {
    outcome: 'ambiguous',
    next_step: 'ask_district',
    candidates: candidates.slice(0, MAX_PLACE_CANDIDATES),
  };
}
