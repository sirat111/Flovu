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
import { tenants } from './tenants.js';

// Zuordnung eines Agenten beim Telefon-Anbieter zu einem Restaurant. Die Agent-ID ist global eindeutig, weil der
// Tenant eines eingehenden Anrufs erst ueber sie abgeleitet wird (Lookup-Modus der Policy, Migration 0050). Ein
// widerrufener Agent zaehlt wie ein unbekannter und bleibt vergeben. Die Rolle sagt, wofuer der Agent da ist; je
// Restaurant und Rolle ist hoechstens einer aktiv (Migration 0053).
export const voiceAgents = pgTable(
  'voice_agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    provider: text('provider').notNull(),
    providerAgentId: text('provider_agent_id').notNull(),
    role: text('role').notNull().default('order'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('voice_agents_tenant_id_id_uq').on(t.tenantId, t.id),
    // Bewusst ohne tenant_id (tenant-agnostischer Lookup).
    unique('voice_agents_provider_agent_uq').on(t.provider, t.providerAgentId),
    check('voice_agents_provider_ck', sql`provider in ('retell')`),
    check('voice_agents_provider_agent_id_ck', sql`provider_agent_id ~ '^[A-Za-z0-9_-]{1,128}$'`),
    check('voice_agents_role_ck', sql`role in ('order', 'fallback')`),
    // Partiell: Widerrufene Agenten bleiben als Historie stehen, ein neuer derselben Rolle ist danach erlaubt.
    uniqueIndex('voice_agents_tenant_role_active_uq')
      .on(t.tenantId, t.role)
      .where(sql`revoked_at is null`),
  ],
);
