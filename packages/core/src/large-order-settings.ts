import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  LARGE_ORDER_SETTING_FIELDS,
  LargeOrderSettingsSchema,
  SetLargeOrderSettingsInputSchema,
  TenantLargeOrderChangedPayloadSchema,
  type LargeOrderSettings,
  type SetLargeOrderSettingsInput,
} from '@fluvo/schemas';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Grossbestellung am Telefon des eigenen Restaurants (FA-01 9b): Grenze in Artikeln und Vorlauf in Stunden, die nur der
// Inhaber aendert. Ein Ereignis entsteht nur bei echter Aenderung und nennt je geaendertem Wert alt und neu.

export type SetLargeOrderSettingsResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' };

// `lock`: sperrt die Zeile bis zum Ende der Transaktion, fuer Aufrufer, die das Gelesene gleich zurueckschreiben. Ohne
// Schluesselsperre: Neue Bestellungen und Ereignisse, die auf das Restaurant verweisen, warten nicht.
async function selectSettings(tx: Tx, lock: boolean): Promise<LargeOrderSettings> {
  const res = await tx.execute<{ threshold_items: number; lead_hours: number }>(sql`
    select large_order_threshold_items as threshold_items, large_order_lead_hours as lead_hours
      from tenants where id = ${TENANT}
      ${lock ? sql`for no key update` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant des Kontexts existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined) {
    throw new Error('Grossbestellung: Restaurant im Tenant-Kontext nicht lesbar');
  }
  return LargeOrderSettingsSchema.parse(row);
}

export async function readLargeOrderSettings(tx: Tx): Promise<LargeOrderSettings> {
  return selectSettings(tx, false);
}

export async function setLargeOrderSettings(
  tx: Tx,
  input: SetLargeOrderSettingsInput,
): Promise<SetLargeOrderSettingsResult> {
  const parsed = SetLargeOrderSettingsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  const before = await selectSettings(tx, true);
  const changed = LARGE_ORDER_SETTING_FIELDS.filter((field) => before[field] !== data[field]);
  if (changed.length === 0) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update tenants
       set large_order_threshold_items = ${data.threshold_items},
           large_order_lead_hours = ${data.lead_hours}
     where id = ${TENANT}
  `);
  assertAffected(upd, 'Grossbestellung trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  const event = await appendOrderEvent(tx, {
    type: 'tenant.large_order_changed',
    actor: data.actor,
    payload: TenantLargeOrderChangedPayloadSchema.parse(
      Object.fromEntries(changed.map((field) => [field, { from: before[field], to: data[field] }])),
    ),
  });
  assertRecorded(
    event,
    'setLargeOrderSettings: tenant.large_order_changed wurde nicht neu aufgezeichnet',
  );
  return { ok: true, changed: true };
}
