import { sql, type Tx } from '@fluvo/db';

// Serverseitige Ableitung des Zahlungsstands (AP-024, Plan B3, ADR 0023 Punkt 2): „Zahlung erfasst" =
// es existiert eine (nicht rueckgaengig gemachte) Kassierung dieser Bestellung in `order_collections`.
// `cancelOrder`/`amendOrder` rufen das INNERHALB der bereits gehaltenen `FOR UPDATE`-Sperre der
// Bestellzeile auf — ein gleichzeitiges `recordCollection` sperrt dieselbe Zeile und serialisiert,
// sodass der gelesene Wert konsistent ist. Keine Rolle fuers Eingabe-Vertrauen: der Client meldet den
// Zahlungsstand NICHT mehr (`security.md` „Berechtigungen vom Server"). RLS filtert den Tenant.
export async function cashCollectionExists(tx: Tx, orderId: string): Promise<boolean> {
  const res = await tx.execute<{ n: string | number }>(
    sql`select count(*)::int as n from order_collections where order_id = ${orderId}`,
  );
  return Number(res.rows[0]?.n ?? 0) > 0;
}
