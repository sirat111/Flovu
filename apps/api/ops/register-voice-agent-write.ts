import { findTenantIdentity } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { registerVoiceAgent } from '@fluvo/module-voice';
import type { RegisterVoiceAgentForTenantResult } from './run-register-voice-agent.js';

// Der Schreibweg von `pnpm voice:register-agent`: in EINER Transaktion der Laufzeitrolle erst pruefen, dass es unter
// der Tenant-ID ein Restaurant gibt, dann den Agenten eintragen. Eine vertippte ID ergibt `tenant_not_found` statt
// eines Agenten ohne Restaurant; eine schon vergebene Agent-ID ergibt `agent_taken`, ohne Auskunft, bei wem.
export async function registerVoiceAgentForTenant(
  tenantId: string,
  agentId: string,
): Promise<RegisterVoiceAgentForTenantResult> {
  return withTenant(tenantId, async (tx): Promise<RegisterVoiceAgentForTenantResult> => {
    if ((await findTenantIdentity(tx)) === undefined)
      return { ok: false, error: 'tenant_not_found' };
    return registerVoiceAgent(tx, { provider: 'retell', provider_agent_id: agentId });
  });
}
