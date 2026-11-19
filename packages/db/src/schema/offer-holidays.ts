import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Feiertage fuer Angebote (ADR 0065, Variante B): An diesem Datum gelten zusaetzlich die Angebote mit Feiertags-Geltung.
// Eine eigene Tatsache, unabhaengig von `closures`: Ein Schliesstag „feiertag" schliesst den Tag, dieser Eintrag sagt nur,
// dass der Feiertagspreis gilt. Gemeint ist der Geschaeftstag (`orders.business_date`). Entfernen archiviert, damit das
// Protokoll lesbar bleibt; `created_by` nennt, wer eingetragen hat. RLS und Rechte in Migration 0044.
export const offerHolidays = pgTable(
  'offer_holidays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    holidayDate: date('holiday_date').notNull(),
    // Freie Bezeichnung des Inhabers, etwa „Ostermontag"; leer heisst ohne Bezeichnung.
    label: text('label'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: Die Person gehoert immer zum selben Restaurant.
    foreignKey({
      name: 'offer_holidays_tenant_created_by_fk',
      columns: [t.tenantId, t.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // Ein Datum hoechstens einmal je Restaurant unter den nicht entfernten Eintraegen; der Index dient auch der
    // Rechnung, die je Bestellung fragt, ob ihr Geschaeftstag eingetragen ist.
    uniqueIndex('offer_holidays_tenant_date_uq')
      .on(t.tenantId, t.holidayDate)
      .where(sql`${t.archivedAt} is null`),
    // Kurz genug fuer eine Zeile der Inhaber-Seite; nur Leerzeichen zaehlt wie beim Angebotsnamen als leer.
    check(
      'offer_holidays_label_ck',
      sql`label is null or (btrim(label) <> '' and char_length(label) <= 60)`,
    ),
  ],
);
