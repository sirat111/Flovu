import { findTenantIdentity } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { revokeVoiceAgent } from '@fluvo/module-voice';
import type { RevokeVoiceAgentForTenantResult } from './run-revoke-voice-agent.js';

// Der Schreibweg von `pnpm voice:revoke-agent`: in EINER Transaktion der Laufzeitrolle unter dem Tenant pruefen, dass
// es das Restaurant gibt, dann den Agenten zum hereingereichten Zeitpunkt widerrufen. Eine vertippte Tenant-ID ergibt
// `tenant_not_found`; der Agent eines anderen Restaurants ist unter diesem Tenant unsichtbar und ergibt `not_found`.
export async function revokeVoiceAgentForTenant(
  tenantId: string,
  agentId: string,
  now: Date,
): Promise<RevokeVoiceAgentForTenantResult> {
  return withTenant(tenantId, async (tx): Promise<RevokeVoiceAgentForTenantResult> => {
    if ((await findTenantIdentity(tx)) === undefined)
      return { ok: false, error: 'tenant_not_found' };
    return revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: agentId }, now);
  });
}
