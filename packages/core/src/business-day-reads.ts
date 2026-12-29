import { sql, type Tx } from '@fluvo/db';
import type { UnclosedBusinessDay, UnclosedEarlier } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { TENANT } from './sql-helpers.js';
import { STANDING_CLOSINGS } from './standing-closing.js';

// Vergangene Geschaeftstage mit Bestellungen, aber ohne geltenden Abschluss, fuer den Hinweis „<Tag> noch nicht
// abgeschlossen"; dazu zaehlt auch ein wieder geoeffneter Tag (ADR 0082). Es gibt bewusst keinen automatischen
// Abschluss.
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
     where o.tenant_id = ${TENANT}
       and o.business_date < ${today}::date
       and not exists (
         select 1 from ${STANDING_CLOSINGS} c
          where c.tenant_id = o.tenant_id and c.business_date = o.business_date
       )
     order by o.business_date::text
  `);
  return res.rows.map((r) => ({ business_date: r.business_date }));
}

// Dieselbe Menge wie `listUnclosedBusinessDays`, nur als Anzahl und aeltester Tag: Der Hinweis braucht nicht jeden Tag,
// und die Antwort bleibt klein, auch wenn lange nicht abgeschlossen wurde. `today` ist der laufende Geschaeftstag.
export async function readUnclosedEarlier(tx: Tx, today: string): Promise<UnclosedEarlier | null> {
  const res = await tx.execute<{ count: string | number; oldest: string | null }>(sql`
    select count(distinct o.business_date) as count, min(o.business_date)::text as oldest
      from orders o
     where o.tenant_id = ${TENANT}
       and o.business_date < ${today}::date
       and not exists (
         select 1 from ${STANDING_CLOSINGS} c
          where c.tenant_id = o.tenant_id and c.business_date = o.business_date
       )
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('readUnclosedEarlier: keine Zaehlzeile');
  const count = Number(row.count);
  return count === 0 || row.oldest === null ? null : { count, oldest: row.oldest };
}
