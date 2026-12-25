import { sql, type Tx } from '@fluvo/db';
import { AreaCodeSchema, phoneKeyOf, type PhoneKeyRule } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Wie dieses Restaurant Rufnummern schluesselt (ADR 0066 Abschnitt 2, Nachtrag 2026-12-11 zu E16 und Q104): Merken,
// Suche am Tablet und fuer die KI, Auskunft und Loeschung lesen die Regel hier und bilden den Schluessel damit, sonst
// faenden sie nicht dieselbe Nummer. Dazu der Schluessel der eigenen Nummer des Restaurants (Telefon der Stammdaten):
// Sie zaehlt fuer Merken und Suche als „keine Nummer", denn bei einer Rufumleitung kann sie als Anrufer-Nummer ankommen.
// Auskunft und Loeschung schliessen sie nicht aus. Nur lesen.

export interface TenantPhoneKeys {
  readonly rule: PhoneKeyRule;
  // Schluessel der eigenen Nummer, `null` ohne Telefon in den Stammdaten.
  readonly ownKey: string | null;
}

type TenantPhoneRow = { area_code: string | null; phone: string | null };

// `lock`: fuer Wege, die mit dem Schluessel schreiben oder loeschen. Die Lesesperre (`for share`) laesst gleichzeitige
// Bestellungen zu, wartet aber auf ein laufendes `setTenantAreaCode` (`for no key update`) — sonst schriebe eine
// Bestellung waehrend des Umstellens noch einen Schluessel nach alter Regel, oder ein Loeschweg suchte nach ihr.
export async function readTenantPhoneKeys(
  tx: Tx,
  options: { readonly lock?: boolean } = {},
): Promise<TenantPhoneKeys> {
  const res = await tx.execute<TenantPhoneRow>(sql`
    select area_code, phone from tenants where id = ${TENANT}
      ${options.lock === true ? sql`for share` : sql.empty()}
  `);
  const row = res.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined)
    throw new Error('Rufnummern-Regel: Restaurant im Tenant-Kontext nicht lesbar');
  const areaCode = row.area_code === null ? null : AreaCodeSchema.parse(row.area_code);
  return keysWith(areaCode, row.phone);
}

export function keysWith(areaCode: string | null, phone: string | null): TenantPhoneKeys {
  const rule: PhoneKeyRule = { areaCode };
  return { rule, ownKey: phone === null ? null : phoneKeyOf(phone, rule) };
}

function isOwnKey(key: string | null, keys: TenantPhoneKeys): boolean {
  return key !== null && key === keys.ownKey;
}

// Der Schluessel fuer Merken und Suche aus einem schon gebildeten Schluessel: `null` fuer die eigene Nummer.
export function rememberableKey(key: string | null, keys: TenantPhoneKeys): string | null {
  return isOwnKey(key, keys) ? null : key;
}

// Der Schluessel fuer Merken und Suche: `null` auch fuer die eigene Nummer des Restaurants.
export function customerKeyOf(phone: string, keys: TenantPhoneKeys): string | null {
  return rememberableKey(phoneKeyOf(phone, keys.rule), keys);
}

export function isOwnNumber(phone: string, keys: TenantPhoneKeys): boolean {
  return isOwnKey(phoneKeyOf(phone, keys.rule), keys);
}

// Ob eine uebermittelte Nummer die des Restaurants selbst ist und deshalb zu keinem Gast gehoert (Q104).
export async function isRestaurantPhone(tx: Tx, phone: string): Promise<boolean> {
  return isOwnNumber(phone, await readTenantPhoneKeys(tx));
}
