import type { Tx } from '@fluvo/db';
import { normalizeDistrict, normalizePostalCode } from '@fluvo/schemas';
import { readZoneCandidates } from './delivery-terms.js';
import { districtDistance } from './spoken-place.js';
import { resolveDeliveryZone, type ZoneLookupAddress } from './zone-assignment.js';

// Der im Gespraech bestaetigte Ort (ADR 0053, Nachtrag 2026-12-30): Hat die Adresspruefung eine Zone bestaetigt und
// schreibt die KI den Ortsteil danach anders oder gar nicht, gilt die bestaetigte Zone, mit ihrer PLZ und ihrem Namen.
// Nur, wenn die Angaben selbst keine Zone bestimmen, die PLZ dieselbe ist und der genannte Ortsteil der bestaetigten
// mindestens so nahe kommt wie jeder anderen Zone des Restaurants, auch auf einer anderen PLZ: Nennt der Gast einen
// anderen Ort, wird nie still an den alten geliefert. Sonst bleibt die Adresse, wie sie ist, und die Pruefung fragt nach.
// Die Zonen liest der Kern frisch; eine fremde, archivierte oder umgezogene gilt nicht mehr.
export async function withConfirmedPlace<A extends ZoneLookupAddress>(
  tx: Tx,
  address: A,
  confirmedZoneId: string,
): Promise<A> {
  const zones = await readZoneCandidates(tx);
  if (resolveDeliveryZone(address, zones).kind !== 'ambiguous') return address;
  const confirmed = zones.find((zone) => zone.zone_id === confirmedZoneId);
  if (confirmed === undefined || confirmed.postal_code === null) return address;
  if (normalizePostalCode(confirmed.postal_code) !== normalizePostalCode(address.postal_code)) {
    return address;
  }
  const district = normalizeDistrict(address.city_district);
  if (district !== null) {
    const distance = districtDistance(district, confirmed.name);
    if (distance === undefined) return address;
    const fitsOtherBetter = zones.some(
      (zone) => (districtDistance(district, zone.name) ?? Infinity) < distance,
    );
    if (fitsOtherBetter) return address;
  }
  return { ...address, postal_code: confirmed.postal_code, city_district: confirmed.name };
}
