import { tenantScope } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import type { PublishVoiceAgentResult } from '@fluvo/schemas';
import type { VoiceAgentRef } from './agent-admin.js';
import {
  at,
  bookPublished,
  bookSpecInvalid,
  fallbackBinding,
  lockSyncRow,
  orderBinding,
  providerError,
  reclaim,
  refOf,
  releasedOnThrow,
  releaseLease,
  specOrInvalid,
  takeLease,
  TENANT,
  TRANSIENT_READ_ERRORS,
  uncertainOf,
  type AgentRoleBinding,
  type SyncRow,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Veröffentlichen per Befehl (ADR 0068): nur ein abgeglichener Entwurf, der dem Soll von jetzt entspricht, und nur nach
// einer Gegenprobe. Der Anbieter wird nie innerhalb einer Datenbank-Transaktion gerufen. Je Rolle unabhängig; der Befehl
// veröffentlicht beide und nennt bei einem Fehler die Rolle.

type PublishStart<S> =
  | { readonly kind: 'done'; readonly result: PublishVoiceAgentResult }
  | {
      readonly kind: 'publish';
      readonly ref: VoiceAgentRef;
      readonly row: SyncRow;
      readonly spec: S;
      readonly token: string;
    };

export interface PublishVoiceAgentOptions {
  // Eine per Befehl wiederhergestellte frühere Fassung durch den Entwurf ersetzen. Ohne diese Ansage bleibt sie in
  // Kraft: Sonst schaltete, wer nur den Notfall-Agenten veröffentlichen will, die zurückgenommene Fassung wieder live.
  readonly replaceRestored?: boolean;
}

export async function publishVoiceAgent(
  deps: VoiceAgentSyncDeps,
  tenantId: string,
  options: PublishVoiceAgentOptions = {},
): Promise<PublishVoiceAgentResult> {
  const order = await publishRole(deps, orderBinding(deps), tenantId, options);
  const fallback = fallbackBinding(deps);
  if (fallback === undefined) return order;
  const fallbackResult = await publishRole(deps, fallback, tenantId, options);
  return combinePublishResults(order, fallbackResult);
}

// Wie `combineSyncResults`, aber fürs Veröffentlichen: Scheitert der Bestell-Agent, trägt sein Fehler das Ergebnis des
// Notfall-Agenten als `fallback` — ob live geschaltet oder gescheitert —, damit keines von beiden verlorengeht.
export function combinePublishResults(
  order: PublishVoiceAgentResult,
  fallback: PublishVoiceAgentResult,
): PublishVoiceAgentResult {
  if (!order.ok) return { ...order, role: 'order', fallback };
  if (!fallback.ok) return { ...fallback, role: 'fallback' };
  return { ...order, fallback };
}

async function publishRole<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  tenantId: string,
  options: PublishVoiceAgentOptions,
): Promise<PublishVoiceAgentResult> {
  const now = deps.now();
  const start = await withTenant(tenantId, async (tx): Promise<PublishStart<S>> => {
    const locked = await lockSyncRow(tx, binding, now);
    if (locked.kind === 'refused') {
      return { kind: 'done', result: { ok: false, error: locked.error } };
    }
    const { agent, row } = locked;
    if (row.rolled_back && options.replaceRestored !== true) {
      return { kind: 'done', result: { ok: false, error: 'restored_in_force' } };
    }
    // Veröffentlicht wird nur, was abgeglichen ist und dem Soll von jetzt entspricht. Lässt sich die Einrichtung nicht
    // mehr bauen, ist der Abgleich aufgegeben, wie bei einem Abgleich per Befehl.
    const spec = await specOrInvalid(tx, binding);
    if (spec === 'spec_invalid') {
      await bookSpecInvalid(tx, row.id, 'command', now);
      return { kind: 'done', result: { ok: false, error: 'spec_invalid' } };
    }
    if (
      row.status !== 'synced' ||
      row.synced_fingerprint !== row.desired_fingerprint ||
      binding.fingerprint(spec) !== row.synced_fingerprint
    ) {
      return { kind: 'done', result: { ok: false, error: 'not_synced' } };
    }
    if (
      row.published_version === row.draft_version &&
      row.published_fingerprint === row.synced_fingerprint
    ) {
      return {
        kind: 'done',
        result: { ok: true, status: 'already_published', published_version: row.draft_version },
      };
    }
    const token = deps.newLeaseToken();
    await takeLease(tx, row.id, token, now);
    return { kind: 'publish', ref: refOf(agent, row), row, spec, token };
  });
  if (start.kind === 'done') return start.result;

  // Vor dem Veröffentlichen zurücklesen: Was live geht, muss genau der abgeglichene Entwurf sein. Wirft der Anbieter,
  // fällt die Sperre wie im Abgleich.
  const { ref, row, spec, token } = start;
  const scope = tenantScope(tenantId);
  const verified = await releasedOnThrow(scope, row.id, token, now, () =>
    binding.admin.readBack(ref, row.draft_version, spec),
  );
  if (!verified.ok) {
    // Sagt die Gegenprobe etwas über den Entwurf (weicht ab, fehlt, unlesbar), gilt er als unbekannt, und der nächste
    // Abgleich schreibt ihn neu; so streng wie beim Nachholen im Abgleich. Nur ein vorübergehender Fehler lässt ihn.
    await withTenant(tenantId, async (tx) => {
      if (TRANSIENT_READ_ERRORS.has(verified.error)) {
        await releaseLease(tx, row.id, token, now);
        return;
      }
      await tx.execute(
        sql`update voice_agent_syncs
               set lease_until = null, lease_token = null, updated_at = ${at(now)},
                   synced_fingerprint = null, status = 'pending',
                   pending_since = coalesce(pending_since, ${at(now)})
             where tenant_id = ${TENANT} and id = ${row.id} and lease_token = ${token}`,
      );
    });
    return { ...providerError(verified), step: 'read_back' };
  }
  const published = await releasedOnThrow(scope, row.id, token, now, () =>
    binding.admin.publish(ref, row.draft_version),
  );

  return withTenant(tenantId, async (tx): Promise<PublishVoiceAgentResult> => {
    const held = await reclaim(tx, row.id, token);
    if (!published.ok) {
      if (held !== undefined) await releaseLease(tx, row.id, token, now);
      return { ...providerError(published), ...uncertainOf(published), step: 'publish' };
    }
    // Veröffentlicht, aber die Sperre gehört inzwischen einem anderen Lauf, oder der Agent wurde widerrufen: nicht
    // buchen. Ein erneuter Aufruf liest den Entwurf zurück, findet ihn veröffentlicht und bucht.
    if (held === undefined) return { ok: false, error: 'lease_lost' };
    await bookPublished(tx, row, binding.frameFingerprint(spec), now);
    return { ok: true, status: 'published', published_version: row.draft_version };
  });
}
