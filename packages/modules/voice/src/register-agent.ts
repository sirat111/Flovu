import { sql, type Tx } from '@fluvo/db';
import {
  ProviderAgentIdSchema,
  type RegisterVoiceAgentResult,
  type VoiceProviderName,
} from '@fluvo/schemas';

// Ordnet einen Agenten des Anbieters dem Restaurant zu, unter dessen Tenant `tx` laeuft. Die Agent-ID ist ueber alle
// Restaurants eindeutig, auch widerrufen; ist sie vergeben, entsteht nichts (`agent_taken`), ohne Auskunft, bei wem.
// Eine Kennung, die kein Anbieter vergibt, ergibt `invalid_agent_id`, bevor die Datenbank gefragt wird.
export interface RegisterVoiceAgentInput {
  readonly provider: VoiceProviderName;
  readonly provider_agent_id: string;
}

export async function registerVoiceAgent(
  tx: Tx,
  input: RegisterVoiceAgentInput,
): Promise<RegisterVoiceAgentResult> {
  const agentId = ProviderAgentIdSchema.safeParse(input.provider_agent_id);
  if (!agentId.success) return { ok: false, error: 'invalid_agent_id' };
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into voice_agents (tenant_id, provider, provider_agent_id)
        values (current_setting('app.tenant_id')::uuid, ${input.provider}, ${agentId.data})
        on conflict (provider, provider_agent_id) do nothing
        returning id`,
  );
  const row = inserted.rows[0];
  return row === undefined
    ? { ok: false, error: 'agent_taken' }
    : { ok: true, voice_agent_id: row.id };
}
