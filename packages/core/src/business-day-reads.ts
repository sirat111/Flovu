import { sql, type Tx } from '@fluvo/db';
import type { EndReasonActorCount, UnclosedBusinessDay } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { TENANT } from './sql-helpers.js';

// Vergangene Geschaeftstage mit Bestellungen, aber ohne Abschluss, fuer den Hinweis „<Tag> noch nicht
// abgeschlossen". Es gibt bewusst keinen automatischen Abschluss.
export async function listUnclosedBusinessDays(
  tx: Tx,
  now: Date,
): Promise<readonly UnclosedBusinessDay[]> {
  const tenantRes = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) throw new Error('listUnclosedBusinessDays: Tenant nicht lesbar');
  const today = businessDateFor(now, tenant.timezone, tenant.business_day_cutoff);

  const res = await tx.execute<{ business_date: string }>(sql`
    select distinct o.business_date::text as business_date
      from orders o
     where o.business_date < ${today}::date
       and not exists (
         select 1 from business_day_closings c where c.business_date = o.business_date
       )
     order by o.business_date::text
  `);
  return res.rows.map((r) => ({ business_date: r.business_date }));
}

// Zaehlung je Person fuer den Tagesabschluss, bewusst ohne Vorab-Freigabe oder Warnschwelle (FA-16).
export async function countEndReasonsByActor(
  tx: Tx,
  businessDate: string,
): Promise<readonly EndReasonActorCount[]> {
  const res = await tx.execute<{
    actor: string;
    ended_unpaid: string | number;
    cancelled: string | number;
  }>(sql`
    select e.actor,
           count(*) filter (where e.type = 'order.ended_unpaid') as ended_unpaid,
           count(*) filter (where e.type = 'order.cancelled') as cancelled
      from order_events e
      join orders o on o.id = e.order_id
     where o.business_date = ${businessDate}::date
       and e.type in ('order.ended_unpaid', 'order.cancelled')
     group by e.actor
  `);
  return res.rows.map((r) => ({
    actor: r.actor,
    ended_unpaid: Number(r.ended_unpaid),
    cancelled: Number(r.cancelled),
  }));
}
