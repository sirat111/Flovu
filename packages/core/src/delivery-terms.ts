import { sql, type Tx } from '@fluvo/db';
import type { DeliveryTerms, DeliveryTermsError } from '@fluvo/schemas';
import {
  resolveDeliveryZone,
  type ZoneCandidate,
  type ZoneLookupAddress,
} from './zone-assignment.js';
import { TENANT } from './sql-helpers.js';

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
type ZoneCandidateRow = { zone_id: string; name: string; postal_code: string | null };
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

// Fest sortiert (PLZ, Name, ID) wie die Ortsliste, damit eine Auswahl daraus bei jedem Aufruf gleich ist.
// Kandidaten sind die aktiven Zonen mit PLZ; auch eine ohne Gebuehr oder Mindestwert, damit ihre Adressen nie still
// einer Nachbarzone derselben PLZ zufallen (ADR 0053). Trifft die Zuordnung sie, liefert sie nicht.
export async function readZoneCandidates(tx: Tx): Promise<readonly ZoneCandidate[]> {
  const zonesRes = await tx.execute<ZoneCandidateRow>(
    sql`select id as zone_id, name, postal_code from delivery_zones
         where tenant_id = ${TENANT} and archived_at is null and postal_code is not null
         order by postal_code, name, id`,
  );
  return zonesRes.rows;
}

// Die Werte einer zugeordneten Zone oder `delivery_unavailable`, wenn sie unvollstaendig gepflegt ist.
export async function termsOfZone(tx: Tx, zoneId: string): Promise<DeliveryTermsResult> {
  const zoneRes = await tx.execute<ZoneRow>(sql`
    select name, delivery_fee_cents, min_order_cents, delivery_time_minutes
      from delivery_zones where tenant_id = ${TENANT} and id = ${zoneId}
  `);
  const zone = zoneRes.rows[0];
  // Die Zone kommt aus derselben Transaktion — fehlt sie, ist das eine verletzte Invariante.
  if (zone === undefined) throw new Error('resolveDeliveryTerms: zugeordnete Zone nicht lesbar');
  if (!isZoneComplete(zone)) {
    return { ok: false, error: 'delivery_unavailable' };
  }

  return {
    ok: true,
    terms: {
      zone_id: zoneId,
      zone_name: zone.name,
      delivery_fee_cents: Number(zone.delivery_fee_cents),
      min_order_cents: Number(zone.min_order_cents),
      delivery_time_minutes:
        zone.delivery_time_minutes === null ? null : Number(zone.delivery_time_minutes),
    },
  };
}

export async function resolveDeliveryTerms(
  tx: Tx,
  address: ZoneLookupAddress,
): Promise<DeliveryTermsResult> {
  const resolution = resolveDeliveryZone(address, await readZoneCandidates(tx));
  // Mehrdeutig heisst fehlerhafte Pflege: nichts raten, gleiche Antwort wie „ausserhalb" (FA-17).
  if (resolution.kind !== 'zone') return { ok: false, error: 'outside_delivery_area' };
  return termsOfZone(tx, resolution.zone_id);
}
