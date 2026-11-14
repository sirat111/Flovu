import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  SetTenantContactInputSchema,
  TENANT_CONTACT_FIELDS,
  TenantContactChangedPayloadSchema,
  TenantIdentitySchema,
  TenantProfileSchema,
  type SetTenantContactInput,
  type TenantContactField,
  type TenantIdentity,
  type TenantProfile,
} from '@fluvo/schemas';
import { assertAffected, TENANT } from './sql-helpers.js';

// Profil des eigenen Restaurants: Name, Zeitzone, Adresse und Telefon (Bon-Fuss). Den Leseweg nutzt spaeter das
// Bon-Layout. Adresse und Telefon setzt der Inhaber (ADR 0019), beim Einrichten auch das Betreiber-Werkzeug mit
// fester Rolle (ADR 0057). Ein Ereignis entsteht nur bei echter Aenderung und nennt die geaenderten Felder, nie ihre
// Werte.

export type SetTenantContactResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' };

type ContactValues = Readonly<Record<TenantContactField, string | null>>;

async function selectProfile(tx: Tx, lock: boolean): Promise<TenantProfile> {
  const res = await tx.execute<Record<string, unknown>>(sql`
    select name, timezone, street_line, postal_code, city, phone
      from tenants where id = ${TENANT}
      ${lock ? sql`for update` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined) throw new Error('Profil: Restaurant im Tenant-Kontext nicht lesbar');
  return TenantProfileSchema.parse(row);
}

// `lock`: sperrt die Zeile bis zum Ende der Transaktion, für Aufrufer, die das Gelesene gleich zurückschreiben.
export async function readTenantProfile(
  tx: Tx,
  options: { readonly lock?: boolean } = {},
): Promise<TenantProfile> {
  return selectProfile(tx, options.lock === true);
}

// Name und Zeitzone des Restaurants der Sitzung, oder `undefined`, wenn es unter dieser ID keines gibt. Für
// Betreiber-Werkzeuge, die eine von Hand eingegebene Tenant-ID prüfen, bevor sie schreiben: Anders als im Betrieb
// ist ein fehlendes Restaurant dort ein erwartbarer Fall. Liest keine Kontaktfelder.
export async function findTenantIdentity(tx: Tx): Promise<TenantIdentity | undefined> {
  const res = await tx.execute<Record<string, unknown>>(sql`
    select name, timezone from tenants where id = ${TENANT}
  `);
  const row = res.rows[0];
  return row === undefined ? undefined : TenantIdentitySchema.parse(row);
}

export async function setTenantContact(
  tx: Tx,
  input: SetTenantContactInput,
): Promise<SetTenantContactResult> {
  const parsed = SetTenantContactInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  const before: ContactValues = await selectProfile(tx, true);
  const fields = TENANT_CONTACT_FIELDS.filter((field) => before[field] !== data[field]);
  if (fields.length === 0) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update tenants
       set street_line = ${data.street_line}, postal_code = ${data.postal_code},
           city = ${data.city}, phone = ${data.phone}
     where id = ${TENANT}
  `);
  assertAffected(upd, 'Profil trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  await appendOrderEvent(tx, {
    type: 'tenant.contact_changed',
    actor: data.actor,
    payload: TenantContactChangedPayloadSchema.parse({ fields }),
  });
  return { ok: true, changed: true };
}
