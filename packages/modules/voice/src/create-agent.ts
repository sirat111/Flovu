import { classifyHandlerError, findTenantIdentity } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import type { AgentSpec, CreateVoiceAgentResult, VoiceAgentOrphans } from '@fluvo/schemas';
import type { VoiceAgentLeftovers, VoiceAgentRef } from './agent-admin.js';
import { agentSpecFingerprint } from './agent-spec.js';
import { registerVoiceAgent } from './register-agent.js';
import {
  activeAgent,
  at,
  currentFingerprint,
  providerError,
  specOrInvalid,
  syncBackoffAfter,
  TENANT,
  uncertainOf,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Anlegen des Agenten eines Restaurants beim Anbieter (ADR 0068) und Eintrag mit erstem Abgleich-Stand.

function orphansOf(leftovers: VoiceAgentLeftovers): VoiceAgentOrphans {
  if (leftovers.flowId === undefined) return { provider_agent_id: leftovers.agentId };
  return leftovers.agentId === undefined
    ? { provider_flow_id: leftovers.flowId }
    : { provider_flow_id: leftovers.flowId, provider_agent_id: leftovers.agentId };
}

export async function createVoiceAgent(
  deps: VoiceAgentSyncDeps,
  tenantId: string,
): Promise<CreateVoiceAgentResult> {
  const now = deps.now();
  const prepared = await withTenant(
    tenantId,
    async (
      tx,
    ): Promise<
      | { readonly ok: true; readonly spec: AgentSpec }
      | {
          readonly ok: false;
          readonly error: 'tenant_not_found' | 'agent_exists' | 'spec_invalid';
        }
    > => {
      if ((await findTenantIdentity(tx)) === undefined)
        return { ok: false, error: 'tenant_not_found' };
      if ((await activeAgent(tx, deps)) !== undefined) return { ok: false, error: 'agent_exists' };
      const spec = await specOrInvalid(tx, deps);
      return spec === 'spec_invalid' ? { ok: false, error: spec } : { ok: true, spec };
    },
  );
  if (!prepared.ok) return prepared;

  const { spec } = prepared;
  const created = await deps.admin.createAgent(spec);
  if (!created.ok) {
    return {
      ...providerError(created),
      ...uncertainOf(created),
      ...(created.leftovers === undefined ? {} : { orphaned: orphansOf(created.leftovers) }),
    };
  }
  const ref: VoiceAgentRef = { agentId: created.agentId, flowId: created.flowId };
  // Ab hier liegt beim Anbieter ein Agent. Was jetzt noch unerwartet scheitert (Gegenprobe, Lesen der Karte, Eintrag),
  // darf die Kennungen nicht verlieren: Sie kommen als Ergebnis zurück, damit sie von Hand gelöscht werden können.
  const progress = { committing: false };
  try {
    return await registerCreated(deps, tenantId, spec, created, now, progress);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    // Scheiterte erst das Abschließen der Transaktion, ist offen, ob der Eintrag gelang. Vom Fehler gehen nur Klasse und
    // SQLSTATE hinaus, nie sein Text.
    const cause = classifyHandlerError(error);
    return {
      ok: false,
      error: 'not_registered',
      orphaned: orphansOf(ref),
      ...(progress.committing ? { uncertain: true as const } : {}),
      error_class: cause.errorClass,
      ...(cause.errorClass === 'database' ? { sqlstate: cause.sqlstate } : {}),
    };
  }
}

// Gegenprobe des neuen Agenten und Eintrag in `voice_agents` und `voice_agent_syncs`.
async function registerCreated(
  deps: VoiceAgentSyncDeps,
  tenantId: string,
  spec: AgentSpec,
  created: { readonly agentId: string; readonly flowId: string; readonly draftVersion: number },
  now: Date,
  progress: { committing: boolean },
): Promise<CreateVoiceAgentResult> {
  const ref: VoiceAgentRef = { agentId: created.agentId, flowId: created.flowId };
  const verified = await deps.admin.readBack(ref, created.draftVersion, spec);
  const written = agentSpecFingerprint(spec);

  return withTenant(tenantId, async (tx): Promise<CreateVoiceAgentResult> => {
    const registered = await registerVoiceAgent(tx, {
      provider: deps.admin.provider,
      provider_agent_id: created.agentId,
    });
    if (!registered.ok) {
      // Was der Anbieter angelegt hat, bleibt dort ohne Eintrag hier: ohne Nummer harmlos, aber von Hand zu löschen.
      const orphaned = orphansOf(ref);
      if (registered.error === 'invalid_agent_id') {
        return { ok: false, error: 'provider_error', code: 'unexpected_response', orphaned };
      }
      return { ok: false, error: registered.error, orphaned };
    }
    // Die Karte kann sich während des Anlegens geändert haben: Abgeglichen ist nur, was jetzt noch gilt. Lässt sie sich
    // nicht mehr bauen, bleibt der Stand offen, und der nächste Abgleich gibt mit `spec_invalid` auf.
    const current = await currentFingerprint(tx, deps);
    const synced = verified.ok && current === written;
    // Eine gescheiterte Gegenprobe zählt als erster Versuch; nach einem Fehler, den Warten nicht behebt, aufgegeben. Das
    // Aufgeben gilt als gemeldet: Der Befehl gibt den Fehler selbst aus.
    const backoff = verified.ok ? undefined : syncBackoffAfter(1, verified.error);
    const status = synced ? 'synced' : backoff?.next === 'failed' ? 'failed' : 'pending';
    const nextAttempt =
      backoff?.next === 'retry'
        ? at(new Date(now.getTime() + backoff.delaySeconds * 1000))
        : sql`null`;
    await tx.execute(
      sql`insert into voice_agent_syncs
            (tenant_id, voice_agent_id, provider_flow_id, draft_version, template_version,
             desired_fingerprint, synced_fingerprint, status, pending_since, checked_at, synced_at,
             attempts, last_error_code, next_attempt_at, reported_at, created_at, updated_at)
          values (${TENANT}, ${registered.voice_agent_id}, ${created.flowId}, ${created.draftVersion},
             ${deps.admin.templateVersion}, ${current ?? written}, ${verified.ok ? written : null},
             ${status}, ${synced ? null : now.toISOString()}::timestamptz,
             ${at(now)}, ${verified.ok ? now.toISOString() : null}::timestamptz, ${verified.ok ? 0 : 1},
             ${verified.ok ? null : verified.error}, ${nextAttempt},
             ${status === 'failed' ? now.toISOString() : null}::timestamptz, ${at(now)}, ${at(now)})`,
    );
    progress.committing = true;
    return {
      ok: true,
      voice_agent_id: registered.voice_agent_id,
      provider_agent_id: created.agentId,
      status,
      ...(verified.ok ? {} : { read_back_error: verified.error }),
      ...(verified.ok || verified.httpStatus === undefined
        ? {}
        : { read_back_http_status: verified.httpStatus }),
    };
  });
}
