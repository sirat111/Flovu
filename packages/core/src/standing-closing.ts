import { sql, type Tx } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// Ob ein Geschaeftstag zu ist, steht nur hier (ADR 0082): Es gibt einen Abschluss, den niemand wieder geoeffnet hat.
// Ein geoeffneter Abschluss bleibt stehen, zaehlt aber nicht mehr. Hoechstens einer je Tag steht so da, weil
// `closeBusinessDay` unter der Sperre des Tages erst abschliesst, wenn keiner mehr gilt.
//
// Wer wissen will, ob ein Tag zu ist, fragt nie `business_day_closings` allein.
export const STANDING_CLOSINGS = sql`(
  select k.id, k.tenant_id, k.business_date, k.closed_by, k.closed_at
    from business_day_closings k
   where k.tenant_id = ${TENANT}
     and not exists (
       select 1 from business_day_reopenings r
        where r.tenant_id = ${TENANT} and r.closing_id = k.id
     )
)`;

export async function readStandingClosingId(
  tx: Tx,
  businessDate: string,
): Promise<string | undefined> {
  const res = await tx.execute<{ id: string }>(sql`
    select c.id from ${STANDING_CLOSINGS} c
     where c.tenant_id = ${TENANT} and c.business_date = ${businessDate}::date
  `);
  return res.rows[0]?.id;
}
