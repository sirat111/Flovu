import { sql, type Tx } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// „Zahlung erfasst" heisst: es gibt eine Kassierung dieser Bestellung. Der Server leitet das selbst ab,
// der Client meldet es nicht (ADR 0023). Aufrufer halten bereits die FOR-UPDATE-Sperre der
// Bestellzeile; `recordCollection` sperrt dieselbe Zeile, daher ist der gelesene Wert konsistent.
export async function cashCollectionExists(tx: Tx, orderId: string): Promise<boolean> {
  const res = await tx.execute<{ n: string | number }>(
    sql`select count(*)::int as n from order_collections
         where tenant_id = ${TENANT} and order_id = ${orderId}`,
  );
  return Number(res.rows[0]?.n ?? 0) > 0;
}
