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
import { zonePostalCodeNorm } from './street-suggestions.js';

// Leseweg der Pflege-Seite (FA-17, ADR 0041, ADR 0053): alle nicht archivierten Zonen mit ihrer PLZ, wie gespeichert —
// auch mit fehlenden Werten oder ohne PLZ, damit der Inhaber sie sieht und nachtraegt. Die Pflege-Hinweise kommen aus
// derselben Lesung wie die Orte der Annahme (`listDeliveryPlaces`), damit Seite und Annahme dasselbe sagen. Eine
// Zone, die ihre Lese-Form verletzt, faellt einzeln als `invalid_zone` heraus; die Seite kippt nicht.

export interface ReadDeliveryZonesOptions {
  // Fuers Log des Aufrufers: je ausgelassener Zone die Feldpfade und Codes, nie die Werte.
  readonly onInvalid?: (zoneId: string, issues: readonly FieldIssue[]) => void;
}

type ZoneRow = {
  id: string;
  name: string;
  postal_code: string | null;
  delivery_time_minutes: string | number | null;
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
  has_streets: boolean;
};

function numberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

export async function readDeliveryZones(
  tx: Tx,
  settings: ReadDeliveryZonesOptions = {},
): Promise<DeliveryZonesResponse> {
  const tenant = await readTenantSettings(tx, false);
  // `exists` je Zone ueber den Index von `streets` mit der PLZ vorn: eine Indexsuche je Zone, keine
  // Strassennamen. Dieselbe PLZ-Normalform wie die Strassensuche, damit Hinweis und Vorschlaege uebereinstimmen.
  const zonesRes = await tx.execute<ZoneRow>(sql`
    select z.id, z.name, z.postal_code, z.delivery_time_minutes, z.delivery_fee_cents, z.min_order_cents,
           (z.postal_code is not null
             and exists (select 1 from streets s where s.postal_code_norm = ${zonePostalCodeNorm(sql`z.postal_code`)}))
             as has_streets
      from delivery_zones z
     where z.tenant_id = ${TENANT} and z.archived_at is null
     order by z.name, z.id
  `);

  const zones: OwnerDeliveryZone[] = [];
  const incomplete: OwnerDeliveryZoneIssue[] = [];
  for (const row of zonesRes.rows) {
    const checked = OwnerDeliveryZoneSchema.safeParse({
      id: row.id,
      name: row.name,
      postal_code: row.postal_code,
      delivery_time_minutes: numberOrNull(row.delivery_time_minutes),
      delivery_fee_cents: numberOrNull(row.delivery_fee_cents),
      min_order_cents: numberOrNull(row.min_order_cents),
      has_streets: row.has_streets,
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
