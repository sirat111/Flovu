import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { voiceAgents } from './voice-agents.js';

// Abgleich-Stand eines Agenten mit dem Telefon-Anbieter (ADR 0068), eine Zeile je Agent: Soll und Ist als
// Fingerabdruck, Entwurfs- und veroeffentlichte Version, Versuche und eine Sperre mit Ablauf. Zum Veroeffentlichten
// steht neben dem Fingerabdruck der Rahmen (alles ausser den Namen der Karte), damit ein automatisches Veroeffentlichen
// nur reine Namensaenderungen nachzieht. Keine Personendaten, kein Fehlertext des Anbieters: Fehler stehen nur als
// bekannter Code (Migration 0053). Den Rundblick des Abgleich-Takts ueber alle Restaurants regelt Migration 0054.
export const voiceAgentSyncs = pgTable(
  'voice_agent_syncs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    voiceAgentId: uuid('voice_agent_id').notNull(),
    providerFlowId: text('provider_flow_id').notNull(),
    draftVersion: integer('draft_version').notNull(),
    templateVersion: integer('template_version').notNull(),
    desiredFingerprint: text('desired_fingerprint').notNull(),
    syncedFingerprint: text('synced_fingerprint'),
    publishedVersion: integer('published_version'),
    publishedFingerprint: text('published_fingerprint'),
    publishedTemplateVersion: integer('published_template_version'),
    publishedFrameFingerprint: text('published_frame_fingerprint'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    status: text('status').notNull().default('pending'),
    changeSeq: bigint('change_seq', { mode: 'number' }).notNull().default(0),
    changedAt: timestamp('changed_at', { withTimezone: true }),
    pendingSince: timestamp('pending_since', { withTimezone: true }),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    leaseToken: text('lease_token'),
    // Wann ein aufgegebener Abgleich zuletzt gemeldet wurde; die Erinnerung kommt danach hoechstens einmal am Tag.
    reportedAt: timestamp('reported_at', { withTimezone: true }),
    // Wie oft Laeufe, die nichts buchen konnten, den Stand zuletzt in Folge zurueckgehalten haben; der Rueckzug verdoppelt
    // sich damit. Jede Buchung eines Laufs setzt ihn zurueck.
    holdCount: integer('hold_count').notNull().default(0),
    // Taeglicher Drift-Abgleich (Migration 0062): wann die veroeffentlichte Einrichtung zuletzt beim Anbieter gegen den
    // Soll-Stand geprueft oder die Pruefung des Tages abgeschlossen wurde; nach einem Fehler, den Warten behebt, nicht
    // vor `liveRetryAt` wieder dran; seit wann der Abgleich ein unveroeffentlichtes Soll fand oder eine per Befehl
    // wiederhergestellte Fassung gilt.
    liveCheckedAt: timestamp('live_checked_at', { withTimezone: true }),
    liveRetryAt: timestamp('live_retry_at', { withTimezone: true }),
    livePendingSince: timestamp('live_pending_since', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: Ein Stand zeigt nie auf den Agenten eines fremden Restaurants.
    foreignKey({
      columns: [t.tenantId, t.voiceAgentId],
      foreignColumns: [voiceAgents.tenantId, voiceAgents.id],
      name: 'voice_agent_syncs_tenant_agent_fk',
    }),
    unique('voice_agent_syncs_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('voice_agent_syncs_tenant_voice_agent_uq').on(t.tenantId, t.voiceAgentId),
    // Ein Ablauf beim Anbieter gehoert genau einem Stand, auch ueber Restaurants hinweg.
    unique('voice_agent_syncs_provider_flow_id_uq').on(t.providerFlowId),
    check(
      'voice_agent_syncs_provider_flow_id_ck',
      sql`provider_flow_id ~ '^[A-Za-z0-9_-]{1,128}$'`,
    ),
    check('voice_agent_syncs_status_ck', sql`status in ('pending', 'synced', 'failed', 'retired')`),
    check(
      'voice_agent_syncs_versions_ck',
      sql`draft_version >= 0 and template_version >= 1 and (published_version is null or published_version >= 0) and (published_template_version is null or published_template_version >= 1)`,
    ),
    check(
      'voice_agent_syncs_fingerprints_ck',
      sql`desired_fingerprint ~ '^[0-9a-f]{64}$' and (synced_fingerprint is null or synced_fingerprint ~ '^[0-9a-f]{64}$') and (published_fingerprint is null or published_fingerprint ~ '^[0-9a-f]{64}$') and (published_frame_fingerprint is null or published_frame_fingerprint ~ '^[0-9a-f]{64}$')`,
    ),
    // Was veroeffentlicht ist, steht ganz oder gar nicht.
    check(
      'voice_agent_syncs_published_ck',
      sql`(published_version is null) = (published_fingerprint is null) and (published_version is null) = (published_frame_fingerprint is null) and (published_version is null) = (published_template_version is null) and (published_version is null) = (published_at is null)`,
    ),
    check(
      'voice_agent_syncs_counts_ck',
      sql`attempts >= 0 and change_seq >= 0 and hold_count >= 0`,
    ),
    // Nur ein bekannter Code, nie ein Text des Anbieters (`VOICE_AGENT_SYNC_ERRORS`).
    check(
      'voice_agent_syncs_last_error_code_ck',
      sql`last_error_code in ('unauthorized', 'not_found', 'rate_limited', 'invalid_request', 'server_error', 'timeout', 'network', 'unexpected_response', 'setup_rejected', 'verify_mismatch', 'live_flow_shared', 'spec_invalid', 'no_agent', 'not_managed')`,
    ),
    check('voice_agent_syncs_lease_ck', sql`(lease_until is null) = (lease_token is null)`),
    // Ein widerrufener Stand ist endgueltig und haelt keine Sperre.
    check('voice_agent_syncs_retired_lease_ck', sql`status <> 'retired' or lease_token is null`),
  ],
);
