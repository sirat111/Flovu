import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Registriertes Geraet (ADR 0025). Das Token liegt nur als Hash vor, global eindeutig, weil der
// Tenant erst ueber ihn abgeleitet wird (Lookup-Modus der Policy, Migration 0008).
//
// `printer` ist im CHECK erlaubt, meldet sich aber nie an. Kein fester Ablauf: `revoked_at` sperrt
// ein verlorenes Geraet.
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    kind: text('kind').notNull(),
    label: text('label'),
    tokenHash: text('token_hash').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('devices_tenant_id_id_uq').on(t.tenantId, t.id),
    // Ziel des Fremdschluessels von `print_jobs`: nur ein Drucker desselben Tenants.
    unique('devices_tenant_id_id_kind_uq').on(t.tenantId, t.id, t.kind),
    // Bewusst ohne tenant_id (tenant-agnostischer Lookup).
    unique('devices_token_hash_uq').on(t.tokenHash),
    check('devices_kind_ck', sql`kind in ('annahme_tablet', 'owner_phone', 'printer')`),
  ],
);
