import { sql, type Tx } from '@fluvo/db';

// Bei welchen dieser Bestellungen der Bon des Notdrucks (FA-06 2a) wirklich auf Papier ist: Jedes seiner Exemplare hat
// der Drucker bestaetigt. Das Ereignis im Protokoll sagt nur, dass der Druck ausgeloest wurde; ist der Drucker aus oder
// das Papier leer, liegt in der Kueche noch nichts.
export async function readPrintedUnacknowledged(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderIds: readonly string[] },
): Promise<ReadonlySet<string>> {
  if (scope.orderIds.length === 0) return new Set();
  const res = await tx.execute<{ order_id: string }>(sql`
    select order_id
      from print_jobs
     where tenant_id = ${scope.tenantId}
       and order_id in (${sql.join(
         scope.orderIds.map((id) => sql`${id}`),
         sql`, `,
       )})
       and bon_type = 'initial' and triggered_by = 'timeout' and status <> 'withdrawn'
     group by order_id
    having bool_and(status = 'printed')
  `);
  return new Set(res.rows.map((row) => row.order_id));
}
