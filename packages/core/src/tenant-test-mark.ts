import { sql, type Tx } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// Die Testmarke des Restaurants der Sitzung (`tenants.is_test`): Ein Test-Restaurant nimmt keine echten Bestellungen
// an. Eine eigene Anweisung, damit ein Aufrufer vorher etwa seine Sperrfrist setzen kann, die dann auch fuer das Lesen
// von `tenants` gilt. Ist die Zeile nicht lesbar, ist es kein Test-Restaurant: So bekommt kein echtes Restaurant
// versehentlich das Verhalten eines Test-Restaurants.
export async function tenantIsTest(tx: Tx): Promise<boolean> {
  const res = await tx.execute<{ is_test: boolean }>(
    sql`select is_test from tenants where id = ${TENANT}`,
  );
  return res.rows[0]?.is_test === true;
}
