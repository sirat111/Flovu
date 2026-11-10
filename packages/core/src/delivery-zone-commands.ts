import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ArchiveDeliveryZoneInputSchema,
  CreateDeliveryZoneInputSchema,
  normalizeDistrict,
  normalizePostalCode,
  SetPickupTimeInputSchema,
  UpdateDeliveryZoneInputSchema,
  type ArchiveDeliveryZoneInput,
  type CreateDeliveryZoneInput,
  type SetPickupTimeInput,
  type UpdateDeliveryZoneInput,
  type UserRole,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { isOnRaster, rasterOf, type TimeRasterSettings } from './order-time.js';
import { assertAffected, isUniqueViolation, TENANT } from './sql-helpers.js';

// Pflege der Lieferzonen und der Abholzeit, nur fuer den Inhaber (FA-17 1b, Q47, ADR 0053). Eine Zone ist ein
// benannter Ortsteil mit genau einer PLZ. Die Regeln, die sonst erst beim Kunden als Ablehnung auffielen, gelten hier
// beim Schreiben: Eine Zone hat PLZ, Gebuehr und Mindestbestellwert, ihr Name ist unter den aktiven Zonen des
// Restaurants eindeutig (verglichen wie die Zuordnung einer Adresse), Lieferzeit und Abholzeit liegen auf dem Raster
// des Restaurants. Mehrere Zonen duerfen dieselbe PLZ haben. Annahme und KI lesen dieselben Tabellen
// (`resolveDeliveryTerms`, `listDeliveryPlaces`) und rechnen damit ab der naechsten Lesung. Ein Ereignis entsteht nur
// bei echter Aenderung und traegt IDs, PLZ, Cent und Minuten — nie den Namen (er steht in den Stammdaten). Entfernen
// heisst archivieren: fluvo_app loescht nie, Bestellungen verweisen auf ihre Zone und behalten ihre Werte, und der
// Name wird frei.

// Name des normalisierten Unique-Index aus Migration 0028: zweites Netz hinter der Pruefung im Kern.
const NAME_UNIQUE_INDEX = 'delivery_zones_tenant_name_uq';

const ZONE_INVARIANT_MESSAGE =
  'Zonenänderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

type Rejection<E extends string> = { readonly ok: false; readonly error: E };
// Die Ablehnung nennt nur die Zone, die den Namen hat, nie den Namen selbst.
type NameTaken = { readonly ok: false; readonly error: 'name_taken'; readonly zone_id: string };

export type CreateDeliveryZoneResult =
  | { readonly ok: true; readonly zoneId: string }
  | Rejection<'forbidden' | 'invalid_input' | 'off_raster'>
  | NameTaken;

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type UpdateDeliveryZoneResult =
  | { readonly ok: true; readonly changed: boolean }
  | Rejection<'forbidden' | 'not_found' | 'invalid_input' | 'off_raster' | 'values_missing'>
  | NameTaken;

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

// Welche andere aktive Zone traegt diesen Namen schon? Erst nach der Regel des Kerns (dieselbe Vergleichsform wie die
// Zuordnung einer Adresse), dann nach der Regel des Unique-Index, falls beide an einem Sonderfall auseinanderfallen.
// `except` ist die Zone, die sich gerade umbenennt.
async function holderOfName(tx: Tx, name: string, except: string | null): Promise<string | null> {
  const res = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from delivery_zones
     where tenant_id = ${TENANT} and archived_at is null
     order by id
  `);
  const key = normalizeDistrict(name);
  const hit = res.rows.find((row) => row.id !== except && normalizeDistrict(row.name) === key);
  if (hit !== undefined) return hit.id;
  const db = await tx.execute<{ id: string }>(sql`
    select id from delivery_zones
     where tenant_id = ${TENANT} and archived_at is null
       and lower(trim(name)) = lower(trim(${name}))
       ${except === null ? sql.empty() : sql`and id <> ${except}`}
     limit 1
  `);
  return db.rows[0]?.id ?? null;
}

// Schreibt in einem SAVEPOINT: Trifft eine gleichzeitig angelegte oder umbenannte Zone den Unique-Index, bleibt die
// aeussere Transaktion benutzbar, und die Ablehnung nennt die Zone, die den Namen jetzt hat.
async function writeUnlessNameTaken(
  tx: Tx,
  name: string,
  except: string | null,
  write: (sp: Tx) => Promise<void>,
): Promise<NameTaken | null> {
  try {
    await tx.transaction(write);
    return null;
  } catch (error) {
    if (!isUniqueViolation(error, NAME_UNIQUE_INDEX)) throw error;
    const holder = await holderOfName(tx, name, except);
    // Der Index hat abgelehnt, also hat eine andere Zone den Namen; findet ihn keine Regel, ist das unerwartet.
    if (holder === null) throw error;
    return { ok: false, error: 'name_taken', zone_id: holder };
  }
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

  if (!(await deliveryTimeOnRaster(tx, data.delivery_time_minutes))) {
    return { ok: false, error: 'off_raster' };
  }
  const holder = await holderOfName(tx, data.name, null);
  if (holder !== null) return { ok: false, error: 'name_taken', zone_id: holder };

  const zoneId = deps.newId();
  const taken = await writeUnlessNameTaken(tx, data.name, null, async (sp) => {
    await sp.execute(sql`
      insert into delivery_zones
        (id, tenant_id, name, postal_code, delivery_time_minutes, delivery_fee_cents, min_order_cents)
      values (${zoneId}, ${TENANT}, ${data.name}, ${data.postal_code}, ${data.delivery_time_minutes},
              ${data.delivery_fee_cents}, ${data.min_order_cents})
    `);
  });
  if (taken !== null) return taken;

  await appendOrderEvent(tx, {
    type: 'delivery_zone.created',
    actor: data.actor,
    payload: {
      zone_id: zoneId,
      postal_code: data.postal_code,
      delivery_time_minutes: data.delivery_time_minutes,
      delivery_fee_cents: data.delivery_fee_cents,
      min_order_cents: data.min_order_cents,
    },
  });
  return { ok: true, zoneId };
}

type LockedZone = {
  readonly name: string;
  readonly postal_code: string | null;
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
    select name, postal_code, delivery_time_minutes, delivery_fee_cents, min_order_cents, archived_at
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
  // Dieselbe PLZ in anderer Schreibweise ist keine Aenderung (verglichen wie die Zuordnung); es bleibt die alte.
  const newPostal =
    data.postal_code !== undefined &&
    (current.postal_code === null ||
      normalizePostalCode(data.postal_code) !== normalizePostalCode(current.postal_code))
      ? data.postal_code
      : null;
  const to = {
    name: data.name ?? current.name,
    postal: newPostal ?? current.postal_code,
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
  if (
    !nameChanged &&
    newPostal === null &&
    to.time === from.time &&
    to.fee === from.fee &&
    to.min === from.min
  ) {
    return { ok: true, changed: false };
  }
  if (nameChanged) {
    const holder = await holderOfName(tx, to.name, data.zone_id);
    if (holder !== null) return { ok: false, error: 'name_taken', zone_id: holder };
  }

  const taken = await writeUnlessNameTaken(tx, to.name, data.zone_id, async (sp) => {
    const upd = await sp.execute(sql`
      update delivery_zones
         set name = ${to.name}, postal_code = ${to.postal}, delivery_time_minutes = ${to.time},
             delivery_fee_cents = ${to.fee}, min_order_cents = ${to.min}
       where id = ${data.zone_id} and archived_at is null
    `);
    assertAffected(upd, ZONE_INVARIANT_MESSAGE);
  });
  if (taken !== null) return taken;

  await appendOrderEvent(tx, {
    type: 'delivery_zone.updated',
    actor: data.actor,
    payload: {
      zone_id: data.zone_id,
      name_changed: nameChanged,
      ...(newPostal === null
        ? {}
        : { postal_code_from: current.postal_code, postal_code_to: newPostal }),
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

  const upd = await tx.execute(sql`
    update delivery_zones set archived_at = ${deps.now()}
     where id = ${data.zone_id} and archived_at is null
  `);
  assertAffected(upd, ZONE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'delivery_zone.archived',
    actor: data.actor,
    payload: { zone_id: data.zone_id },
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
