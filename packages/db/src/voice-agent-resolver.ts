import {
  ProviderAgentIdSchema,
  VoiceAgentRoleSchema,
  type VoiceAgentRole,
  type VoiceProviderName,
} from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { runInTransaction, type Tx } from './pool.js';

// Zuordnung eines eingehenden Anrufs zu einem Restaurant ueber die Agent-ID des Anbieters, bevor ein Tenant gesetzt
// ist. Ohne Rolle mit erhoehten Rechten: Der Lookup-Modus der Policy auf `voice_agents` (Migration 0050) gibt bei
// transaktionslokal gesetztem `app.voice_agent_lookup` genau die Zeile mit dieser Agent-ID zum Lesen frei, und nur
// solange kein Tenant gesetzt ist. Eigene kurze Transaktion; `app.tenant_id` wird nie gesetzt.

// `null` fuer unbekannt und widerrufen gleichermassen — keine Existenz-Auskunft.
export interface ResolvedVoiceAgent {
  readonly tenant_id: string;
  readonly role: VoiceAgentRole;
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
    const res = await tx.execute<{ tenant_id: string; role: string }>(
      sql`select tenant_id, role from voice_agents
           where provider = ${provider} and provider_agent_id = ${agentId.data}
             and revoked_at is null`,
    );
    const row = res.rows[0];
    if (row === undefined) return null;
    return { tenant_id: row.tenant_id, role: VoiceAgentRoleSchema.parse(row.role) };
  });
}

// Die Agent-IDs der aktiven Agenten je Rolle im Restaurant der Transaktion, gelesen unter `withTenant` (nie im
// Lookup-Modus). `null`, wenn es fuer eine Rolle keinen aktiven gibt.
export interface ActiveVoiceAgentIds {
  readonly order: string | null;
  readonly fallback: string | null;
}

export async function readActiveVoiceAgentIds(
  tx: Tx,
  provider: VoiceProviderName,
): Promise<ActiveVoiceAgentIds> {
  // Unter dem Tenant der Transaktion: Die Policy bindet an `app.tenant_id`, nie an den Lookup-Wert. Je Rolle gibt es
  // hoechstens einen aktiven (partieller Unique-Index), also genuegt der erste.
  const res = await tx.execute<{ provider_agent_id: string; role: string }>(
    sql`select provider_agent_id, role from voice_agents
         where tenant_id = current_setting('app.tenant_id')::uuid
           and provider = ${provider} and revoked_at is null`,
  );
  const byRole = new Map<string, string>();
  for (const row of res.rows) byRole.set(row.role, row.provider_agent_id);
  return { order: byRole.get('order') ?? null, fallback: byRole.get('fallback') ?? null };
}
