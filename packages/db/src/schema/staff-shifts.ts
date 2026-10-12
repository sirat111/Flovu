import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Tresen-Schicht einer Person (AP-024, K5, FA-19, ADR 0023 Punkt 9/10). Grundlage dafuer, dass jedes
// Kassieren einer Person zugeordnet ist. KEIN Wechselgeld-Start (ADR 0012). Minimal, OHNE PIN/Geraete-
// Bindung (Q11/FA-20). `user_id`/`device_id` sind reine IDs (kein FK auf `users`/`devices` — im Piloten
// noch nicht gebaut). `business_date` = Geschaeftstag des Beginns (Tagesgrenze, Punkt 9).
//
// DATENKLASSE: Beschaeftigtendaten (Arbeitszeit ueber `user_id`/`started_at`/`ended_at`), NICHT Klasse c
// und NICHT Kassendaten — eigene arbeitsrechtliche Aufbewahrung (§ 26 BDSG, Anwalt A5), nicht der
// Kundenloeschung unterworfen (K5 C B3, ADR 0016). Die Laufzeitrolle darf SELECT/INSERT und ein
// SPALTENBESCHRAENKTES UPDATE (status, ended_at) (Schicht schliessen) — Grants/RLS/Policy setzt die
// AP-024-Migration von Hand.
export const staffShifts = pgTable(
  'staff_shifts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    status: text('status').notNull().default('open'),
    businessDate: date('business_date').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Ziel der zusammengesetzten Fremdschluessel der Kassendaten (order_collections.shift_id,
    // cash_settlements.shift_id) → (tenant_id, id).
    unique('staff_shifts_tenant_id_id_uq').on(t.tenantId, t.id),
    // Dedup (Review 5): hoechstens EINE offene Schicht je Person — ein Doppeltipp/Retry erzeugt keine
    // zweite offene Schicht, die den Tagesabschluss blockieren wuerde. Partiell (nur `status='open'`),
    // damit abgeschlossene Schichten derselben Person nebeneinander bestehen koennen.
    uniqueIndex('staff_shifts_tenant_user_open_uq')
      .on(t.tenantId, t.userId)
      .where(sql`status = 'open'`),
    // Auswertung/Tagesabschluss je Geschaeftstag (unsettled-Schichten, Review 6).
    index('staff_shifts_tenant_business_date_idx').on(t.tenantId, t.businessDate),
    check('staff_shifts_status_ck', sql`status in ('open', 'closed')`),
  ],
);
