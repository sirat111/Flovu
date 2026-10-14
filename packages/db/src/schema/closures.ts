import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, pgTable, text, time, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Datierte Ausnahmen von der Wochenregel: Ruhetag, Urlaub, Feiertag schliessen ganz; `sonderzeit`
// ersetzt die Wochenregel. `kind` als text mit CHECK statt DB-ENUM, weil per Migration leichter
// erweiterbar. RLS und Grants in Migration 0003.
export const closures = pgTable(
  'closures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    kind: text('kind').notNull(),
    dateFrom: date('date_from').notNull(),
    dateTo: date('date_to').notNull(),
    specialOpen: time('special_open'),
    specialClose: time('special_close'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    index('closures_tenant_date_from_idx').on(t.tenantId, t.dateFrom),
    check('closures_kind_ck', sql`kind in ('ruhetag', 'urlaub', 'feiertag', 'sonderzeit')`),
    // Sonst traefe die Ausnahme still auf keinen Tag.
    check('closures_date_range_ck', sql`date_to >= date_from`),
    // Auch in der DB, nicht nur in Zod, damit ein Pflegefehler per SQL keinen halben Satz hinterlaesst.
    check(
      'closures_special_times_ck',
      sql`(kind = 'sonderzeit' and special_open is not null and special_close is not null) or (kind <> 'sonderzeit' and special_open is null and special_close is null)`,
    ),
  ],
);
