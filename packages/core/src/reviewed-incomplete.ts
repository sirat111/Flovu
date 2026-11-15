import { sql, type Tx } from '@fluvo/db';
import { StoredIdSchema, type IncompleteOrderListItem } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Welche unvollständig gespeicherten Bestellungen der Inhaber schon als gesehen markiert hat (ADR 0041): Es zählt
// allein das Ereignis `order.incomplete_reviewed` im Event-Log, nie ein Merkmal an der Bestellung (Regel 7). Die
// Lesewege der Annahme und des Inhabers blenden diese Bestellungen unter `incomplete` aus, sonst bliebe „Inhaber
// verständigen“ stehen, obwohl er Bescheid weiß. Nur IDs, keine Personendaten.

// Von den genannten Bestellungen genau die gesehenen, in der Form der Datenbank (klein geschrieben). Eine ID, die
// keine ist, kann nicht gesehen sein; sie erreicht die Abfrage nie, weil Postgres sonst die Transaktion abbräche.
export async function readReviewedIncompleteIds(
  tx: Tx,
  orderIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const ids = orderIds.filter((id) => StoredIdSchema.safeParse(id).success);
  if (ids.length === 0) return new Set();
  const res = await tx.execute<{ order_id: string }>(sql`
    select distinct e.order_id
      from order_events e
     where e.tenant_id = ${TENANT}
       and e.type = 'order.incomplete_reviewed'
       and e.order_id in ${ids}
  `);
  return new Set(res.rows.map((row) => row.order_id));
}

// Die Einträge unter `incomplete`, die noch niemand gesehen hat; ohne Eintrag keine Abfrage.
export async function unreviewedIncomplete<T extends { readonly id: string }>(
  tx: Tx,
  incomplete: readonly T[],
): Promise<T[]> {
  const reviewed = await readReviewedIncompleteIds(
    tx,
    incomplete.map((item) => item.id),
  );
  return incomplete.filter((item) => !reviewed.has(item.id));
}
