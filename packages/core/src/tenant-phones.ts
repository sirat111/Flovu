import { sql, type Tx } from '@fluvo/db';
import { AreaCodeSchema, phoneKeyOf } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Hauptnummer, Ortsvorwahl und zweite Nummer zum Durchstellen des Restaurants der Sitzung (Nachtrag ADR 0013). Die
// beiden Nummern muessen verschieden bleiben, sonst stellte die KI auf die Leitung durch, auf der der Anruf gerade
// ankommt. Jeder Befehl, der eine der drei Angaben aendert, liest sie hier unter seiner Zeilensperre und vergleicht mit
// `isSameNumber`. Paketintern, nicht aus index.ts exportiert.

export interface TenantPhones {
  readonly phone: string | null;
  readonly areaCode: string | null;
  readonly transferPhone: string | null;
}

type PhonesRow = { phone: string | null; area_code: string | null; transfer_phone: string | null };

// `lock`: `for no key update` haelt die anderen zwei Befehle an, laesst aber Fremdschluessel-Pruefungen auf `tenants`
// durch (Ereignisse dieses Restaurants). Ohne `lock` liest der Aufrufer unter einer Sperre, die er schon haelt.
export async function readTenantPhones(
  tx: Tx,
  options: { readonly lock?: boolean } = {},
): Promise<TenantPhones> {
  const res = await tx.execute<PhonesRow>(sql`
    select phone, area_code, transfer_phone from tenants where id = ${TENANT}
      ${options.lock === true ? sql`for no key update` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined) throw new Error('Rufnummern: Restaurant im Tenant-Kontext nicht lesbar');
  return {
    phone: row.phone,
    areaCode: row.area_code === null ? null : AreaCodeSchema.parse(row.area_code),
    transferPhone: row.transfer_phone,
  };
}

// Gleich heisst: derselbe Suchschluessel unter der Ortsvorwahl des Restaurants. Fehlt eine Nummer, ist nichts gleich.
export function isSameNumber(a: string | null, b: string | null, areaCode: string | null): boolean {
  if (a === null || b === null) return false;
  const key = phoneKeyOf(a, { areaCode });
  return key !== null && key === phoneKeyOf(b, { areaCode });
}
