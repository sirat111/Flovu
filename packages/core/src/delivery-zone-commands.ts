import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AddDeliveryZoneAreaInputSchema,
  ArchiveDeliveryZoneInputSchema,
  CreateDeliveryZoneInputSchema,
  normalizeDistrict,
  normalizePostalCode,
  RemoveDeliveryZoneAreaInputSchema,
  SetPickupTimeInputSchema,
  UpdateDeliveryZoneInputSchema,
  type AddDeliveryZoneAreaInput,
  type ArchiveDeliveryZoneInput,
  type CreateDeliveryZoneInput,
  type DeliveryZoneAreaEventPayload,
  type RemoveDeliveryZoneAreaInput,
  type SetPickupTimeInput,
  type UpdateDeliveryZoneInput,
  type UserRole,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { isOnRaster, rasterOf, type TimeRasterSettings } from './order-time.js';
import { assertAffected, isUniqueViolation, rowCountOf, TENANT } from './sql-helpers.js';

// Pflege der Lieferzonen und der Abholzeit, nur fuer den Inhaber (FA-17 1b, Q47). Die Regeln, die sonst erst beim
// Kunden als Ablehnung auffielen, gelten hier beim Schreiben: Eine Zone hat Gebuehr und Mindestbestellwert, ein Ort
// (PLZ plus Ortsteil) gehoert hoechstens einer Zone, Lieferzeit und Abholzeit liegen auf dem Raster des Restaurants.
// Annahme und KI lesen dieselben Tabellen (`resolveDeliveryTerms`, `listDeliveryPlaces`) und rechnen damit ab der
// naechsten Lesung. Ein Ereignis entsteht nur bei echter Aenderung und traegt nur IDs, Cent und Minuten — nie Namen
// oder Orte. Entfernen heisst archivieren, fuer Zonen wie fuer Orte: fluvo_app loescht nie. Bestellungen verweisen auf
// ihre Zone und behalten ihre Werte; die Orte einer archivierten Zone werden mit archiviert, damit keine Adresse mehr
// dorthin faellt. Jeder Leseweg liest nur nicht archivierte Orte, und der Unique-Index gilt nur fuer sie, damit ein
// entfernter Ort wieder angelegt werden kann.

// Name des normalisierten Unique-Index aus Migration 0003: zweites Netz hinter der Pruefung im Kern.
const AREA_UNIQUE_INDEX = 'delivery_zone_areas_tenant_postal_district_uq';

const ZONE_INVARIANT_MESSAGE =
  'Zonenänderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

type Rejection<E extends string> = { readonly ok: false; readonly error: E };
type AreaTaken = {
  readonly ok: false;
  readonly error: 'area_taken';
  readonly zone_id: string;
  readonly area_index?: number;
};

export type CreateDeliveryZoneResult =
  | { readonly ok: true; readonly zoneId: string }
  | Rejection<'forbidden' | 'invalid_input' | 'off_raster'>
  | AreaTaken;

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type UpdateDeliveryZoneResult =
  | { readonly ok: true; readonly changed: boolean }
  | Rejection<'forbidden' | 'not_found' | 'invalid_input' | 'off_raster' | 'values_missing'>;

export type AddDeliveryZoneAreaResult =
  | { readonly ok: true; readonly areaId: string }
  | Rejection<'forbidden' | 'not_found' | 'invalid_input'>
  | AreaTaken;

export type DeliveryZoneCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | Rejection<'forbidden' | 'not_found' | 'invalid_input'>;

export type SetPickupTimeResult =
  | { readonly ok: true; readonly changed: boolean }
  | Rejection<'forbidden' | 'invalid_input' | 'off_raster'>;

// Zonen und Abholzeit pflegt nur der Inhaber (FA-17, B11). Die Tagesaenderung der Annahme ist ein eigener Befehl.
function mayMaintain(role: UserRole): boolean {
  return role === 'owner';
}

type Place = { readonly postal_code: string; readonly district?: string | null | undefined };

// Dieselbe Vergleichsform wie die Zuordnung einer Adresse (`resolveDeliveryZone`).
function placeKey(place: Place): string {
  return `${normalizePostalCode(place.postal_code)}\u0000${normalizeDistrict(place.district) ?? ''}`;
}

type TenantSettings = TimeRasterSettings & { readonly pickup_time_minutes: number };

// Raster und Abholzeit des Restaurants; mit `lock` gesperrt fuer das Umstellen der Abholzeit.
export async function readTenantSettings(tx: Tx, lock: boolean): Promise<TenantSettings> {
  const res = await tx.execute<{
    delivery_time_step_minutes: string | number;
    delivery_time_max_minutes: string | number;
    pickup_time_step_minutes: string | number;
    pickup_time_max_minutes: string | number;
    pickup_time_minutes: string | number;
  }>(sql`
    select delivery_time_step_minutes, delivery_time_max_minutes, pickup_time_step_minutes,
           pickup_time_max_minutes, pickup_time_minutes
      from tenants where id = ${TENANT}
      ${lock ? sql`for update` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined) throw new Error('Lieferzonen: Restaurant im Tenant-Kontext nicht lesbar');
  return {
    delivery_time_step_minutes: Number(row.delivery_time_step_minutes),
    delivery_time_max_minutes: Number(row.delivery_time_max_minutes),
    pickup_time_step_minutes: Number(row.pickup_time_step_minutes),
    pickup_time_max_minutes: Number(row.pickup_time_max_minutes),
    pickup_time_minutes: Number(row.pickup_time_minutes),
  };
}

async function deliveryTimeOnRaster(tx: Tx, minutes: number | null): Promise<boolean> {
  if (minutes === null) return true;
  return isOnRaster(rasterOf('delivery', await readTenantSettings(tx, false)), minutes);
}

// Welche Zone hat diesen Ort schon? Erst nach der Regel des Kerns, dann nach der Regel des Unique-Index, falls
// beide an einem Sonderfall auseinanderfallen. Archivierte Orte zaehlen nicht (auch die einer archivierten Zone).
async function holderOf(tx: Tx, place: Place): Promise<string | null> {
  const res = await tx.execute<{ zone_id: string; postal_code: string; district: string | null }>(
    sql`select zone_id, postal_code, district from delivery_zone_areas where archived_at is null`,
  );
  const key = placeKey(place);
  const hit = res.rows.find((row) => placeKey(row) === key);
  if (hit !== undefined) return hit.zone_id;
  const district = place.district ?? null;
  const db = await tx.execute<{ zone_id: string }>(sql`
    select zone_id from delivery_zone_areas
     where replace(postal_code, ' ', '') = replace(${place.postal_code}, ' ', '')
       and lower(trim(coalesce(district, ''))) = lower(trim(coalesce(${district}::text, '')))
       and archived_at is null
     limit 1
  `);
  return db.rows[0]?.zone_id ?? null;
}

async function insertArea(tx: Tx, areaId: string, zoneId: string, place: Place): Promise<void> {
  await tx.execute(sql`
    insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code, district)
    values (${areaId}, ${TENANT}, ${zoneId}, ${place.postal_code}, ${place.district ?? null})
  `);
}

// Das Protokoll macht einen Ort erkennbar, auch nachdem er entfernt ist: PLZ und Ortsteil wie gespeichert, ein
// leerer Ortsteil als ganze PLZ. Keine Strasse, keine Person.
function areaPayload(zoneId: string, areaId: string, place: Place): DeliveryZoneAreaEventPayload {
  const district = place.district ?? null;
  return {
    zone_id: zoneId,
    area_id: areaId,
    postal_code: place.postal_code,
    district: district === null || district.trim() === '' ? null : district,
  };
}

export async function createDeliveryZone(
  tx: Tx,
  input: CreateDeliveryZoneInput,
  deps: IdSource,
): Promise<CreateDeliveryZoneResult> {
  const parsed = CreateDeliveryZoneInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintain(data.role)) return { ok: false, error: 'forbidden' };

  // Derselbe Ort zweimal in der neuen Zone ist ein Eingabefehler; die Seite verhindert ihn schon.
  const keys = data.areas.map(placeKey);
  if (new Set(keys).size !== keys.length) return { ok: false, error: 'invalid_input' };
  if (!(await deliveryTimeOnRaster(tx, data.delivery_time_minutes))) {
    return { ok: false, error: 'off_raster' };
  }

  const firstTaken = async (): Promise<AreaTaken | null> => {
    for (const [index, area] of data.areas.entries()) {
      const holder = await holderOf(tx, area);
      if (holder !== null) {
        return { ok: false, error: 'area_taken', zone_id: holder, area_index: index };
      }
    }
    return null;
  };
  const taken = await firstTaken();
  if (taken !== null) return taken;

  const zoneId = deps.newId();
  const areaIds = data.areas.map(() => deps.newId());
  // Zone und Orte entstehen zusammen oder gar nicht: Trifft ein gleichzeitig angelegter Ort den Unique-Index,
  // rollt der SAVEPOINT beides zurueck, und die aeussere Transaktion bleibt benutzbar.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into delivery_zones
          (id, tenant_id, name, delivery_time_minutes, delivery_fee_cents, min_order_cents)
        values (${zoneId}, ${TENANT}, ${data.name}, ${data.delivery_time_minutes},
                ${data.delivery_fee_cents}, ${data.min_order_cents})
      `);
      for (const [index, area] of data.areas.entries()) {
        await insertArea(sp, areaIds[index] ?? deps.newId(), zoneId, area);
      }
    });
  } catch (error) {
    if (!isUniqueViolation(error, AREA_UNIQUE_INDEX)) throw error;
    const late = await firstTaken();
    // Der Index hat abgelehnt, also hat eine andere Zone den Ort; findet ihn keine Regel, ist das unerwartet.
    if (late === null) throw error;
    return late;
  }

  await appendOrderEvent(tx, {
    type: 'delivery_zone.created',
    actor: data.actor,
    payload: {
      zone_id: zoneId,
      area_ids: areaIds,
      delivery_time_minutes: data.delivery_time_minutes,
      delivery_fee_cents: data.delivery_fee_cents,
      min_order_cents: data.min_order_cents,
    },
  });
  return { ok: true, zoneId };
}

type LockedZone = {
  readonly name: string;
  readonly delivery_time_minutes: string | number | null;
  readonly delivery_fee_cents: string | number | null;
  readonly min_order_cents: string | number | null;
  // Je nach Treiber Date oder Text; gelesen wird nur, ob gesetzt.
  readonly archived_at: Date | string | null;
};

// `undefined` = keine Zone des eigenen Tenants. Die Bedingung bindet zusaetzlich an den Tenant, falls eine Policy
// ausfiele.
async function lockZone(tx: Tx, zoneId: string): Promise<LockedZone | undefined> {
  const res = await tx.execute<LockedZone>(sql`
    select name, delivery_time_minutes, delivery_fee_cents, min_order_cents, archived_at
      from delivery_zones
     where id = ${zoneId} and tenant_id = ${TENANT}
       for update
  `);
  return res.rows[0];
}

function numberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

export async function updateDeliveryZone(
  tx: Tx,
  input: UpdateDeliveryZoneInput,
  _deps: Clock,
): Promise<UpdateDeliveryZoneResult> {
  const parsed = UpdateDeliveryZoneInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintain(data.role)) return { ok: false, error: 'forbidden' };

  const current = await lockZone(tx, data.zone_id);
  if (current === undefined || current.archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }

  const from = {
    time: numberOrNull(current.delivery_time_minutes),
    fee: numberOrNull(current.delivery_fee_cents),
    min: numberOrNull(current.min_order_cents),
  };
  const to = {
    name: data.name ?? current.name,
    time: data.delivery_time_minutes === undefined ? from.time : data.delivery_time_minutes,
    fee: data.delivery_fee_cents ?? from.fee,
    min: data.min_order_cents ?? from.min,
  };
  // Nur ein neuer Wert muss aufs Raster; ein alter bleibt stehen, bis jemand ihn aendert.
  if (to.time !== from.time && !(await deliveryTimeOnRaster(tx, to.time))) {
    return { ok: false, error: 'off_raster' };
  }
  // Eine Zone ohne Gebuehr oder Mindestwert liefert nicht (`delivery_unavailable`); so bleibt keine zurueck.
  if (to.fee === null || to.min === null) return { ok: false, error: 'values_missing' };

  const nameChanged = to.name !== current.name;
  if (!nameChanged && to.time === from.time && to.fee === from.fee && to.min === from.min) {
    return { ok: true, changed: false };
  }

  const upd = await tx.execute(sql`
    update delivery_zones
       set name = ${to.name}, delivery_time_minutes = ${to.time},
           delivery_fee_cents = ${to.fee}, min_order_cents = ${to.min}
     where id = ${data.zone_id} and archived_at is null
  `);
  assertAffected(upd, ZONE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'delivery_zone.updated',
    actor: data.actor,
    payload: {
      zone_id: data.zone_id,
      name_changed: nameChanged,
      delivery_time_from: from.time,
      delivery_time_to: to.time,
      delivery_fee_from: from.fee,
      delivery_fee_to: to.fee,
      min_order_from: from.min,
      min_order_to: to.min,
    },
  });
  return { ok: true, changed: true };
}

export async function addDeliveryZoneArea(
  tx: Tx,
  input: AddDeliveryZoneAreaInput,
  deps: IdSource,
): Promise<AddDeliveryZoneAreaResult> {
  const parsed = AddDeliveryZoneAreaInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintain(data.role)) return { ok: false, error: 'forbidden' };

  // Sperrt die Zone: Entfernen wartet, und ein Ort kommt nie an eine archivierte Zone.
  const zone = await lockZone(tx, data.zone_id);
  if (zone === undefined || zone.archived_at !== null) return { ok: false, error: 'not_found' };

  const holder = await holderOf(tx, data);
  if (holder !== null) return { ok: false, error: 'area_taken', zone_id: holder };

  const areaId = deps.newId();
  try {
    await tx.transaction(async (sp) => {
      await insertArea(sp, areaId, data.zone_id, data);
    });
  } catch (error) {
    if (!isUniqueViolation(error, AREA_UNIQUE_INDEX)) throw error;
    const late = await holderOf(tx, data);
    if (late === null) throw error;
    return { ok: false, error: 'area_taken', zone_id: late };
  }

  await appendOrderEvent(tx, {
    type: 'delivery_zone.area_added',
    actor: data.actor,
    payload: areaPayload(data.zone_id, areaId, data),
  });
  return { ok: true, areaId };
}

// Entfernen archiviert den Ort; er gilt ab sofort nicht mehr und ist fuer jede Zone wieder frei. Ein zweites
// Entfernen findet nichts mehr (`not_found`): Die Seite laedt dann neu und zeigt den Stand.
export async function removeDeliveryZoneArea(
  tx: Tx,
  input: RemoveDeliveryZoneAreaInput,
  deps: Clock,
): Promise<DeliveryZoneCommandResult> {
  const parsed = RemoveDeliveryZoneAreaInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintain(data.role)) return { ok: false, error: 'forbidden' };

  // Sperrt die Zone des Ortes, damit Archivieren und Entfernen sich nicht kreuzen.
  const res = await tx.execute<{
    zone_id: string;
    postal_code: string;
    district: string | null;
  }>(sql`
    select a.zone_id, a.postal_code, a.district
      from delivery_zone_areas a
      join delivery_zones z on z.id = a.zone_id and z.tenant_id = a.tenant_id
     where a.id = ${data.area_id} and a.tenant_id = ${TENANT} and a.archived_at is null
       for update of z
  `);
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };

  const upd = await tx.execute(sql`
    update delivery_zone_areas set archived_at = ${deps.now()}
     where id = ${data.area_id} and archived_at is null
  `);
  // Ein gleichzeitiges Entfernen war schneller.
  if (rowCountOf(upd) === 0) return { ok: false, error: 'not_found' };
  await appendOrderEvent(tx, {
    type: 'delivery_zone.area_removed',
    actor: data.actor,
    payload: areaPayload(row.zone_id, data.area_id, row),
  });
  return { ok: true, changed: true };
}

export async function archiveDeliveryZone(
  tx: Tx,
  input: ArchiveDeliveryZoneInput,
  deps: Clock,
): Promise<DeliveryZoneCommandResult> {
  const parsed = ArchiveDeliveryZoneInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintain(data.role)) return { ok: false, error: 'forbidden' };

  const zone = await lockZone(tx, data.zone_id);
  if (zone === undefined) return { ok: false, error: 'not_found' };
  if (zone.archived_at !== null) return { ok: true, changed: false };

  const removed = await tx.execute<{ id: string }>(sql`
    update delivery_zone_areas set archived_at = ${deps.now()}
     where zone_id = ${data.zone_id} and archived_at is null
    returning id
  `);
  const upd = await tx.execute(sql`
    update delivery_zones set archived_at = ${deps.now()}
     where id = ${data.zone_id} and archived_at is null
  `);
  assertAffected(upd, ZONE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'delivery_zone.archived',
    actor: data.actor,
    payload: { zone_id: data.zone_id, area_ids: removed.rows.map((r) => r.id) },
  });
  return { ok: true, changed: true };
}

// Der Abhol-Zeitwert des Restaurants (FA-17 Schritt 3), dauerhaft. Liegt er nicht auf dem Abhol-Raster, waehlt die
// Annahme ihn nie vor (`preselected_minutes`); deshalb wird er hier abgelehnt.
export async function setPickupTime(
  tx: Tx,
  input: SetPickupTimeInput,
): Promise<SetPickupTimeResult> {
  const parsed = SetPickupTimeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintain(data.role)) return { ok: false, error: 'forbidden' };

  const settings = await readTenantSettings(tx, true);
  if (!isOnRaster(rasterOf('pickup', settings), data.pickup_time_minutes)) {
    return { ok: false, error: 'off_raster' };
  }
  if (settings.pickup_time_minutes === data.pickup_time_minutes) {
    return { ok: true, changed: false };
  }
  const upd = await tx.execute(sql`
    update tenants set pickup_time_minutes = ${data.pickup_time_minutes} where id = ${TENANT}
  `);
  assertAffected(upd, 'Abholzeit trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  await appendOrderEvent(tx, {
    type: 'pickup_time.changed',
    actor: data.actor,
    payload: { from: settings.pickup_time_minutes, to: data.pickup_time_minutes },
  });
  return { ok: true, changed: true };
}
