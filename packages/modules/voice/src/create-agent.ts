import { classifyHandlerError, findTenantIdentity } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import type {
  CreateVoiceAgentResult,
  VoiceAgentAdminError,
  VoiceAgentOrphans,
  VoiceAgentRole,
  VoiceAgentSyncStatus,
} from '@fluvo/schemas';
import type { VoiceAgentLeftovers, VoiceAgentRef } from './agent-admin.js';
import { registerVoiceAgent } from './register-agent.js';
import {
  activeAgent,
  at,
  currentFingerprint,
  fallbackBinding,
  menuNamesLeftOutOf,
  orderBinding,
  providerError,
  specOrInvalid,
  syncBackoffAfter,
  TENANT,
  uncertainOf,
  type AgentRoleBinding,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Anlegen der Agenten eines Restaurants beim Anbieter (ADR 0068) und Eintrag mit erstem Abgleich-Stand. Je Rolle ein
// eigener Agent, jeder unabhängig angelegt und abgeglichen: Ohne den Notfall-Teil in den Abhängigkeiten gibt es nur den
// Bestell-Agenten; mit ihm legt ein Lauf beide an. Scheitert einer, nennt das Ergebnis die Rolle.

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
  const order = orderBinding(deps);
  const fallback = fallbackBinding(deps);
  if (fallback === undefined) return createAgentForRole(deps, order, tenantId);
  return createBoth(deps, order, fallback, tenantId);
}

// Eine kurze Zusammenfassung eines Agenten: seine Kennungen, der Status seines Abgleich-Stands und, wenn beim Anlegen
// die Gegenprobe scheiterte, deren Code und HTTP-Status — damit der Fehler des Notfall-Agenten nicht verlorengeht.
interface AgentSummary {
  readonly voice_agent_id: string;
  readonly provider_agent_id: string;
  readonly status: 'synced' | 'pending' | 'failed';
  readonly read_back_error?: VoiceAgentAdminError;
  readonly read_back_http_status?: number;
}

// Anlegen beider Agenten: Erst prüft ein Lauf ohne den Anbieter, ob überhaupt etwas anzulegen ist und ob sich beide
// Spezifikationen bauen lassen; so entsteht beim Anbieter nichts, wenn schon die zweite Nummer fehlt. Dann legt er
// nacheinander an, was fehlt, und fasst beide Agenten zusammen.
async function createBoth(
  deps: VoiceAgentSyncDeps,
  order: AgentRoleBinding,
  fallback: AgentRoleBinding<unknown>,
  tenantId: string,
): Promise<CreateVoiceAgentResult> {
  const prepared = await withTenant(
    tenantId,
    async (
      tx,
    ): Promise<
      | { readonly ok: true; readonly orderExists: boolean; readonly fallbackExists: boolean }
      | {
          readonly ok: false;
          readonly error: 'tenant_not_found' | 'agent_exists' | 'spec_invalid';
          readonly role?: VoiceAgentRole;
        }
    > => {
      if ((await findTenantIdentity(tx)) === undefined)
        return { ok: false, error: 'tenant_not_found' };
      const orderExists = (await activeAgent(tx, order)) !== undefined;
      const fallbackExists = (await activeAgent(tx, fallback)) !== undefined;
      if (orderExists && fallbackExists) return { ok: false, error: 'agent_exists' };
      if (!orderExists && (await specOrInvalid(tx, order)) === 'spec_invalid')
        return { ok: false, error: 'spec_invalid', role: 'order' };
      if (!fallbackExists && (await specOrInvalid(tx, fallback)) === 'spec_invalid')
        return { ok: false, error: 'spec_invalid', role: 'fallback' };
      return { ok: true, orderExists, fallbackExists };
    },
  );
  if (!prepared.ok) return prepared;

  const orderAgent = await ensureAgent(deps, order, tenantId, prepared.orderExists);
  if (!orderAgent.ok) return { ...orderAgent.failure, role: 'order' };

  const fallbackAgent = await ensureAgent(deps, fallback, tenantId, prepared.fallbackExists);
  if (!fallbackAgent.ok) {
    // Scheitert der Notfall-Agent, ist der neu angelegte Bestell-Agent eingetragen; war seine Gegenprobe gescheitert,
    // muss ihr Fehler überleben, damit der Befehl ihn trotzdem ausgibt.
    return { ...fallbackAgent.failure, role: 'fallback', ...orderReadBackOf(orderAgent.summary) };
  }

  return {
    ok: true,
    voice_agent_id: orderAgent.summary.voice_agent_id,
    provider_agent_id: orderAgent.summary.provider_agent_id,
    status: orderAgent.summary.status,
    ...readBackOf(orderAgent.summary),
    ...(orderAgent.menuNamesLeftOut ? { menu_names_left_out: true as const } : {}),
    fallback: fallbackAgent.summary,
  };
}

// Die Gegenprobe-Felder einer Zusammenfassung, nur wenn gesetzt: So steht beim Bestell-Agenten oben im Ergebnis, was
// seine Gegenprobe meldete; der Notfall-Agent trägt seine in `fallback`.
function readBackOf(summary: AgentSummary): {
  read_back_error?: VoiceAgentAdminError;
  read_back_http_status?: number;
} {
  return {
    ...(summary.read_back_error === undefined ? {} : { read_back_error: summary.read_back_error }),
    ...(summary.read_back_http_status === undefined
      ? {}
      : { read_back_http_status: summary.read_back_http_status }),
  };
}

// Dieselben Gegenprobe-Felder des Bestell-Agenten, aber als `order_read_back_*` an einem gescheiterten Gesamtergebnis:
// So steht die Warnung zum neu angelegten Bestell-Agenten auch dann im Ergebnis, wenn der Notfall-Agent scheiterte.
function orderReadBackOf(summary: AgentSummary): {
  order_read_back_error?: VoiceAgentAdminError;
  order_read_back_http_status?: number;
} {
  return {
    ...(summary.read_back_error === undefined
      ? {}
      : { order_read_back_error: summary.read_back_error }),
    ...(summary.read_back_http_status === undefined
      ? {}
      : { order_read_back_http_status: summary.read_back_http_status }),
  };
}

type CreateFailure = Exclude<CreateVoiceAgentResult, { ok: true }>;

// Ein vorhandener Agent wird nur zusammengefasst, ein fehlender angelegt; beides mündet in dieselbe Zusammenfassung oder
// in den Fehler des Anlegens.
async function ensureAgent<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  tenantId: string,
  exists: boolean,
): Promise<
  | {
      readonly ok: true;
      readonly summary: AgentSummary;
      readonly menuNamesLeftOut: boolean;
    }
  | { readonly ok: false; readonly failure: CreateFailure }
> {
  if (exists) return { ok: true, ...(await existingAgent(tenantId, binding)) };
  const result = await createAgentForRole(deps, binding, tenantId);
  if (!result.ok) return { ok: false, failure: result };
  return {
    ok: true,
    summary: {
      voice_agent_id: result.voice_agent_id,
      provider_agent_id: result.provider_agent_id,
      status: result.status,
      ...(result.read_back_error === undefined ? {} : { read_back_error: result.read_back_error }),
      ...(result.read_back_http_status === undefined
        ? {}
        : { read_back_http_status: result.read_back_http_status }),
    },
    menuNamesLeftOut: result.menu_names_left_out === true,
  };
}

// Kennungen und Abgleich-Status eines schon vorhandenen aktiven Agenten; ein aktiver Agent hat immer einen Stand. Dazu,
// ob seine Karte für die Anweisungen zu groß ist.
async function existingAgent(
  tenantId: string,
  binding: AgentRoleBinding<unknown>,
): Promise<{ readonly summary: AgentSummary; readonly menuNamesLeftOut: boolean }> {
  return withTenant(tenantId, async (tx) => {
    const agent = await activeAgent(tx, binding);
    if (agent === undefined) throw new Error('createVoiceAgent: active agent vanished');
    const res = await tx.execute<{ status: VoiceAgentSyncStatus }>(
      sql`select status from voice_agent_syncs
           where tenant_id = ${TENANT} and voice_agent_id = ${agent.id}`,
    );
    const status = res.rows[0]?.status;
    // Ein aktiver Agent hat nie einen widerrufenen Stand; sonst stimmt etwas nicht.
    if (status === undefined || status === 'retired')
      throw new Error('createVoiceAgent: agent without a usable sync state');
    const spec = await specOrInvalid(tx, binding);
    return {
      summary: { voice_agent_id: agent.id, provider_agent_id: agent.provider_agent_id, status },
      menuNamesLeftOut: spec !== 'spec_invalid' && binding.admin.menuNamesLeftOut(spec),
    };
  });
}

async function createAgentForRole<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  tenantId: string,
): Promise<CreateVoiceAgentResult> {
  const now = deps.now();
  const prepared = await withTenant(
    tenantId,
    async (
      tx,
    ): Promise<
      | { readonly ok: true; readonly spec: S }
      | {
          readonly ok: false;
          readonly error: 'tenant_not_found' | 'agent_exists' | 'spec_invalid';
        }
    > => {
      if ((await findTenantIdentity(tx)) === undefined)
        return { ok: false, error: 'tenant_not_found' };
      if ((await activeAgent(tx, binding)) !== undefined)
        return { ok: false, error: 'agent_exists' };
      const spec = await specOrInvalid(tx, binding);
      return spec === 'spec_invalid'
        ? { ok: false, error: 'spec_invalid' as const }
        : { ok: true, spec };
    },
  );
  if (!prepared.ok) return prepared;

  const { spec } = prepared;
  const created = await binding.admin.createAgent(spec);
  if (!created.ok) {
    return {
      ...providerError(created),
      ...uncertainOf(created),
      ...(created.leftovers === undefined ? {} : { orphaned: orphansOf(created.leftovers) }),
    };
  }
  const ref: VoiceAgentRef = { agentId: created.agentId, flowId: created.flowId };
  // Ab hier liegt beim Anbieter ein Agent. Was jetzt noch unerwartet scheitert (Gegenprobe, Lesen des Soll, Eintrag),
  // darf die Kennungen nicht verlieren: Sie kommen als Ergebnis zurück, damit sie von Hand gelöscht werden können.
  const progress = { committing: false };
  try {
    return await registerCreated(deps, binding, tenantId, spec, created, now, progress);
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
async function registerCreated<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  tenantId: string,
  spec: S,
  created: { readonly agentId: string; readonly flowId: string; readonly draftVersion: number },
  now: Date,
  progress: { committing: boolean },
): Promise<CreateVoiceAgentResult> {
  const ref: VoiceAgentRef = { agentId: created.agentId, flowId: created.flowId };
  const verified = await binding.admin.readBack(ref, created.draftVersion, spec);
  const written = binding.fingerprint(spec);

  return withTenant(tenantId, async (tx): Promise<CreateVoiceAgentResult> => {
    const registered = await registerVoiceAgent(tx, {
      provider: binding.admin.provider,
      provider_agent_id: created.agentId,
      role: binding.role,
    });
    if (!registered.ok) {
      // Was der Anbieter angelegt hat, bleibt dort ohne Eintrag hier: ohne Nummer harmlos, aber von Hand zu löschen.
      const orphaned = orphansOf(ref);
      if (registered.error === 'invalid_agent_id') {
        return { ok: false, error: 'provider_error', code: 'unexpected_response', orphaned };
      }
      return { ok: false, error: registered.error, orphaned };
    }
    // Der Soll-Stand kann sich während des Anlegens geändert haben: Abgeglichen ist nur, was jetzt noch gilt. Lässt er
    // sich nicht mehr bauen, bleibt der Stand offen, und der nächste Abgleich gibt mit `spec_invalid` auf.
    const current = await currentFingerprint(tx, binding);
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
             ${binding.admin.templateVersion}, ${current ?? written}, ${verified.ok ? written : null},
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
      ...menuNamesLeftOutOf(binding, spec),
    };
  });
}
