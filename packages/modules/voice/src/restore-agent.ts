import { tenantScope } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import type { RestoreVoiceAgentResult } from '@fluvo/schemas';
import type { VoiceAgentRef } from './agent-admin.js';
import {
  keepBookedVersion,
  previousPublication,
  withdrawVersion,
  type Publication,
} from './publications.js';
import {
  at,
  lockSyncRow,
  orderBinding,
  providerError,
  reclaim,
  refOf,
  releasedOnThrow,
  releaseLease,
  takeLease,
  TENANT,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Die vorige veröffentlichte Fassung des Bestell-Agenten wiederherstellen (ADR 0068), etwa bevor der Server
// zurückgerollt wird (ADR 0074). Welche Version ein Anruf hört, sagt fluvo vor dem Abheben; deshalb genügt es, die
// frühere als veröffentlicht zu buchen, sobald der Anbieter sie als veröffentlicht bestätigt. Beim Anbieter ändert sich
// nichts, und der Entwurf bleibt, wie er ist. Danach veröffentlicht kein Takt mehr von selbst; `publishVoiceAgent`
// schaltet den Entwurf nur mit `replaceRestored` wieder live. Die Erinnerung des Tageslaufs zählt ab hier
// (`live_pending_since`) und kommt nach ein bis zwei Tagen.
//
// Nur für den Bestell-Agenten: Eine frühere Fassung des Notfall-Agenten könnte an eine alte Nummer durchstellen.

type RestoreStart =
  | { readonly kind: 'done'; readonly result: RestoreVoiceAgentResult }
  | {
      readonly kind: 'restore';
      readonly ref: VoiceAgentRef;
      readonly rowId: string;
      readonly current: number;
      readonly previous: Publication;
      readonly token: string;
    };

export async function restoreVoiceAgent(
  deps: VoiceAgentSyncDeps,
  tenantId: string,
): Promise<RestoreVoiceAgentResult> {
  const now = deps.now();
  const binding = orderBinding(deps);
  const start = await withTenant(tenantId, async (tx): Promise<RestoreStart> => {
    const locked = await lockSyncRow(tx, binding, now);
    if (locked.kind === 'refused')
      return { kind: 'done', result: { ok: false, error: locked.error } };
    const { agent, row } = locked;
    const current = row.published_version;
    const previous = current === null ? undefined : await previousPublication(tx, row.id, current);
    if (current === null || previous === undefined) {
      return { kind: 'done', result: { ok: false, error: 'no_previous_version' } };
    }
    const token = deps.newLeaseToken();
    await takeLease(tx, row.id, token, now);
    return { kind: 'restore', ref: refOf(agent, row), rowId: row.id, current, previous, token };
  });
  if (start.kind === 'done') return start.result;

  const { ref, rowId, current, previous, token } = start;
  const confirmed = await releasedOnThrow(tenantScope(tenantId), rowId, token, now, () =>
    binding.admin.checkPublished(ref, previous.version),
  );

  return withTenant(tenantId, async (tx): Promise<RestoreVoiceAgentResult> => {
    const held = await reclaim(tx, rowId, token);
    if (!confirmed.ok) {
      if (held !== undefined) await releaseLease(tx, rowId, token, now);
      return providerError(confirmed);
    }
    if (held === undefined) return { ok: false, error: 'lease_lost' };
    await keepBookedVersion(tx, rowId);
    await withdrawVersion(tx, rowId, current, now);
    await tx.execute(
      sql`update voice_agent_syncs
             set published_version = ${previous.version}, published_fingerprint = ${previous.fingerprint},
                 published_template_version = ${previous.template_version},
                 published_frame_fingerprint = ${previous.frame_fingerprint}, published_at = ${at(now)},
                 live_pending_since = ${at(now)},
                 lease_until = null, lease_token = null, updated_at = ${at(now)}
           where tenant_id = ${TENANT} and id = ${rowId}`,
    );
    return {
      ok: true,
      restored_version: previous.version,
      withdrawn_version: current,
      template_version: previous.template_version,
    };
  });
}
