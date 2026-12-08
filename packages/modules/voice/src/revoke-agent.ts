import { sql, type Tx } from '@fluvo/db';
import {
  ProviderAgentIdSchema,
  type RevokeVoiceAgentResult,
  type VoiceProviderName,
} from '@fluvo/schemas';

// Widerruft einen Agenten des Anbieters beim Restaurant, unter dessen Tenant `tx` laeuft (Migration 0050: Widerruf
// endgueltig, nur nicht widerrufene Agenten des eigenen Tenants). Die Uhr kommt herein. Ein Agent eines anderen
// Restaurants ist unter diesem Tenant unsichtbar und ergibt `not_found` wie ein unbekannter. In derselben Transaktion
// geht der Abgleich-Stand des Agenten auf `retired` (Migration 0053): Danach ruht der Abgleich endgueltig.
export interface RevokeVoiceAgentInput {
  readonly provider: VoiceProviderName;
  readonly provider_agent_id: string;
}

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

export async function revokeVoiceAgent(
  tx: Tx,
  input: RevokeVoiceAgentInput,
  now: Date,
): Promise<RevokeVoiceAgentResult> {
  const agentId = ProviderAgentIdSchema.safeParse(input.provider_agent_id);
  if (!agentId.success) return { ok: false, error: 'invalid_agent_id' };
  const revoked = await tx.execute<{ id: string }>(
    sql`update voice_agents set revoked_at = ${now.toISOString()}::timestamptz
         where tenant_id = ${TENANT} and provider = ${input.provider}
           and provider_agent_id = ${agentId.data} and revoked_at is null
        returning id`,
  );
  const agent = revoked.rows[0];
  if (agent !== undefined) {
    await tx.execute(
      sql`update voice_agent_syncs
             set status = 'retired', lease_until = null, lease_token = null,
                 updated_at = ${now.toISOString()}::timestamptz
           where tenant_id = ${TENANT} and voice_agent_id = ${agent.id}`,
    );
    return { ok: true, status: 'revoked' };
  }
  // Nichts geaendert: schon widerrufen, oder dieses Restaurant hat keinen Agenten mit dieser ID. Nur eine
  // widerrufene Zeile zaehlt als "schon widerrufen", damit nie ein aktiver Agent so gemeldet wird.
  const own = await tx.execute(
    sql`select 1 from voice_agents
         where tenant_id = ${TENANT} and provider = ${input.provider}
           and provider_agent_id = ${agentId.data} and revoked_at is not null`,
  );
  return own.rows.length > 0
    ? { ok: true, status: 'already_revoked' }
    : { ok: false, error: 'not_found' };
}
