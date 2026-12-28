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

// Ein aktiver Agent, die Version, die fluvo zuletzt beim Anbieter veroeffentlicht und gebucht hat, und die
// Vorlagen-Version dieser Fassung (nicht des Entwurfs); beide `null`, solange nie eine veroeffentlicht wurde (auch bei
// einem von Hand eingetragenen Agenten ohne Abgleich-Stand).
export interface LiveVoiceAgent {
  readonly agent_id: string;
  readonly published_version: number | null;
  readonly published_template_version: number | null;
}

// Die aktiven Agenten je Rolle im Restaurant der Transaktion, gelesen unter `withTenant` (nie im Lookup-Modus). `null`,
// wenn es fuer eine Rolle keinen aktiven gibt.
export interface LiveVoiceAgents {
  readonly order: LiveVoiceAgent | null;
  readonly fallback: LiveVoiceAgent | null;
}

export async function readLiveVoiceAgents(
  tx: Tx,
  provider: VoiceProviderName,
): Promise<LiveVoiceAgents> {
  // Unter dem Tenant der Transaktion: Die Policy bindet an `app.tenant_id`, nie an den Lookup-Wert. Je Rolle gibt es
  // hoechstens einen aktiven (partieller Unique-Index) und je Agent hoechstens einen Abgleich-Stand.
  const res = await tx.execute<{
    provider_agent_id: string;
    role: string;
    published_version: number | null;
    published_template_version: number | null;
  }>(
    sql`select a.provider_agent_id, a.role, s.published_version, s.published_template_version
          from voice_agents a
          left join voice_agent_syncs s on s.tenant_id = a.tenant_id and s.voice_agent_id = a.id
         where a.tenant_id = current_setting('app.tenant_id')::uuid
           and a.provider = ${provider} and a.revoked_at is null`,
  );
  const byRole = new Map<string, LiveVoiceAgent>();
  for (const row of res.rows) {
    byRole.set(row.role, {
      agent_id: row.provider_agent_id,
      published_version: row.published_version,
      published_template_version: row.published_template_version,
    });
  }
  return { order: byRole.get('order') ?? null, fallback: byRole.get('fallback') ?? null };
}
