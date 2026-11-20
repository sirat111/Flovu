import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  RETENTION_SETTING_FIELDS,
  RetentionSettingsSchema,
  SetRetentionSettingsInputSchema,
  TenantRetentionChangedPayloadSchema,
  type RetentionSettings,
  type SetRetentionSettingsInput,
} from '@fluvo/schemas';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Loeschfristen des eigenen Restaurants (ADR 0066, Entscheidung vom 2026-11-19 und „Loeschfrist im Inhaber-Bereich"): zwei
// Monatszahlen, die nur der Inhaber aendert. Ein Ereignis entsteht nur bei echter Aenderung und nennt je geaenderter
// Frist alte und neue Monate. Was die Frist ausloest, steht nicht hier, sondern in der Durchsicht (`retention-pass.ts`).

export type SetRetentionSettingsResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' };

type SettingsRow = {
  customer_entry_months: number;
  order_customer_data_months: number;
};

// `lock`: sperrt die Zeile bis zum Ende der Transaktion, fuer Aufrufer, die das Gelesene gleich zurueckschreiben. Ohne
// Schluesselsperre: Neue Bestellungen und Ereignisse, die auf das Restaurant verweisen, warten nicht.
async function selectSettings(tx: Tx, lock: boolean): Promise<RetentionSettings> {
  const res = await tx.execute<SettingsRow>(sql`
    select customer_entry_retention_months as customer_entry_months,
           order_customer_data_retention_months as order_customer_data_months
      from tenants where id = ${TENANT}
      ${lock ? sql`for no key update` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant des Kontexts existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined)
    throw new Error('Loeschfristen: Restaurant im Tenant-Kontext nicht lesbar');
  return RetentionSettingsSchema.parse(row);
}

export async function readRetentionSettings(tx: Tx): Promise<RetentionSettings> {
  return selectSettings(tx, false);
}

export async function setRetentionSettings(
  tx: Tx,
  input: SetRetentionSettingsInput,
): Promise<SetRetentionSettingsResult> {
  const parsed = SetRetentionSettingsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  const before = await selectSettings(tx, true);
  const changed = RETENTION_SETTING_FIELDS.filter((field) => before[field] !== data[field]);
  if (changed.length === 0) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update tenants
       set customer_entry_retention_months = ${data.customer_entry_months},
           order_customer_data_retention_months = ${data.order_customer_data_months}
     where id = ${TENANT}
  `);
  assertAffected(upd, 'Loeschfristen trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  const payload = TenantRetentionChangedPayloadSchema.parse(
    Object.fromEntries(changed.map((field) => [field, { from: before[field], to: data[field] }])),
  );
  const event = await appendOrderEvent(tx, {
    type: 'tenant.retention_changed',
    actor: data.actor,
    payload,
  });
  assertRecorded(
    event,
    'setRetentionSettings: tenant.retention_changed wurde nicht neu aufgezeichnet',
  );
  return { ok: true, changed: true };
}
