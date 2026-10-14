import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Einmalige, ablaufende Einladung fuer den Inhaber-Zugang (ADR 0026). Das Token liegt nur als Hash
// vor, global eindeutig, weil das Einloesen den Tenant erst ueber ihn ableitet (Lookup-Modus der
// Policy, Migration 0009).
//
// `used_at` geht nur von null auf einen Zeitstempel — das einmalige Einloesen. Kein CHECK
// `expires_at > created_at`, weil Tests bereits abgelaufene Einladungen gegen eine hereingereichte Uhr
// anlegen.
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    purpose: text('purpose').notNull(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: eine Einladung zeigt nie auf eine Person eines fremden Tenants.
    foreignKey({
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('invitations_tenant_id_id_uq').on(t.tenantId, t.id),
    // Bewusst ohne tenant_id (tenant-agnostischer Lookup).
    unique('invitations_token_hash_uq').on(t.tokenHash),
    check('invitations_purpose_ck', sql`purpose in ('owner_setup', 'owner_reset')`),
  ],
);
