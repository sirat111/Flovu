import { sql, type Tx } from '@fluvo/db';
import type { DeliveryTerms, DeliveryTermsError } from '@fluvo/schemas';
import { resolveDeliveryZone, type ZoneArea, type ZoneLookupAddress } from './zone-assignment.js';

// Lieferpruefung in der Reihenfolge Zone, Vollstaendigkeit der Zone; gemeinsam fuer `amendOrder` und die
// Rechnung `quoteOrder`. Die Oeffnungszeit gehoert nicht zur Zone (`opening-state.ts`). Die Adresse geht
// nur in die reine Zuordnung, nie in eine Fehlermeldung.

// Werte der Zone und die Liefer-Ablehnungen kommen aus dem Schema der Rechnung (eine Definition).
// Die Ablehnungen sind eine Teilmenge von CreateOrderError und AmendOrderError, damit beide Aufrufer
// sie unveraendert zurueckgeben koennen.
export type { DeliveryTerms, DeliveryTermsError };

export type DeliveryTermsResult =
  | { readonly ok: true; readonly terms: DeliveryTerms }
  | { readonly ok: false; readonly error: DeliveryTermsError };

// Type-Aliase statt interface, damit der Constraint Record<string, unknown> von execute<…> passt.
type ZoneAreaRow = { zone_id: string; postal_code: string; district: string | null };
type ZoneRow = {
  name: string;
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
  delivery_time_minutes: string | number | null;
};

// Eine Zone ohne Gebuehr oder Mindestbestellwert liefert nicht (`delivery_unavailable`). Dieselbe Regel
// gilt fuer die Orte der Annahme: ein Ort einer solchen Zone wird nicht angeboten.
export function isZoneComplete(zone: {
  readonly delivery_fee_cents: string | number | null;
  readonly min_order_cents: string | number | null;
}): boolean {
  return zone.delivery_fee_cents !== null && zone.min_order_cents !== null;
}

export async function resolveDeliveryTerms(
  tx: Tx,
  address: ZoneLookupAddress,
): Promise<DeliveryTermsResult> {
  const areasRes = await tx.execute<ZoneAreaRow>(
    sql`select zone_id, postal_code, district from delivery_zone_areas where archived_at is null`,
  );
  const areas: readonly ZoneArea[] = areasRes.rows;
  const resolution = resolveDeliveryZone(address, areas);
  // Mehrdeutig heisst fehlerhafte Pflege: nichts raten, gleiche Antwort wie „ausserhalb" (FA-17).
  if (resolution.kind !== 'zone') return { ok: false, error: 'outside_delivery_area' };

  const zoneRes = await tx.execute<ZoneRow>(sql`
    select name, delivery_fee_cents, min_order_cents, delivery_time_minutes
      from delivery_zones where id = ${resolution.zone_id}
  `);
  const zone = zoneRes.rows[0];
  // Die Zone ist ueber ihren Satz referenziert (FK) — fehlt sie, ist das eine verletzte Invariante.
  if (zone === undefined) throw new Error('resolveDeliveryTerms: Zone zum Satz nicht lesbar');
  if (!isZoneComplete(zone)) {
    return { ok: false, error: 'delivery_unavailable' };
  }

  return {
    ok: true,
    terms: {
      zone_id: resolution.zone_id,
      zone_name: zone.name,
      delivery_fee_cents: Number(zone.delivery_fee_cents),
      min_order_cents: Number(zone.min_order_cents),
      delivery_time_minutes:
        zone.delivery_time_minutes === null ? null : Number(zone.delivery_time_minutes),
    },
  };
}
