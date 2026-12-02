import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';

// Test-Seeds der Telefon-KI (`voice_agents`, `voice_calls`) als Eigentuemer-Rolle unter dem Tenant der Zeile, damit
// die RLS-Policy aktiv bleibt. Agent- und Anruf-IDs sind erfunden und je Aufruf neu, damit sich Testdateien in derselben
// Datenbank nicht stoeren.

// Eine erfundene Kennung im Format der Anbieter-IDs (`^[A-Za-z0-9_-]{1,128}$`).
export function fakeProviderId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

export async function seedVoiceAgent(
  migrator: Client,
  tenantId: string,
  opts: { readonly providerAgentId?: string; readonly revokedAt?: Date } = {},
): Promise<{ readonly id: string; readonly providerAgentId: string }> {
  const id = randomUUID();
  const providerAgentId = opts.providerAgentId ?? fakeProviderId('agent_test');
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into voice_agents (id, tenant_id, provider, provider_agent_id, revoked_at)
       values ($1, $2, 'retell', $3, $4)`,
      [id, tenantId, providerAgentId, opts.revokedAt ?? null],
    );
  });
  return { id, providerAgentId };
}

export interface VoiceCallRow {
  readonly tenant_id: string;
  readonly provider: string;
  readonly provider_call_id: string;
  readonly started_at: Date | null;
  readonly ended_at: Date | null;
  readonly duration_seconds: number | null;
  readonly outcome: string | null;
}

// Alle Anrufe eines Restaurants, gelesen unter dessen Tenant.
export async function voiceCallsOf(
  migrator: Client,
  tenantId: string,
): Promise<readonly VoiceCallRow[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<VoiceCallRow>(
      `select tenant_id, provider, provider_call_id, started_at, ended_at, duration_seconds, outcome
         from voice_calls order by created_at, provider_call_id`,
    );
    return res.rows;
  });
}

// Jede Spalte jeder Zeile eines Restaurants als Text, fuer die Suche nach Personendaten.
export async function voiceCallsAsText(migrator: Client, tenantId: string): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query(`select * from voice_calls`);
    return JSON.stringify(res.rows);
  });
}
