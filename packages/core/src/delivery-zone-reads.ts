import { sql, type Tx } from '@fluvo/db';
import {
  fieldIssuesOf,
  OwnerDeliveryZoneSchema,
  type DeliveryZonesResponse,
  type FieldIssue,
  type OwnerDeliveryZone,
  type OwnerDeliveryZoneIssue,
} from '@fluvo/schemas';
import { listDeliveryPlaces } from './delivery-places.js';
import { readTenantSettings } from './delivery-zone-commands.js';
import { rasterOf, rasterValues } from './order-time.js';
import { TENANT } from './sql-helpers.js';

// Leseweg der Pflege-Seite (FA-17, ADR 0041): alle nicht archivierten Zonen mit ihren Orten, wie gespeichert —
// auch mit fehlenden Werten, damit der Inhaber sie sieht und nachtraegt. Die Pflege-Hinweise der Orte kommen aus
// derselben Lesung wie die Orte der Annahme (`listDeliveryPlaces`), damit Seite und Annahme dasselbe sagen. Eine
// Zone, die ihre Lese-Form verletzt, faellt einzeln als `invalid_zone` heraus; die Seite kippt nicht.

export interface ReadDeliveryZonesOptions {
  // Fuers Log des Aufrufers: je ausgelassener Zone die Feldpfade und Codes, nie die Werte.
  readonly onInvalid?: (zoneId: string, issues: readonly FieldIssue[]) => void;
}

type ZoneRow = {
  id: string;
  name: string;
  delivery_time_minutes: string | number | null;
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
};
type AreaRow = { id: string; zone_id: string; postal_code: string; district: string | null };

function numberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

export async function readDeliveryZones(
  tx: Tx,
  settings: ReadDeliveryZonesOptions = {},
): Promise<DeliveryZonesResponse> {
  const tenant = await readTenantSettings(tx, false);
  const zonesRes = await tx.execute<ZoneRow>(sql`
    select id, name, delivery_time_minutes, delivery_fee_cents, min_order_cents
      from delivery_zones
     where tenant_id = ${TENANT} and archived_at is null
     order by name, id
  `);
  const areasRes = await tx.execute<AreaRow>(sql`
    select a.id, a.zone_id, a.postal_code, a.district
      from delivery_zone_areas a
      join delivery_zones z on z.id = a.zone_id and z.tenant_id = a.tenant_id
     where a.tenant_id = ${TENANT} and a.archived_at is null and z.archived_at is null
     order by a.postal_code, a.district nulls first, a.id
  `);
  const areasByZone = new Map<string, AreaRow[]>();
  for (const area of areasRes.rows) {
    const list = areasByZone.get(area.zone_id) ?? [];
    list.push(area);
    areasByZone.set(area.zone_id, list);
  }

  const zones: OwnerDeliveryZone[] = [];
  const incomplete: OwnerDeliveryZoneIssue[] = [];
  for (const row of zonesRes.rows) {
    const checked = OwnerDeliveryZoneSchema.safeParse({
      id: row.id,
      name: row.name,
      delivery_time_minutes: numberOrNull(row.delivery_time_minutes),
      delivery_fee_cents: numberOrNull(row.delivery_fee_cents),
      min_order_cents: numberOrNull(row.min_order_cents),
      areas: (areasByZone.get(row.id) ?? []).map((a) => ({
        id: a.id,
        postal_code: a.postal_code,
        district: a.district,
      })),
    });
    if (checked.success) {
      zones.push(checked.data);
    } else {
      incomplete.push({ zone_id: row.id, problem: 'invalid_zone' });
      settings.onInvalid?.(row.id, fieldIssuesOf(checked.error));
    }
  }

  const places = await listDeliveryPlaces(tx);
  return {
    zones,
    incomplete: [...incomplete, ...places.incomplete],
    pickup_time_minutes: tenant.pickup_time_minutes,
    delivery_raster_minutes: rasterValues(rasterOf('delivery', tenant)),
    pickup_raster_minutes: rasterValues(rasterOf('pickup', tenant)),
  };
}
