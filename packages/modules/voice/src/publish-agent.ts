import { tenantScope } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import type { AgentSpec, PublishVoiceAgentResult } from '@fluvo/schemas';
import type { VoiceAgentRef } from './agent-admin.js';
import { agentSpecFingerprint } from './agent-spec.js';
import {
  at,
  bookPublished,
  bookSpecInvalid,
  lockSyncRow,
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
  type SyncRow,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Veröffentlichen per Befehl (ADR 0068): nur ein abgeglichener Entwurf, der der Karte von jetzt entspricht, und nur nach
// einer Gegenprobe. Der Anbieter wird nie innerhalb einer Datenbank-Transaktion gerufen.

type PublishStart =
  | { readonly kind: 'done'; readonly result: PublishVoiceAgentResult }
  | {
      readonly kind: 'publish';
      readonly ref: VoiceAgentRef;
      readonly row: SyncRow;
      readonly spec: AgentSpec;
      readonly token: string;
    };

export async function publishVoiceAgent(
  deps: VoiceAgentSyncDeps,
  tenantId: string,
): Promise<PublishVoiceAgentResult> {
  const now = deps.now();
  const start = await withTenant(tenantId, async (tx): Promise<PublishStart> => {
    const locked = await lockSyncRow(tx, deps, now);
    if (locked.kind === 'refused') {
      return { kind: 'done', result: { ok: false, error: locked.error } };
    }
    const { agent, row } = locked;
    // Veröffentlicht wird nur, was abgeglichen ist und der Karte von jetzt entspricht. Lässt sich die Einrichtung nicht
    // mehr bauen, ist der Abgleich aufgegeben, wie bei einem Abgleich per Befehl.
    const spec = await specOrInvalid(tx, deps);
    if (spec === 'spec_invalid') {
      await bookSpecInvalid(tx, row.id, 'command', now);
      return { kind: 'done', result: { ok: false, error: 'spec_invalid' } };
    }
    if (
      row.status !== 'synced' ||
      row.synced_fingerprint !== row.desired_fingerprint ||
      agentSpecFingerprint(spec) !== row.synced_fingerprint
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
    deps.admin.readBack(ref, row.draft_version, spec),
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
    deps.admin.publish(ref, row.draft_version),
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
    await bookPublished(tx, row, spec, now);
    return { ok: true, status: 'published', published_version: row.draft_version };
  });
}
