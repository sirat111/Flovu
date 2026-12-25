import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { voiceAgentSyncs } from './voice-agent-syncs.js';

// Die beim Telefon-Anbieter veroeffentlichten Fassungen eines Agenten (ADR 0068), je Version eine Zeile: Aus ihnen
// stellt ein Befehl die vorige Fassung wieder her. `withdrawnAt`: Die Fassung wurde per Befehl zurueckgenommen und wird
// nicht mehr als „vorige“ gewaehlt, bis sie erneut veroeffentlicht wird. Liegt eine zurueckgenommene ueber der heute
// veroeffentlichten Version, gilt gerade eine fruehere Fassung. Keine Personendaten (Migration 0074).
export const voiceAgentPublications = pgTable(
  'voice_agent_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    voiceAgentSyncId: uuid('voice_agent_sync_id').notNull(),
    version: integer('version').notNull(),
    fingerprint: text('fingerprint').notNull(),
    templateVersion: integer('template_version').notNull(),
    frameFingerprint: text('frame_fingerprint').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Zusammengesetzt: Eine Fassung zeigt nie auf den Stand eines fremden Restaurants.
    foreignKey({
      columns: [t.tenantId, t.voiceAgentSyncId],
      foreignColumns: [voiceAgentSyncs.tenantId, voiceAgentSyncs.id],
      name: 'voice_agent_publications_tenant_sync_fk',
    }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('voice_agent_publications_tenant_sync_version_uq').on(
      t.tenantId,
      t.voiceAgentSyncId,
      t.version,
    ),
    check('voice_agent_publications_versions_ck', sql`version >= 0 and template_version >= 1`),
    check(
      'voice_agent_publications_fingerprints_ck',
      sql`fingerprint ~ '^[0-9a-f]{64}$' and frame_fingerprint ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);
