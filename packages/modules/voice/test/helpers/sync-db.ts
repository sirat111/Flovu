import { randomUUID } from 'node:crypto';
import { changeMenuItemDetails, setMenuItemAvailability } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  connectApp,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  voiceAgentSyncOf,
  type DbClient,
} from '@fluvo/db/testing';
import {
  agentSpecFingerprint,
  readAgentSpec,
  RETELL_TEMPLATE_VERSION,
  type VoiceAgentAdmin,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import type { AgentSpec } from '@fluvo/schemas';

// Helfer der Datenbank-Tests des Abgleichs: Restaurants mit Karte, Änderungen an der Karte, Soll-Stand und ein Prüfer,
// ob gerade eine Transaktion den Abgleich-Stand eines Restaurants sperrt. Erfundene Namen und Preise.

export const SERVER_BASE_URL = 'https://fluvo-test.invalid';

export function syncDeps(
  admin: VoiceAgentAdmin,
  now: () => Date,
  overrides: Partial<VoiceAgentSyncDeps> = {},
): VoiceAgentSyncDeps {
  return {
    admin,
    serverBaseUrl: SERVER_BASE_URL,
    autoPublish: 'off',
    now,
    newLeaseToken: () => randomUUID(),
    ...overrides,
  };
}

export interface Dish {
  readonly name: string;
  readonly priceCents: number;
}

// Ein Restaurant mit einer Kategorie und je Gericht einer Größe mit Preis.
export async function seedRestaurant(
  migrator: DbClient,
  name: string,
  dishes: readonly Dish[],
): Promise<string> {
  const t = (await seedTenant(migrator, { name })).id;
  const menu = await seedMenu(migrator, t);
  const category = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
  for (const [i, dish] of dishes.entries()) {
    const item = await seedItem(migrator, t, category, { name: dish.name, sortOrder: i });
    await seedVariant(migrator, t, item, { name: 'klein', priceCents: dish.priceCents });
  }
  return t;
}

export async function asOwner(
  migrator: DbClient,
  tenantId: string,
  statement: string,
  params: readonly unknown[],
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(statement, [...params]);
  });
}

export function renameDish(migrator: DbClient, tenantId: string, from: string, to: string) {
  return asOwner(migrator, tenantId, 'update menu_items set name = $2 where name = $1', [from, to]);
}

// Was die Markierung nach einem Kartenereignis tut: Der Stand gilt als geändert.
export function markChanged(migrator: DbClient, tenantId: string) {
  return asOwner(
    migrator,
    tenantId,
    `update voice_agent_syncs set change_seq = change_seq + 1, status = 'pending', changed_at = now()
      where status in ('pending', 'synced')`,
    [],
  );
}

// Was die Markierung bei einem Kartenereignis tut, mit gestellter Zeit des Ereignisses: Der Stand gilt als geändert, die
// Ruhe beginnt bei `at`, und der Beginn des offenen Abgleichs ist der früheste Zeitpunkt.
export function markAt(migrator: DbClient, tenantId: string, at: Date) {
  return asOwner(
    migrator,
    tenantId,
    `update voice_agent_syncs
        set change_seq = change_seq + 1, status = 'pending', changed_at = $1,
            pending_since = least(coalesce(pending_since, $1), $1)
      where status in ('pending', 'synced')`,
    [at],
  );
}

// Benennt das Restaurant um, ohne dass ein Ereignis entsteht.
export function renameRestaurant(migrator: DbClient, tenantId: string, name: string) {
  return asOwner(migrator, tenantId, 'update tenants set name = $1 where id = $2', [
    name,
    tenantId,
  ]);
}

// Ein erfundener Inhaber als Akteur der Kartenbefehle.
const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f1' } as const;

export async function dishId(migrator: DbClient, tenantId: string, name: string): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>(
      'select id from menu_items where tenant_id = $1 and name = $2',
      [tenantId, name],
    );
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('Testaufbau: Gericht nicht gefunden');
    return id;
  });
}

// Umbenennen über den Kartenbefehl des Kerns: Es entsteht `menu_item.details_changed` in der Outbox.
export async function renameDishByCommand(
  migrator: DbClient,
  tenantId: string,
  from: string,
  to: string,
): Promise<void> {
  const item = await dishId(migrator, tenantId, from);
  const result = await withTenant(tenantId, (tx) =>
    changeMenuItemDetails(tx, { ...OWNER, item_id: item, name: to }, { now: () => new Date() }),
  );
  if (!result.ok) throw new Error(`Testaufbau: Umbenennen scheiterte (${result.error})`);
}

// „Gerade nicht verfügbar“ über den Kartenbefehl des Kerns: Es entsteht `menu_item.availability_changed`.
export async function setDishAvailable(
  migrator: DbClient,
  tenantId: string,
  name: string,
  available: boolean,
): Promise<void> {
  const item = await dishId(migrator, tenantId, name);
  const result = await withTenant(tenantId, (tx) =>
    setMenuItemAvailability(tx, { ...OWNER, item_id: item, available }, { now: () => new Date() }),
  );
  if (!result.ok) throw new Error(`Testaufbau: Verfügbarkeit scheiterte (${result.error})`);
}

// Zeitpunkt des jüngsten Ereignisses dieser Art im Restaurant, wie ihn das Log festhält.
export async function lastEventAt(
  migrator: DbClient,
  tenantId: string,
  type: string,
): Promise<Date> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ occurred_at: Date }>(
      `select occurred_at from order_events where tenant_id = $1 and type = $2
        order by occurred_at desc, id desc limit 1`,
      [tenantId, type],
    );
    const at = res.rows[0]?.occurred_at;
    if (at === undefined) throw new Error('Testaufbau: kein Ereignis dieser Art');
    return at;
  });
}

export function specOf(tenantId: string): Promise<AgentSpec> {
  return withTenant(tenantId, (tx) =>
    readAgentSpec(tx, {
      role: 'order',
      templateVersion: RETELL_TEMPLATE_VERSION,
      serverBaseUrl: SERVER_BASE_URL,
    }),
  );
}

export async function fingerprintOf(tenantId: string): Promise<string> {
  return agentSpecFingerprint(await specOf(tenantId));
}

export async function syncRow(
  migrator: DbClient,
  tenantId: string,
): Promise<Record<string, unknown>> {
  const row = await voiceAgentSyncOf(migrator, tenantId);
  if (row === undefined) throw new Error('Testaufbau: kein Abgleich-Stand');
  return row;
}

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined;
}

// Prüfer für die Attrappe: Hält gerade eine Transaktion eine Zeile des Abgleich-Stands dieses Restaurants gesperrt?
// Fragt als `fluvo_app` mit NOWAIT, ohne zu warten; eine gesperrte Zeile meldet 55P03.
export function lockProbe(tenantId: string): () => Promise<boolean> {
  return async () => {
    const client = await connectApp();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await client.query('select 1 from voice_agent_syncs for update nowait');
      return false;
    } catch (error) {
      if (pgCode(error) === '55P03') return true;
      throw error;
    } finally {
      await client.query('rollback').catch(() => {});
      await client.end().catch(() => {});
    }
  };
}
