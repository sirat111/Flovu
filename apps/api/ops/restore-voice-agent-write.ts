import { findTenantIdentity } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { restoreVoiceAgent, type VoiceAgentSyncDeps } from '@fluvo/module-voice';
import type { RestoreVoiceAgentForTenantResult } from './run-restore-voice-agent.js';

// Der Schreibweg von `pnpm voice:restore-agent`: erst prüfen, dass es unter der Tenant-ID ein Restaurant gibt, dann
// wiederherstellen. Der Anbieter kommt als Port herein.

export async function restoreVoiceAgentForTenant(
  tenantId: string,
  deps: VoiceAgentSyncDeps,
): Promise<RestoreVoiceAgentForTenantResult> {
  const known = await withTenant(
    tenantId,
    async (tx) => (await findTenantIdentity(tx)) !== undefined,
  );
  if (!known) return { ok: false, error: 'tenant_not_found' };
  return restoreVoiceAgent(deps, tenantId);
}
