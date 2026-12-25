import { findTenantIdentity } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  publishVoiceAgent,
  type PublishVoiceAgentOptions,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import type { PublishVoiceAgentForTenantResult } from './run-publish-voice-agent.js';

// Der Schreibweg von `pnpm voice:publish-agent`: erst prüfen, dass es unter der Tenant-ID ein Restaurant gibt, dann
// veröffentlichen. Der Anbieter kommt als Port herein.

export async function publishVoiceAgentForTenant(
  tenantId: string,
  deps: VoiceAgentSyncDeps,
  options: PublishVoiceAgentOptions = {},
): Promise<PublishVoiceAgentForTenantResult> {
  const known = await withTenant(
    tenantId,
    async (tx) => (await findTenantIdentity(tx)) !== undefined,
  );
  if (!known) return { ok: false, error: 'tenant_not_found' };
  return publishVoiceAgent(deps, tenantId, options);
}
