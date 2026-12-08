import { findTenantIdentity } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { syncVoiceAgent, type VoiceAgentSyncDeps } from '@fluvo/module-voice';
import type { SyncVoiceAgentForTenantResult } from './run-sync-voice-agent.js';

// Der Abgleich-Weg von `pnpm voice:sync-agent`: erst prüfen, dass es unter der Tenant-ID ein Restaurant gibt, dann
// abgleichen. Das Anlegen prüft das Restaurant selbst (`createVoiceAgent`). Der Anbieter kommt als Port herein.

export async function syncVoiceAgentForTenant(
  tenantId: string,
  deps: VoiceAgentSyncDeps,
): Promise<SyncVoiceAgentForTenantResult> {
  const known = await withTenant(
    tenantId,
    async (tx) => (await findTenantIdentity(tx)) !== undefined,
  );
  if (!known) return { ok: false, error: 'tenant_not_found' };
  // Von Hand angestoßen: holt auch einen aufgegebenen Abgleich zurück.
  return syncVoiceAgent(deps, tenantId, { trigger: 'command' });
}
