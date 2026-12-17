import { sql, type Tx } from '@fluvo/db';
import { OPEN_STATES } from '@fluvo/schemas';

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

// Kennzeichen fuer die Live-Meldung (ADR 0076): aendert sich, sobald bei einer offenen, nicht quittierten Bestellung der
// Notdruck bestaetigt ist. Die Bestaetigung schreibt kein Ereignis, am Protokoll waere sie nicht zu sehen. `null`: keine.
export async function readUnacknowledgedPrintMark(
  tx: Tx,
  scope: { readonly tenantId: string },
): Promise<string | null> {
  const res = await tx.execute<{ mark: string | null }>(sql`
    select md5(string_agg(o.id::text, ',' order by o.id)) as mark
      from orders o
     cross join lateral (
       select bool_and(status = 'printed') as printed
         from print_jobs
        where tenant_id = ${scope.tenantId} and order_id = o.id
          and bon_type = 'initial' and triggered_by = 'timeout' and status <> 'withdrawn'
     ) j
     where o.tenant_id = ${scope.tenantId} and o.status in ${[...OPEN_STATES]}
       and not o.acknowledged and j.printed
  `);
  return res.rows[0]?.mark ?? null;
}
