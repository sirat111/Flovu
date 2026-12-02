import { ProviderAgentIdSchema, type VoiceProviderName } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { runInTransaction } from './pool.js';

// Zuordnung eines eingehenden Anrufs zu einem Restaurant ueber die Agent-ID des Anbieters, bevor ein Tenant gesetzt
// ist. Ohne Rolle mit erhoehten Rechten: Der Lookup-Modus der Policy auf `voice_agents` (Migration 0050) gibt bei
// transaktionslokal gesetztem `app.voice_agent_lookup` genau die Zeile mit dieser Agent-ID zum Lesen frei, und nur
// solange kein Tenant gesetzt ist. Eigene kurze Transaktion; `app.tenant_id` wird nie gesetzt.

// `null` fuer unbekannt und widerrufen gleichermassen — keine Existenz-Auskunft.
export interface ResolvedVoiceAgent {
  readonly tenant_id: string;
}

export async function resolveVoiceAgent(
  provider: VoiceProviderName,
  providerAgentId: string,
): Promise<ResolvedVoiceAgent | null> {
  // Eine ID, die kein Anbieter vergibt, kann kein Agent sein. Geprueft vor der Abfrage: Ein leerer Lookup-Wert liesse
  // die Policy ohne Tenant laut scheitern, statt „unbekannt“ zu sagen.
  const agentId = ProviderAgentIdSchema.safeParse(providerAgentId);
  if (!agentId.success) return null;
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.voice_agent_lookup', ${agentId.data}, true)`);
    const res = await tx.execute<{ tenant_id: string }>(
      sql`select tenant_id from voice_agents
           where provider = ${provider} and provider_agent_id = ${agentId.data}
             and revoked_at is null`,
    );
    const row = res.rows[0];
    return row === undefined ? null : { tenant_id: row.tenant_id };
  });
}
