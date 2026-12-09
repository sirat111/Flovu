import { sql, type Tx } from '@fluvo/db';
import type { OrderType } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Bei Lieferung und Abholung wird immer ein Name erwartet. Beim Mitnehmen am Tresen wird ueber die
// Bestellnummer aufgerufen, ein Name wird dort nur erwartet, wenn das Restaurant es eingestellt hat
// (FA-05, ADR 0019). Nur Hinweis fuer die Oberflaeche, keine Sperre beim Anlegen (Q62). Verzweigt nie
// am Kanal.
export function expectsContactName(orderType: OrderType, requireNameTakeaway: boolean): boolean {
  switch (orderType) {
    case 'delivery':
    case 'pickup':
      return true;
    case 'takeaway':
      return requireNameTakeaway;
  }
}

// Dieselbe Regel mit der Einstellung des Restaurants aus dem Tenant-Kontext der Transaktion.
export async function tenantExpectsContactName(tx: Tx, orderType: OrderType): Promise<boolean> {
  const res = await tx.execute<{ require_name_takeaway: boolean }>(
    sql`select require_name_takeaway from tenants where id = ${TENANT}`,
  );
  const tenant = res.rows[0];
  if (tenant === undefined) {
    throw new Error(
      'tenantExpectsContactName: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)',
    );
  }
  return expectsContactName(orderType, tenant.require_name_takeaway);
}
