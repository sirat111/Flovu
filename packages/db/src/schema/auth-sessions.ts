import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { devices } from './devices.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Anmelde-Sitzung an einem Geraet (ADR 0025), getrennt von der Schicht `staff_shifts`: eine Person
// kann die Sitzung verlieren, ihre Schicht bleibt offen.
//
// Das Token liegt nur als Hash vor, global eindeutig, weil der Tenant erst aus der Sitzung abgeleitet
// wird (Lookup-Modus der Policy, Migration 0008).
//
// `role` steht bewusst nicht hier, sondern kommt aus `users` — kein veralteter Rollen-Schnappschuss.
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endReason: text('end_reason'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: eine Sitzung zeigt nie auf Person/Geraet eines fremden Tenants.
    foreignKey({
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.deviceId],
      foreignColumns: [devices.tenantId, devices.id],
    }),
    unique('auth_sessions_tenant_id_id_uq').on(t.tenantId, t.id),
    // Bewusst ohne tenant_id (tenant-agnostischer Lookup).
    unique('auth_sessions_token_hash_uq').on(t.tokenHash),
    // Genau eine aktive Sitzung je Geraet; partiell, damit beendete Sitzungen als Historie bleiben.
    uniqueIndex('auth_sessions_device_active_uq')
      .on(t.tenantId, t.deviceId)
      .where(sql`ended_at is null`),
    // Kein Kopplungs-CHECK ended_at ↔ end_reason: der Ablauf wirkt nur lesend in `resolveSession`,
    // eine abgelaufene Sitzung kann also `ended_at = null` tragen.
    // `pin_reset`: ein neu gesetzter PIN entzieht der Person ihre offenen Sitzungen (Migration 0038).
    check(
      'auth_sessions_end_reason_ck',
      sql`end_reason in ('replaced', 'signed_out', 'expired', 'pin_reset')`,
    ),
    check('auth_sessions_expires_after_created_ck', sql`expires_at > created_at`),
  ],
);
