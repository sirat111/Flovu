import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  SetWebsiteOrderLimitsInputSchema,
  TenantWebsiteLimitsChangedPayloadSchema,
  WEBSITE_ORDER_LIMIT_FIELDS,
  WebsiteOrderLimitsSchema,
  type SetWebsiteOrderLimitsInput,
  type WebsiteOrderLimits,
} from '@fluvo/schemas';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Grenzen fuer unbezahlte Website-Bestellungen des eigenen Restaurants (ADR 0081 Punkt 6), die nur der Inhaber aendert.
// `createWebsiteOrder` bekommt sie von der aufrufenden Schicht. Ein Ereignis entsteht nur bei echter Aenderung und nennt
// je geaendertem Wert alt und neu.

export type SetWebsiteOrderLimitsResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' };

// `lock`: sperrt die Zeile bis zum Ende der Transaktion, fuer Aufrufer, die das Gelesene gleich zurueckschreiben. Ohne
// Schluesselsperre: Neue Bestellungen und Ereignisse, die auf das Restaurant verweisen, warten nicht.
async function selectLimits(tx: Tx, lock: boolean): Promise<WebsiteOrderLimits> {
  const res = await tx.execute<{
    max_total_cents: number;
    max_open_per_phone: number;
    max_waiting: number;
  }>(sql`
    select website_max_total_cents as max_total_cents,
           website_max_open_per_guest as max_open_per_phone,
           website_max_waiting as max_waiting
      from tenants where id = ${TENANT}
      ${lock ? sql`for no key update` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant des Kontexts existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined) {
    throw new Error('Website-Grenzen: Restaurant im Tenant-Kontext nicht lesbar');
  }
  return WebsiteOrderLimitsSchema.parse(row);
}

export async function readWebsiteOrderLimits(tx: Tx): Promise<WebsiteOrderLimits> {
  return selectLimits(tx, false);
}

export async function setWebsiteOrderLimits(
  tx: Tx,
  input: SetWebsiteOrderLimitsInput,
): Promise<SetWebsiteOrderLimitsResult> {
  const parsed = SetWebsiteOrderLimitsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  const before = await selectLimits(tx, true);
  const changed = WEBSITE_ORDER_LIMIT_FIELDS.filter((field) => before[field] !== data[field]);
  if (changed.length === 0) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update tenants
       set website_max_total_cents = ${data.max_total_cents},
           website_max_open_per_guest = ${data.max_open_per_phone},
           website_max_waiting = ${data.max_waiting}
     where id = ${TENANT}
  `);
  assertAffected(upd, 'Website-Grenzen trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  const event = await appendOrderEvent(tx, {
    type: 'tenant.website_limits_changed',
    actor: data.actor,
    payload: TenantWebsiteLimitsChangedPayloadSchema.parse(
      Object.fromEntries(changed.map((field) => [field, { from: before[field], to: data[field] }])),
    ),
  });
  assertRecorded(
    event,
    'setWebsiteOrderLimits: tenant.website_limits_changed wurde nicht neu aufgezeichnet',
  );
  return { ok: true, changed: true };
}
