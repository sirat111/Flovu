import { sql, type Tx } from '@fluvo/db';
import { OwnerClosureSchema, type OpeningHoursResponse } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { TENANT } from './sql-helpers.js';
import { clockOfMinutes, minutesOfDay } from './time-of-day.js';

// Leseweg der Pflege-Seite (FA-18): die Woche mit den geltenden Fenstern je Tag, die Ausnahmen, die heute oder
// spaeter enden, und die Tagesgrenze. Archivierte Zeilen fehlen. Bei einer Ausnahme steht, wer sie eingetragen hat
// (Name der Person dieses Restaurants), damit der Inhaber die Eintraege der Annahme erkennt (FA-18 2a).

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

function clockOf(time: string): string {
  return clockOfMinutes(minutesOfDay(time));
}

export async function readOpeningHours(tx: Tx, now: Date): Promise<OpeningHoursResponse> {
  const tenant = await tx.execute<{ timezone: string; business_day_cutoff: string }>(sql`
    select timezone, business_day_cutoff::text as business_day_cutoff from tenants where id = ${TENANT}
  `);
  const row = tenant.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined)
    throw new Error('Oeffnungszeiten: Restaurant im Tenant-Kontext nicht lesbar');
  const today = businessDateFor(now, row.timezone, '00:00');

  const windows = await tx.execute<{
    id: string;
    weekday: string | number;
    open_time: string;
    close_time: string;
  }>(sql`
    select id, weekday, open_time::text as open_time, close_time::text as close_time
      from opening_hours
     where tenant_id = ${TENANT} and archived_at is null
     order by weekday, open_time, id
  `);
  const closures = await tx.execute<{
    id: string;
    kind: string;
    date_from: string;
    date_to: string;
    special_open: string | null;
    special_close: string | null;
    created_by_name: string | null;
  }>(sql`
    select c.id, c.kind, c.date_from::text as date_from, c.date_to::text as date_to,
           c.special_open::text as special_open, c.special_close::text as special_close,
           u.display_name as created_by_name
      from closures c
      left join users u on u.id = c.created_by and u.tenant_id = c.tenant_id
     where c.tenant_id = ${TENANT} and c.archived_at is null and c.date_to >= ${today}::date
     order by c.date_from, c.id
  `);

  return {
    business_day_cutoff: clockOf(row.business_day_cutoff),
    week: WEEKDAYS.map((weekday) => ({
      weekday,
      windows: windows.rows
        .filter((w) => Number(w.weekday) === weekday)
        .map((w) => ({ id: w.id, open: clockOf(w.open_time), close: clockOf(w.close_time) })),
    })),
    // Die DB koppelt Art und Zeiten per CHECK; eine Zeile, die die Form verletzt, ist eine verletzte Invariante.
    closures: closures.rows.map((c) =>
      OwnerClosureSchema.parse({
        id: c.id,
        kind: c.kind,
        date_from: c.date_from,
        date_to: c.date_to,
        special_open: c.special_open === null ? null : clockOf(c.special_open),
        special_close: c.special_close === null ? null : clockOf(c.special_close),
        created_by_name: c.created_by_name,
      }),
    ),
  };
}
