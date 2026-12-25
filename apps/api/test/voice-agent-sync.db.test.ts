import { randomUUID } from 'node:crypto';
import { resolveVoiceAgent } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  voiceAgentRowsOf,
  type DbClient,
} from '@fluvo/db/testing';
import { createVoiceAgent, syncVoiceAgent, type VoiceAgentSyncDeps } from '@fluvo/module-voice';
import { createFakeAgentAdmin, type FakeAgentAdmin } from '@fluvo/module-voice/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publishVoiceAgentForTenant } from '../ops/publish-voice-agent-write.js';
import { restoreVoiceAgentForTenant } from '../ops/restore-voice-agent-write.js';
import { syncVoiceAgentForTenant } from '../ops/sync-voice-agent-write.js';

// Schreibwege von `pnpm voice:sync-agent` und `pnpm voice:publish-agent` gegen echtes PostgreSQL als `fluvo_app`, Retell
// als Attrappe: Eine unbekannte Tenant-ID ergibt `tenant_not_found` ohne Aufruf beim Anbieter; der Befehl holt einen
// aufgegebenen Abgleich zurück; Restaurant B bleibt unberührt. Erfundene Namen und IDs.

const NOW = new Date('2026-12-04T09:00:00.000Z');
const minutes = (n: number): number => n * 60_000;

let migrator: DbClient;

function depsOf(admin: FakeAgentAdmin, now: () => Date = () => NOW): VoiceAgentSyncDeps {
  return {
    admin,
    serverBaseUrl: 'https://fluvo-test.invalid',
    autoPublish: 'off',
    now,
    newLeaseToken: () => randomUUID(),
  };
}

async function seedRestaurant(name: string): Promise<string> {
  const t = (await seedTenant(migrator, { name })).id;
  const menu = await seedMenu(migrator, t);
  const category = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
  const item = await seedItem(migrator, t, category, { name: 'Pizza Probe (erfunden)' });
  await seedVariant(migrator, t, item, { name: 'klein', priceCents: 750 });
  return t;
}

async function rename(tenantId: string, to: string): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query('update menu_items set name = $1', [to]);
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('the write paths of the voice agent commands', () => {
  it('an unknown tenant id is tenant_not_found everywhere, without a call to the provider', async () => {
    const admin = createFakeAgentAdmin();
    const unknown = randomUUID();
    expect(await createVoiceAgent(depsOf(admin), unknown)).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(await syncVoiceAgentForTenant(unknown, depsOf(admin))).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(await publishVoiceAgentForTenant(unknown, depsOf(admin))).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(await restoreVoiceAgentForTenant(unknown, depsOf(admin))).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(admin.calls).toEqual([]);
  });

  it('create, sync and publish for one restaurant; restaurant B stays untouched', async () => {
    const admin = createFakeAgentAdmin();
    const a = await seedRestaurant('Trattoria Befehl A (erfunden)');
    const b = await seedRestaurant('Trattoria Befehl B (erfunden)');
    const createdB = await createVoiceAgent(depsOf(admin), b);
    expect(createdB).toMatchObject({ ok: true, status: 'synced' });
    const rowsB = await voiceAgentRowsOf(migrator, b);

    const created = await createVoiceAgent(depsOf(admin), a);
    expect(created).toMatchObject({ ok: true, status: 'synced' });
    if (!created.ok) return;
    expect(await resolveVoiceAgent('retell', created.provider_agent_id)).toEqual({
      tenant_id: a,
      role: 'order',
    });
    expect(await createVoiceAgent(depsOf(admin), a)).toEqual({
      ok: false,
      error: 'agent_exists',
    });
    expect(await syncVoiceAgentForTenant(a, depsOf(admin))).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    await rename(a, 'Pizza Neu (erfunden)');
    expect(await syncVoiceAgentForTenant(a, depsOf(admin))).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });
    expect(await publishVoiceAgentForTenant(a, depsOf(admin))).toMatchObject({
      ok: true,
      status: 'published',
    });

    expect(await voiceAgentRowsOf(migrator, b)).toEqual(rowsB);
    if (!createdB.ok) return;
    expect(
      admin.calls.filter((c) => c.agentId === createdB.provider_agent_id).map((c) => c.method),
    ).toEqual(['createAgent', 'readBack']);
  });

  it('restore names the previous published version again; restaurant B keeps its own', async () => {
    const admin = createFakeAgentAdmin();
    const a = await seedRestaurant('Trattoria Rueckweg A (erfunden)');
    const b = await seedRestaurant('Trattoria Rueckweg B (erfunden)');
    const versions = new Map<string, unknown[]>();
    for (const t of [a, b]) {
      const created = await createVoiceAgent(depsOf(admin), t);
      if (!created.ok) throw new Error('Testaufbau: Agent nicht angelegt');
      await publishVoiceAgentForTenant(t, depsOf(admin));
      const first = (await voiceAgentRowsOf(migrator, t)).syncs[0]?.['published_version'];
      await runAsTenant(migrator, t, async () => {
        await migrator.query('update menu_items set name = $1', ['Pizza Neu (erfunden)']);
      });
      await syncVoiceAgentForTenant(t, depsOf(admin));
      await publishVoiceAgentForTenant(t, depsOf(admin));
      const second = (await voiceAgentRowsOf(migrator, t)).syncs[0]?.['published_version'];
      expect(second).not.toBe(first);
      versions.set(t, [first, second]);
    }

    expect(await restoreVoiceAgentForTenant(a, depsOf(admin))).toMatchObject({ ok: true });

    const liveOf = async (t: string) =>
      (await voiceAgentRowsOf(migrator, t)).syncs[0]?.['published_version'];
    expect(await liveOf(a)).toBe(versions.get(a)?.[0]);
    expect(await liveOf(b)).toBe(versions.get(b)?.[1]);
  });

  it('the command brings a given-up sync back', async () => {
    const admin = createFakeAgentAdmin();
    const t = await seedRestaurant('Trattoria Befehl Aufgegeben (erfunden)');
    await createVoiceAgent(depsOf(admin), t);
    await rename(t, 'Pizza Neu (erfunden)');
    for (let i = 1; i <= 6; i += 1) {
      admin.failNext('writeDraft', 'server_error');
      await syncVoiceAgent(
        depsOf(admin, () => new Date(NOW.getTime() + minutes(60 * i))),
        t,
        { trigger: 'automatic' },
      );
    }
    expect((await voiceAgentRowsOf(migrator, t)).syncs[0]).toMatchObject({ status: 'failed' });

    expect(await syncVoiceAgentForTenant(t, depsOf(admin))).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });
    expect((await voiceAgentRowsOf(migrator, t)).syncs[0]).toMatchObject({
      status: 'synced',
      attempts: 0,
    });
  });
});
