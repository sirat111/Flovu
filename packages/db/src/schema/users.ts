import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Beschaeftigte(r) eines Restaurants (AP-026, K5 `users`, ADR 0025 Punkt 3/7). Datenklasse a
// (Beschaeftigtendaten, § 26 BDSG): wird DEAKTIVIERT (`active=false`), nie kundengeloescht; ein
// Klasse-a-Kundenloeschjob fasst diese Tabelle nicht an. Der PIN liegt NUR als scrypt-Hash
// (`pin_hash`, nullable — der Inhaber meldet sich spaeter per E-Mail-Link an). `email` nur fuer diesen
// spaeteren Inhaber-Link. `role` ist Text mit CHECK (Literal-Union im Zod-Schema, kein DB-enum —
// Muster `order_status`). Der PIN muss NICHT je Tenant eindeutig sein (Variante A: Person antippen +
// PIN), daher kein Unique auf `pin_hash`.
//
// Laufzeitrolle: SELECT/INSERT + SPALTENBESCHRAENKTES UPDATE (pin_hash, active); kein DELETE.
// (INSERT fuer fluvo_app: genehmigte Abweichung von ADR 0025 Punkt 7, Jarvis 2026-10-13.) RLS/Policy/
// Grants setzt die Migration 0008 von Hand.
//
// GENAU EIN INHABER je Restaurant (Sirat, 2026-10-13; Migration 0009): partieller Unique-Index ueber
// `tenant_id` fuer `role = 'owner' and active`. Die DB garantiert damit, was der Kern praeft
// (`createInvitation` → `owner_exists`, `createStaffUser` legt nur `annahme` an, `deactivateUser` laesst
// den Inhaber nie los). Deaktivierte Inhaber-Saetze bleiben als Historie nebeneinander moeglich.
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    role: text('role').notNull(),
    displayName: text('display_name').notNull(),
    pinHash: text('pin_hash'),
    email: text('email'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Ziel der zusammengesetzten Fremdschluessel (auth_sessions.user_id) → (tenant_id, id): eine
    // Sitzung kann nie auf eine Person eines fremden Tenants zeigen.
    unique('users_tenant_id_id_uq').on(t.tenantId, t.id),
    // Genau ein aktiver Inhaber je Tenant (s. o.). Partiell, damit `annahme`-Personen und deaktivierte
    // Inhaber nicht gezaehlt werden.
    uniqueIndex('users_tenant_single_owner_uq')
      .on(t.tenantId)
      .where(sql`role = 'owner' and active`),
    check('users_role_ck', sql`role in ('owner', 'annahme')`),
  ],
);
