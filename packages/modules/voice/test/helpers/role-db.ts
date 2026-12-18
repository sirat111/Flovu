import { readTenantTransferPhone } from '@fluvo/core';
import { runAsTenant, voiceAgentRowsOf, type DbClient } from '@fluvo/db/testing';
import {
  createVoiceAgent,
  type VoiceAgentSyncDeps,
  type VoiceFallbackAgentAdmin,
  type VoiceFallbackSyncDeps,
} from '@fluvo/module-voice';
import type { VoiceAgentRole } from '@fluvo/schemas';
import { asOwner, seedRestaurant, type Dish } from './sync-db.js';

// Helfer der Datenbank-Tests mit beiden Agenten je Restaurant: zweite Nummer am Restaurant, Abgleich-Stand und Markierung
// je Rolle. Erfundene Namen und Preise, Rufnummern aus dem Bereich +49 30 23125 xxx.

export const DISH = 'Pizza Probe (erfunden)';
export const DISHES: readonly Dish[] = [
  { name: DISH, priceCents: 750 },
  { name: 'Penne Probe (erfunden)', priceCents: 990 },
];

// Der Notfall-Teil der Abhängigkeiten mit der zweiten Nummer, wie der Kern sie liest.
export function fallbackDeps(admin: VoiceFallbackAgentAdmin): VoiceFallbackSyncDeps {
  return { admin, readTransferNumber: (tx) => readTenantTransferPhone(tx) };
}

// Setzt oder leert die zweite Nummer am Restaurant, ohne dass ein Ereignis entsteht.
export function setNumber(
  migrator: DbClient,
  tenantId: string,
  number: string | null,
): Promise<void> {
  return asOwner(migrator, tenantId, 'update tenants set transfer_phone = $1 where id = $2', [
    number,
    tenantId,
  ]);
}

export interface WithBothAgents {
  readonly t: string;
  readonly orderAgentId: string;
  readonly fallbackAgentId: string;
}

// Ein Restaurant mit Bestell- und Notfall-Agent, beide abgeglichen.
export async function seedBothAgents(
  migrator: DbClient,
  deps: VoiceAgentSyncDeps,
  name: string,
  number: string,
): Promise<WithBothAgents> {
  const t = await seedRestaurant(migrator, name, DISHES);
  await setNumber(migrator, t, number);
  const created = await createVoiceAgent(deps, t);
  if (!created.ok || created.fallback === undefined) {
    throw new Error('Testaufbau: Anlegen beider Agenten scheiterte');
  }
  return {
    t,
    orderAgentId: created.provider_agent_id,
    fallbackAgentId: created.fallback.provider_agent_id,
  };
}

// Der Abgleich-Stand des Agenten einer Rolle; `undefined`, wenn es keinen gibt.
export async function findRoleRow(
  migrator: DbClient,
  tenantId: string,
  role: VoiceAgentRole,
): Promise<Record<string, unknown> | undefined> {
  const { agents, syncs } = await voiceAgentRowsOf(migrator, tenantId);
  const ids = new Set(agents.filter((a) => a['role'] === role).map((a) => a['id']));
  return syncs.find((sync) => ids.has(sync['voice_agent_id']));
}

export async function roleRow(
  migrator: DbClient,
  tenantId: string,
  role: VoiceAgentRole,
): Promise<Record<string, unknown>> {
  const row = await findRoleRow(migrator, tenantId, role);
  if (row === undefined) throw new Error(`Testaufbau: kein Abgleich-Stand der Rolle ${role}`);
  return row;
}

// Was eine Markierung zur Zeit `at` tut, nur am Stand des Agenten dieser Rolle.
export function markRoleAt(
  migrator: DbClient,
  tenantId: string,
  role: VoiceAgentRole,
  at: Date,
): Promise<void> {
  return asOwner(
    migrator,
    tenantId,
    `update voice_agent_syncs
        set change_seq = change_seq + 1, status = 'pending', changed_at = $1,
            pending_since = least(coalesce(pending_since, $1), $1)
      where status in ('pending', 'synced')
        and voice_agent_id in (select id from voice_agents where role = $2)`,
    [at, role],
  );
}

// Widerruft den Agenten einer Rolle von Hand, am Befehl vorbei: Sein Abgleich-Stand bleibt offen.
export function revokeRoleByHand(
  migrator: DbClient,
  tenantId: string,
  role: VoiceAgentRole,
  at: Date,
): Promise<void> {
  return asOwner(migrator, tenantId, 'update voice_agents set revoked_at = $1 where role = $2', [
    at,
    role,
  ]);
}

// Hält nur den Abgleich-Stand des Agenten einer Rolle gesperrt, solange `during` läuft.
export async function holdingRoleRow(
  migrator: DbClient,
  tenantId: string,
  role: VoiceAgentRole,
  during: () => Promise<void>,
): Promise<void> {
  const { id } = await roleRow(migrator, tenantId, role);
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query('select 1 from voice_agent_syncs where id = $1 for update', [id]);
    await during();
  });
}
