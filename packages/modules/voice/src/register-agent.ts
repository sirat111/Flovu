import { sql, type Tx } from '@fluvo/db';
import {
  ProviderAgentIdSchema,
  type RegisterVoiceAgentResult,
  type VoiceAgentRole,
  type VoiceProviderName,
} from '@fluvo/schemas';

// Ordnet einen Agenten des Anbieters dem Restaurant zu, unter dessen Tenant `tx` laeuft. Die Agent-ID ist ueber alle
// Restaurants eindeutig, auch widerrufen; ist sie vergeben, entsteht nichts (`agent_taken`), ohne Auskunft, bei wem.
// Hat das Restaurant schon einen aktiven Agenten derselben Rolle, entsteht ebenfalls nichts (`agent_exists`,
// Migration 0053). Eine Kennung, die kein Anbieter vergibt, ergibt `invalid_agent_id`, bevor die Datenbank gefragt wird.
export interface RegisterVoiceAgentInput {
  readonly provider: VoiceProviderName;
  readonly provider_agent_id: string;
  // Ohne Angabe der Bestell-Agent.
  readonly role?: VoiceAgentRole;
}

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

export async function registerVoiceAgent(
  tx: Tx,
  input: RegisterVoiceAgentInput,
): Promise<RegisterVoiceAgentResult> {
  const agentId = ProviderAgentIdSchema.safeParse(input.provider_agent_id);
  if (!agentId.success) return { ok: false, error: 'invalid_agent_id' };
  const role = input.role ?? 'order';
  // Ohne Ziel faengt `on conflict` beide Regeln: vergebene Agent-ID und aktiver Agent derselben Rolle.
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into voice_agents (tenant_id, provider, provider_agent_id, role)
        values (${TENANT}, ${input.provider}, ${agentId.data}, ${role})
        on conflict do nothing
        returning id`,
  );
  const row = inserted.rows[0];
  if (row !== undefined) return { ok: true, voice_agent_id: row.id };
  // Nur ein anderer aktiver Agent derselben Rolle heisst `agent_exists`; derselbe noch einmal bleibt `agent_taken`.
  const active = await tx.execute<{ provider_agent_id: string }>(
    sql`select provider_agent_id from voice_agents
         where tenant_id = ${TENANT} and role = ${role} and revoked_at is null`,
  );
  const other = active.rows.some((agent) => agent.provider_agent_id !== agentId.data);
  return { ok: false, error: other ? 'agent_exists' : 'agent_taken' };
}
