import { sql, type Tx } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// Zeitzone und Tagesgrenze des Restaurants aus dem Tenant-Kontext der Transaktion, nie vom Aufrufer: Oeffnungszeiten
// sind Ortszeiten, und der Geschaeftstag (Tagespreis, Kombi) endet an der Tagesgrenze. Liest nur.

// Type-Alias statt interface, damit der Constraint Record<string, unknown> von execute<…> passt.
export type TenantClock = { readonly timezone: string; readonly business_day_cutoff: string };

// Die Spalten von `TenantClock` in `tenants`, fuer eine Abfrage, die weitere Einstellungen in einem Zug mitliest.
export const TENANT_CLOCK_COLUMNS = sql`timezone, business_day_cutoff`;

export async function readTenantClock(tx: Tx): Promise<TenantClock> {
  const res = await tx.execute<TenantClock>(
    sql`select ${TENANT_CLOCK_COLUMNS} from tenants where id = ${TENANT}`,
  );
  const row = res.rows[0];
  if (row === undefined) {
    throw new Error('readTenantClock: Tenant nicht lesbar (kein Tenant-Kontext?)');
  }
  return row;
}
