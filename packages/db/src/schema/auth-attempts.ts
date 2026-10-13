import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Fehlversuchs-Zaehler der PIN-Anmeldung (AP-026, ADR 0025 Punkt 4). Schmale Zaehler-Tabelle in
// Postgres (kein Redis, Regel 1): je (Tenant, Geraet) UND je (Tenant, Person) eine Zeile —
// `subject_kind` = `device | user`, `subject_id` = die jeweilige ID. Nach 5 Fehlversuchen setzt der
// Anmelde-Befehl `locked_until = now + 5 min` auf BEIDE Zeilen; ein Erfolg setzt beide auf 0 zurueck.
// Der Zaehler wird ATOMAR gefuehrt (`insert … on conflict … do update set failed_count = … + 1`), damit
// gleichzeitige Fehlversuche nie ein Update verlieren. Nur IDs — kein PIN, kein Personenbezug.
//
// Laufzeitrolle: SELECT/INSERT + SPALTENBESCHRAENKTES UPDATE (failed_count, locked_until, updated_at);
// kein DELETE (ein Zaehler wird zurueckgesetzt, nicht geloescht).
export const authAttempts = pgTable(
  'auth_attempts',
  {
    tenantId: uuid('tenant_id').notNull(),
    subjectKind: text('subject_kind').notNull(),
    subjectId: uuid('subject_id').notNull(),
    failedCount: integer('failed_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Die tenant-gebundene Eindeutigkeit IST der Schluessel (Ziel des `on conflict`).
    primaryKey({ name: 'auth_attempts_pk', columns: [t.tenantId, t.subjectKind, t.subjectId] }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    check('auth_attempts_subject_kind_ck', sql`subject_kind in ('device', 'user')`),
    check('auth_attempts_failed_count_ck', sql`failed_count >= 0`),
  ],
);
