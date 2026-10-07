import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, pgTable, text, time, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Datierte Ausnahmen von der Wochenregel (AP-020, K5, Klasse c; FA-18): Ruhetag, Urlaub, Feiertag
// schliessen den Beginntag ganz; `sonderzeit` ersetzt die Wochenregel durch
// `special_open..special_close`. `kind` ist `text` mit CHECK auf die Literal-Werte (kein DB-ENUM —
// per Migration erweiterbar; Grenzschutz bleibt die Zod-Union). Das Feld `note` aus K5 kommt mit dem
// Pflegebefehl (nichts auf Vorrat). Nur SELECT fuer `fluvo_app`; RLS/Grants setzt Migration 0003.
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
    // Ein Zeitraum endet nie vor seinem Beginn — sonst traefe die Ausnahme still auf keinen Tag.
    check('closures_date_range_ck', sql`date_to >= date_from`),
    // Sonderzeiten sind an die Art gekoppelt (Pruefrunde 1 AP-020): `sonderzeit` braucht beide
    // Zeiten, die Ganztags-Arten duerfen keine haben — am DB-Boden, nicht nur in der Zod-Union
    // (`ClosureSchema`), damit auch ein Pflegefehler per SQL keinen halben Satz hinterlaesst.
    check(
      'closures_special_times_ck',
      sql`(kind = 'sonderzeit' and special_open is not null and special_close is not null) or (kind <> 'sonderzeit' and special_open is null and special_close is null)`,
    ),
  ],
);
