import { sql, type Tx } from '@fluvo/db';
import { OrderComboGroupSchema } from '@fluvo/schemas';
import type { RevisionComboGroup } from './order-revision-write.js';
import { TENANT } from './sql-helpers.js';

// Die Kombi-Gruppen einer Fassung (ADR 0065, Nachtrag 2026-11-19), nach Nummer. Eine Gruppe, die ihre Form nicht
// haelt, ist eine verletzte Invariante; die Meldung nennt keine Inhalte.
export async function readRevisionComboGroups(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly RevisionComboGroup[]> {
  const res = await tx.execute<Record<string, unknown>>(sql`
    select id, order_id, revision, group_no, offer_id, offer_name_snapshot, combo_price_cents, list_price_sum_cents
      from order_combo_groups
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
     order by group_no
  `);
  return res.rows.map((row) => {
    const group = OrderComboGroupSchema.safeParse(row);
    if (!group.success) throw new Error('order revision: combo group invalid (invariant)');
    return {
      group_no: group.data.group_no,
      offer_id: group.data.offer_id,
      name: group.data.offer_name_snapshot,
      combo_price_cents: group.data.combo_price_cents,
      list_price_sum_cents: group.data.list_price_sum_cents,
    };
  });
}
