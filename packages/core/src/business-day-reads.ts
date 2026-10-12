import { sql, type Tx } from '@fluvo/db';
import type { EndReasonActorCount, UnclosedBusinessDay } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';

// Kern-Leseabfragen (AP-024, Plan B6; FA-16-T33/T28, K3-T24/T15). DB-gestuetzt (Transaktion
// hereingereicht; den Tenant setzt der Aufrufer ueber `withTenant`, RLS filtert). Keine Ereignisse,
// kein Schreibweg.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

// Vergangene Geschaeftstage (vor dem heutigen `business_date`) mit Bestellungen, aber OHNE
// `business_day_closings`-Satz — der Hinweis „<Tag> noch nicht abgeschlossen". Der heutige Geschaeftstag
// kommt aus der hereingereichten Uhr + Tagesgrenze des Tenants; kein automatischer Abschluss.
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

// Anzahl `ended_unpaid`/`cancelled` je Mitarbeiter-ID (actor) fuer einen Geschaeftstag — die Zaehlung je
// Person im Tagesabschluss, ohne Vorab-Freigabe/Warnschwelle. Nur Bestellungen dieses `business_date`.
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
