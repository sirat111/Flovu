import { sql, type Tx } from '@fluvo/db';
import type { DaySummaryResponse } from '@fluvo/schemas';
import { readUnclosedEarlier } from './business-day-reads.js';
import { readDayFigures } from './day-orders.js';
import { resolveOpeningNow } from './opening-state.js';
import { dayContextOf } from './order-list-rows.js';
import {
  incompleteSourcesOf,
  readOwnerIncompleteOrders,
  type IncompleteUnreadableHook,
} from './owner-incomplete-orders.js';
import { TENANT } from './sql-helpers.js';

// Tageszahlen, Oeffnungsstand und nicht abgeschlossene Vortage der Inhaber-Uebersicht (FA-16): Anzahlen ueber dieselbe
// Tagesmenge wie die Seite „Heute", dazu die Summe laut Bons (nur Anzeige, ADR 0033) und die unvollständig gespeicherten
// Bestellungen nur mit Nummer (ADR 0041, Ergänzung 2026-11-10), keine Personendaten.
// Mandantengebunden ueber RLS; die Uhr kommt herein. Mit `onIncompleteUnreadable` legt eine nicht lesbare Quelle
// der unvollständigen Bestellungen nicht die ganze Übersicht lahm.
export async function readDaySummary(
  tx: Tx,
  now: Date,
  onIncompleteUnreadable?: IncompleteUnreadableHook,
): Promise<DaySummaryResponse> {
  const tenantRes = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) throw new Error('readDaySummary: Tenant nicht lesbar');
  const day = dayContextOf(now, tenant.timezone, tenant.business_day_cutoff);
  const figures = await readDayFigures(tx, day);
  return {
    business_date: day.businessDate,
    counts: figures.counts,
    completed_total_cents: figures.completedTotalCents,
    opening: await resolveOpeningNow(tx, tenant.timezone, now),
    unclosed_earlier: await readUnclosedEarlier(tx, day.businessDate),
    incomplete: await readOwnerIncompleteOrders(
      tx,
      incompleteSourcesOf(now, day),
      () => true,
      onIncompleteUnreadable,
    ),
  };
}
