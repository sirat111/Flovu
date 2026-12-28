import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';

// Test-Seeds der Telefon-KI (`voice_agents`, `voice_calls`) als Eigentuemer-Rolle unter dem Tenant der Zeile, damit
// die RLS-Policy aktiv bleibt. Agent- und Anruf-IDs sind erfunden und je Aufruf neu, damit sich Testdateien in derselben
// Datenbank nicht stoeren.

// Eine erfundene Kennung im Format der Anbieter-IDs (`^[A-Za-z0-9_-]{1,128}$`).
export function fakeProviderId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

export async function seedVoiceAgent(
  migrator: Client,
  tenantId: string,
  opts: {
    readonly providerAgentId?: string;
    readonly revokedAt?: Date;
    // Ohne Angabe der Standard der Tabelle (`order`).
    readonly role?: string;
    // Mit Angabe steht auch ein Abgleich-Stand dazu, der diese Version als veröffentlicht führt.
    readonly publishedVersion?: number;
    readonly publishedTemplateVersion?: number;
  } = {},
): Promise<{ readonly id: string; readonly providerAgentId: string }> {
  const id = randomUUID();
  const providerAgentId = opts.providerAgentId ?? fakeProviderId('agent_test');
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into voice_agents (id, tenant_id, provider, provider_agent_id, revoked_at, role)
       values ($1, $2, 'retell', $3, $4, coalesce($5, 'order'))`,
      [id, tenantId, providerAgentId, opts.revokedAt ?? null, opts.role ?? null],
    );
  });
  if (opts.publishedVersion !== undefined) {
    await seedVoiceAgentSync(migrator, tenantId, id, {
      draftVersion: opts.publishedVersion,
      publishedVersion: opts.publishedVersion,
      ...(opts.publishedTemplateVersion === undefined
        ? {}
        : { publishedTemplateVersion: opts.publishedTemplateVersion }),
    });
  }
  return { id, providerAgentId };
}

export interface VoiceCallRow {
  readonly tenant_id: string;
  readonly provider: string;
  readonly provider_call_id: string;
  readonly started_at: Date | null;
  readonly ended_at: Date | null;
  readonly duration_seconds: number | null;
  readonly outcome: string | null;
}

// Alle Anrufe eines Restaurants, gelesen unter dessen Tenant.
export async function voiceCallsOf(
  migrator: Client,
  tenantId: string,
): Promise<readonly VoiceCallRow[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<VoiceCallRow>(
      `select tenant_id, provider, provider_call_id, started_at, ended_at, duration_seconds, outcome
         from voice_calls order by created_at, provider_call_id`,
    );
    return res.rows;
  });
}

// Die Entscheidung vor dem Abheben zu einem Anruf, gelesen unter dem Tenant; `undefined`, wenn es keine Zeile gibt.
export async function voiceCallDecisionOf(
  migrator: Client,
  tenantId: string,
  callId: string,
): Promise<string | null | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ webhook_decision: string | null }>(
      `select webhook_decision from voice_calls where provider_call_id = $1`,
      [callId],
    );
    return res.rows[0]?.webhook_decision;
  });
}

// Jede Spalte jeder Zeile eines Restaurants als Text, fuer die Suche nach Personendaten.
export async function voiceCallsAsText(migrator: Client, tenantId: string): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query(`select * from voice_calls`);
    return JSON.stringify(res.rows);
  });
}

// Ein erfundener Fingerabdruck im Format SHA-256 in Hex.
export function fakeFingerprint(digit: string): string {
  return digit.repeat(64);
}

export interface SeedVoiceAgentSyncOptions {
  readonly providerFlowId?: string;
  readonly status?: 'pending' | 'synced' | 'failed' | 'retired';
  readonly draftVersion?: number;
  readonly templateVersion?: number;
  readonly desiredFingerprint?: string;
  readonly syncedFingerprint?: string | null;
  // Zuletzt veröffentlichte Version samt ihrer übrigen Angaben (erfunden); ohne Angabe nie veröffentlicht.
  readonly publishedVersion?: number;
  readonly publishedFingerprint?: string;
  // Vorlagen-Version der veröffentlichten Fassung; ohne Angabe die des Entwurfs.
  readonly publishedTemplateVersion?: number;
}

// Ein Abgleich-Stand (`voice_agent_syncs`) zu einem Agenten, als Eigentuemer unter dem Tenant der Zeile.
export async function seedVoiceAgentSync(
  migrator: Client,
  tenantId: string,
  voiceAgentId: string,
  opts: SeedVoiceAgentSyncOptions = {},
): Promise<{ readonly id: string; readonly providerFlowId: string }> {
  const id = randomUUID();
  const providerFlowId = opts.providerFlowId ?? fakeProviderId('conversation_flow_test');
  const desired = opts.desiredFingerprint ?? fakeFingerprint('a');
  const published = opts.publishedVersion ?? null;
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into voice_agent_syncs
         (id, tenant_id, voice_agent_id, provider_flow_id, draft_version, template_version,
          desired_fingerprint, synced_fingerprint, status, published_version, published_fingerprint,
          published_template_version, published_frame_fingerprint, published_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        tenantId,
        voiceAgentId,
        providerFlowId,
        opts.draftVersion ?? 0,
        opts.templateVersion ?? 1,
        desired,
        opts.syncedFingerprint === undefined ? desired : opts.syncedFingerprint,
        opts.status ?? 'synced',
        published,
        published === null ? null : (opts.publishedFingerprint ?? desired),
        published === null ? null : (opts.publishedTemplateVersion ?? opts.templateVersion ?? 1),
        published === null ? null : fakeFingerprint('f'),
        published === null ? null : new Date('2026-12-01T08:00:00.000Z'),
      ],
    );
  });
  return { id, providerFlowId };
}

// Jede Spalte des juengsten Abgleich-Stands eines Restaurants, gelesen unter dessen Tenant; `undefined`, wenn es keinen
// gibt.
export async function voiceAgentSyncOf(
  migrator: Client,
  tenantId: string,
): Promise<Record<string, unknown> | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<Record<string, unknown>>(
      `select * from voice_agent_syncs where tenant_id = $1 order by created_at desc, id limit 1`,
      [tenantId],
    );
    return res.rows[0];
  });
}

// Alle Zeilen der Telefon-KI eines Restaurants, gelesen unter dessen Tenant: Agenten und Abgleich-Stände.
export async function voiceAgentRowsOf(
  migrator: Client,
  tenantId: string,
): Promise<{
  readonly agents: readonly Record<string, unknown>[];
  readonly syncs: readonly Record<string, unknown>[];
}> {
  return runAsTenant(migrator, tenantId, async () => {
    const agents = await migrator.query<Record<string, unknown>>(
      `select * from voice_agents where tenant_id = $1 order by created_at, id`,
      [tenantId],
    );
    const syncs = await migrator.query<Record<string, unknown>>(
      `select * from voice_agent_syncs where tenant_id = $1 order by created_at, id`,
      [tenantId],
    );
    return { agents: agents.rows, syncs: syncs.rows };
  });
}

export interface SeedDueVoiceSyncOptions {
  readonly status?: 'pending' | 'synced' | 'failed' | 'retired';
  readonly templateVersion?: number;
  readonly changedAt?: Date | null;
  readonly pendingSince?: Date | null;
  readonly checkedAt?: Date | null;
  readonly nextAttemptAt?: Date | null;
  readonly leaseUntil?: Date | null;
  readonly updatedAt?: Date;
  readonly lastErrorCode?: string | null;
  // Nur gesetzt, wenn angegeben: Die Spalte gibt es erst ab Migration 0054.
  readonly reportedAt?: Date | null;
  // Rolle und Widerruf des Agenten; ohne Angabe ein aktiver Bestell-Agent.
  readonly role?: 'order' | 'fallback';
  readonly revokedAt?: Date;
}

// Ein Agent mit Abgleich-Stand, dessen Zeiten der Test vollständig bestimmt, als Eigentümer unter dem Tenant der Zeile.
// Für die Frage, wann ein Abgleich fällig ist; die Fingerabdrücke sind erfunden.
export async function seedDueVoiceSync(
  migrator: Client,
  tenantId: string,
  opts: SeedDueVoiceSyncOptions = {},
): Promise<{ readonly id: string; readonly voiceAgentId: string }> {
  const agent = await seedVoiceAgent(migrator, tenantId, {
    ...(opts.role === undefined ? {} : { role: opts.role }),
    ...(opts.revokedAt === undefined ? {} : { revokedAt: opts.revokedAt }),
  });
  const id = randomUUID();
  const columns: [string, unknown][] = [
    ['id', id],
    ['tenant_id', tenantId],
    ['voice_agent_id', agent.id],
    ['provider_flow_id', fakeProviderId('conversation_flow_due')],
    ['draft_version', 0],
    ['template_version', opts.templateVersion ?? 1],
    ['desired_fingerprint', fakeFingerprint('d')],
    ['synced_fingerprint', opts.status === 'synced' ? fakeFingerprint('d') : null],
    ['status', opts.status ?? 'pending'],
    ['changed_at', opts.changedAt ?? null],
    ['pending_since', opts.pendingSince ?? null],
    ['checked_at', opts.checkedAt ?? null],
    ['next_attempt_at', opts.nextAttemptAt ?? null],
    ['lease_until', opts.leaseUntil ?? null],
    [
      'lease_token',
      opts.leaseUntil === undefined || opts.leaseUntil === null ? null : 'lease_test',
    ],
    ['last_error_code', opts.lastErrorCode ?? (opts.status === 'failed' ? 'server_error' : null)],
    ['updated_at', opts.updatedAt ?? new Date()],
  ];
  if (opts.reportedAt !== undefined) columns.push(['reported_at', opts.reportedAt]);
  const names = columns.map(([name]) => name).join(', ');
  const params = columns.map((_, i) => `$${i + 1}`).join(', ');
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into voice_agent_syncs (${names}) values (${params})`,
      columns.map(([, value]) => value),
    );
  });
  return { id, voiceAgentId: agent.id };
}

export interface VoicePublicationRow {
  readonly version: number;
  readonly fingerprint: string;
  readonly template_version: number;
  readonly withdrawn: boolean;
}

// Die festgehaltenen veröffentlichten Fassungen eines Restaurants, gelesen unter dessen Tenant, älteste Version zuerst.
export async function voicePublicationsOf(
  migrator: Client,
  tenantId: string,
): Promise<readonly VoicePublicationRow[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<VoicePublicationRow>(
      `select version, fingerprint, template_version, withdrawn_at is not null as withdrawn
         from voice_agent_publications where tenant_id = $1 order by version`,
      [tenantId],
    );
    return res.rows;
  });
}
