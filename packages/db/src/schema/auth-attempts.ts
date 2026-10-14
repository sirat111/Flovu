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

// Fehlversuchs-Zaehler der PIN-Anmeldung (ADR 0025), je Geraet und je Person eine Zeile, damit die
// Sperre weder durch Geraete- noch durch Personenwechsel umgangen wird. Atomar per
// `on conflict … do update`, damit gleichzeitige Fehlversuche kein Update verlieren. Nur IDs.
// Laufzeitrolle ohne DELETE: ein Zaehler wird zurueckgesetzt, nicht geloescht.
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
    // Ziel des `on conflict`.
    primaryKey({ name: 'auth_attempts_pk', columns: [t.tenantId, t.subjectKind, t.subjectId] }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    check('auth_attempts_subject_kind_ck', sql`subject_kind in ('device', 'user')`),
    check('auth_attempts_failed_count_ck', sql`failed_count >= 0`),
  ],
);
