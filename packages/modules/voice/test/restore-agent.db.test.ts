import { createEventRegistry, runTimerPass } from '@fluvo/core';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedVoiceAgent,
  voicePublicationsOf,
  type DbClient,
} from '@fluvo/db/testing';
import {
  createVoiceAgent,
  publishVoiceAgent,
  registerVoiceModule,
  restoreVoiceAgent,
  syncVoiceAgent,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import { createFakeAgentAdmin, type FakeAgentAdmin } from '@fluvo/module-voice/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  asOwner,
  lockProbe,
  markChanged,
  renameDish,
  seedRestaurant,
  syncDeps,
  syncRow,
  type Dish,
} from './helpers/sync-db.js';

// Die vorige Fassung wiederherstellen (ADR 0068, ADR 0074) gegen echtes PostgreSQL als `fluvo_app`, der Anbieter als
// Attrappe, die Uhr gestellt: fluvo haelt jede veroeffentlichte Version fest; der Befehl stellt die juengste fruehere
// wieder her, nachdem der Anbieter sie als veroeffentlicht bestaetigt hat, und nimmt die heutige zurueck. Beim Anbieter
// aendert er nichts. Danach veroeffentlicht kein Takt von selbst, bis ein Mensch es per Befehl tut. Restaurant B bleibt
// bei allem unberuehrt. Erfundene Namen und Preise.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const hours = (n: number): number => n * 3_600_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const FIRST = 'Pizza Probe (erfunden)';
const SECOND = 'Pizza Zwei (erfunden)';
const THIRD = 'Pizza Drei (erfunden)';
const DISHES: readonly Dish[] = [
  { name: FIRST, priceCents: 750 },
  { name: 'Penne Probe (erfunden)', priceCents: 990 },
];

let migrator: DbClient;
let clock: Date;

interface Managed {
  readonly t: string;
  readonly admin: FakeAgentAdmin;
  readonly deps: VoiceAgentSyncDeps;
  readonly agentId: string;
}

async function managed(
  label: string,
  overrides: Partial<VoiceAgentSyncDeps> = {},
): Promise<Managed> {
  const t = await seedRestaurant(migrator, `Trattoria Rueckweg ${label} (erfunden)`, DISHES);
  const admin = createFakeAgentAdmin({ inTransaction: lockProbe(t) });
  const deps = syncDeps(admin, () => clock, overrides);
  const created = await createVoiceAgent(deps, t);
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  return { t, admin, deps, agentId: created.provider_agent_id };
}

async function publish(m: Managed, options?: { readonly replaceRestored: true }): Promise<number> {
  const result = await publishVoiceAgent(m.deps, m.t, options);
  if (!result.ok) throw new Error(`Testaufbau: Veroeffentlichen scheiterte (${result.error})`);
  return result.published_version;
}

// Ein Gericht umbenennen und den neuen Entwurf abgleichen, ohne ihn zu veroeffentlichen.
async function changeMenu(m: Managed, from: string, to: string): Promise<void> {
  await renameDish(migrator, m.t, from, to);
  await markChanged(migrator, m.t);
  const result = await syncVoiceAgent(m.deps, m.t, { trigger: 'command' });
  if (!result.ok) throw new Error(`Testaufbau: Abgleich scheiterte (${result.error})`);
}

// Zwei veroeffentlichte Fassungen: Version 0 mit dem ersten, Version 1 mit dem zweiten Namen.
async function twoVersions(
  label: string,
  overrides: Partial<VoiceAgentSyncDeps> = {},
): Promise<Managed> {
  const m = await managed(label, overrides);
  expect(await publish(m)).toBe(0);
  await changeMenu(m, FIRST, SECOND);
  expect(await publish(m)).toBe(1);
  return m;
}

const versions = async (t: string) =>
  (await voicePublicationsOf(migrator, t)).map((p) => [p.version, p.withdrawn]);

const callsSince = (admin: FakeAgentAdmin, mark: number): string[] =>
  admin.calls.slice(mark).map((c) => c.method);

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  clock = T0;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('what fluvo remembers of its published versions', () => {
  it('every publish leaves its version with fingerprint and template version', async () => {
    const m = await managed('Merken');
    await publish(m);
    const first = await syncRow(migrator, m.t);
    await changeMenu(m, FIRST, SECOND);
    expect(await versions(m.t)).toEqual([[0, false]]);
    await publish(m);
    const second = await syncRow(migrator, m.t);
    expect(await voicePublicationsOf(migrator, m.t)).toEqual([
      {
        version: 0,
        fingerprint: first['published_fingerprint'],
        template_version: first['published_template_version'],
        withdrawn: false,
      },
      {
        version: 1,
        fingerprint: second['published_fingerprint'],
        template_version: second['published_template_version'],
        withdrawn: false,
      },
    ]);
    expect(first['published_fingerprint']).not.toBe(second['published_fingerprint']);
  });

  it('a version published by the timer after a menu change is remembered as well', async () => {
    const m = await managed('Takt', { autoPublish: 'data_only' });
    await publish(m);
    await renameDish(migrator, m.t, FIRST, SECOND);
    await markChanged(migrator, m.t);
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      published: true,
    });
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, false],
    ]);
  });

  // Gebucht wie von einer frueheren Fassung des Servers: veroeffentlicht, aber ohne festgehaltene Fassung.
  async function publishedWithoutHistory(m: Managed): Promise<void> {
    const flowId = m.admin.agent(m.agentId)?.flowId ?? '';
    await m.admin.publish({ agentId: m.agentId, flowId }, 0);
    await asOwner(
      migrator,
      m.t,
      `update voice_agent_syncs
          set published_version = draft_version, published_fingerprint = synced_fingerprint,
              published_template_version = template_version, published_frame_fingerprint = $1,
              published_at = $2`,
      ['f'.repeat(64), T0],
    );
  }

  it('a version published before fluvo kept them is added before the next one is booked', async () => {
    const m = await managed('Bestand');
    await publishedWithoutHistory(m);
    expect(await versions(m.t)).toEqual([]);
    await changeMenu(m, FIRST, SECOND);
    await publish(m);
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, false],
    ]);
    expect(await restoreVoiceAgent(m.deps, m.t)).toMatchObject({ restored_version: 0 });
  });
});

describe('restoreVoiceAgent', () => {
  it('puts the previous version back into force, asking the provider only whether it is published', async () => {
    const m = await twoVersions('Zurueck');
    const before = await syncRow(migrator, m.t);
    const mark = m.admin.calls.length;
    clock = at(hours(3));

    expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({
      ok: true,
      restored_version: 0,
      withdrawn_version: 1,
      template_version: m.admin.templateVersion,
    });

    expect(m.admin.calls.slice(mark)).toEqual([
      expect.objectContaining({ method: 'checkPublished', version: 0, inTransaction: false }),
    ]);
    const row = await syncRow(migrator, m.t);
    const [first] = await voicePublicationsOf(migrator, m.t);
    expect(row).toMatchObject({
      published_version: 0,
      published_fingerprint: first?.fingerprint,
      // Der Entwurf und sein Stand bleiben: Zurueckgenommen ist nur, was Anrufer hoeren.
      draft_version: before['draft_version'],
      synced_fingerprint: before['synced_fingerprint'],
      status: 'synced',
      lease_token: null,
    });
    expect(row['published_at']).toEqual(clock);
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, true],
    ]);
    // Beim Anbieter ist nichts geaendert.
    expect(m.admin.agent(m.agentId)?.publishedVersions).toEqual([0, 1]);
  });

  it('a second restore goes one version further back, a third finds none', async () => {
    const m = await twoVersions('Weiter');
    await changeMenu(m, SECOND, THIRD);
    expect(await publish(m)).toBe(2);
    expect(await restoreVoiceAgent(m.deps, m.t)).toMatchObject({ restored_version: 1 });
    expect(await restoreVoiceAgent(m.deps, m.t)).toMatchObject({ restored_version: 0 });
    expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'no_previous_version',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0, lease_token: null });
  });

  it('a withdrawn version is skipped, also after a newer one was published', async () => {
    const m = await twoVersions('Uebersprungen');
    await restoreVoiceAgent(m.deps, m.t);
    await changeMenu(m, SECOND, THIRD);
    expect(await publish(m, { replaceRestored: true })).toBe(2);
    expect(await restoreVoiceAgent(m.deps, m.t)).toMatchObject({
      restored_version: 0,
      withdrawn_version: 2,
    });
  });

  it('the publish command brings the withdrawn version back only when told to replace the restored one', async () => {
    const m = await twoVersions('Wieder vor');
    await restoreVoiceAgent(m.deps, m.t);
    const mark = m.admin.calls.length;
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'restored_in_force',
    });
    expect(callsSince(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0, lease_token: null });
    expect(await publish(m, { replaceRestored: true })).toBe(1);
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, false],
    ]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 1 });
  });

  it('with one published version there is nothing to restore, without a call', async () => {
    const m = await managed('Einzige');
    await publish(m);
    const mark = m.admin.calls.length;
    expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'no_previous_version',
    });
    expect(callsSince(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0, lease_token: null });
  });

  it('a version that was never published has no previous one', async () => {
    const m = await managed('Nie');
    expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'no_previous_version',
    });
  });

  it('a version the provider does not confirm is not restored, and nothing is booked', async () => {
    const m = await twoVersions('Unbestaetigt');
    m.admin.failNext('checkPublished', 'verify_mismatch', { httpStatus: 200 });
    expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'verify_mismatch',
      http_status: 200,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 1, lease_token: null });
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, false],
    ]);
  });

  it('an unexpected error at the provider releases the lease and books nothing', async () => {
    const m = await twoVersions('Wurf');
    m.admin.duringNext('checkPublished', () => Promise.reject(new Error('erfundener Fehler')));
    await expect(restoreVoiceAgent(m.deps, m.t)).rejects.toThrow('erfundener Fehler');
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 1, lease_token: null });
  });

  it('while a sync holds the lease it is busy; a lease taken over meanwhile is lease_lost', async () => {
    const m = await twoVersions('Sperre');
    m.admin.duringNext('checkPublished', async () => {
      expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'busy' });
      await asOwner(
        migrator,
        m.t,
        `update voice_agent_syncs set lease_token = 'lease_anderer' where lease_token is not null`,
        [],
      );
    });
    expect(await restoreVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'lease_lost' });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 1 });
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, false],
    ]);
  });

  it('a restaurant without agent is no_agent; an agent registered by hand is not_managed', async () => {
    const deps = syncDeps(createFakeAgentAdmin(), () => clock);
    const without = await seedRestaurant(migrator, 'Trattoria Rueckweg Leer (erfunden)', DISHES);
    expect(await restoreVoiceAgent(deps, without)).toEqual({ ok: false, error: 'no_agent' });
    const byHand = await seedRestaurant(migrator, 'Trattoria Rueckweg Hand (erfunden)', DISHES);
    await seedVoiceAgent(migrator, byHand);
    expect(await restoreVoiceAgent(deps, byHand)).toEqual({ ok: false, error: 'not_managed' });
  });
});

describe('after a restore', () => {
  it('no timer publishes by itself until a human publishes by command', async () => {
    const m = await twoVersions('Halten', { autoPublish: 'data_only' });
    await restoreVoiceAgent(m.deps, m.t);

    // Der Entwurf ist abgeglichen und waere an der Reihe; danach eine Kartenaenderung.
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    await renameDish(migrator, m.t, SECOND, THIRD);
    await markChanged(migrator, m.t);
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      outcome: 'written',
      published: false,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0 });

    expect(await publish(m, { replaceRestored: true })).toBe(2);
    await renameDish(migrator, m.t, THIRD, FIRST);
    await markChanged(migrator, m.t);
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      published: true,
    });
  });

  // Der Takt der taeglichen Pruefung nur fuer dieses Restaurant.
  function dailyCheck(m: Managed): (when: Date) => Promise<string[]> {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {
        drift: { deps: m.deps, listDueTenants: () => Promise.resolve([m.t]) },
      });
    });
    return async (when) => {
      clock = when;
      const pass = await runTimerPass(registry, { now: () => clock, names: ['voice_drift'] });
      return pass.notices.map((n) => n.code);
    };
  }

  it('the daily check asks whether the restored version is still published, and reminds of it after a day', async () => {
    const m = await twoVersions('Erinnern');
    // Die Karte steht wieder wie in der ersten Fassung: Soll, Entwurf und wiederhergestellte Fassung sind gleich.
    await changeMenu(m, SECOND, FIRST);
    await restoreVoiceAgent(m.deps, m.t);
    const row = await syncRow(migrator, m.t);
    expect(row['published_fingerprint']).toBe(row['synced_fingerprint']);

    const codesAt = dailyCheck(m);
    const mark = m.admin.calls.length;
    expect(await codesAt(at(hours(1)))).toEqual([]);
    expect(await codesAt(at(hours(26)))).toEqual(['restored_version_stale']);
    expect(callsSince(m.admin, mark)).toEqual(['checkPublished', 'checkPublished']);
    expect(m.admin.calls.at(-1)).toMatchObject({ agentId: m.agentId, version: 0 });
  });

  it('the reminder counts from the restore, not from a publish that was pending before', async () => {
    const m = await twoVersions('Ab dem Rueckweg');
    await changeMenu(m, SECOND, THIRD);
    const codesAt = dailyCheck(m);
    expect(await codesAt(at(hours(1)))).toEqual([]);
    clock = at(hours(20));
    await restoreVoiceAgent(m.deps, m.t);
    expect(await codesAt(at(hours(26)))).toEqual([]);
    expect(await codesAt(at(hours(45)))).toEqual(['restored_version_stale']);
    // Mit dem naechsten Veroeffentlichen beginnt das Warten neu, auch wenn sich die Karte gleich wieder aendert.
    clock = at(hours(46));
    await publish(m, { replaceRestored: true });
    await changeMenu(m, THIRD, FIRST);
    expect(await codesAt(at(hours(70)))).toEqual([]);
    expect(await codesAt(at(hours(95)))).toEqual(['publish_pending_stale']);
  });

  it('a withdrawn version a server without this history put live again counts as published', async () => {
    const m = await twoVersions('Aeltere Fassung');
    const before = await syncRow(migrator, m.t);
    await restoreVoiceAgent(m.deps, m.t);
    // Ein Server vor dieser Tabelle veroeffentlicht den Entwurf wieder und bucht nur den Abgleich-Stand.
    await runAsTenant(migrator, m.t, () =>
      migrator.query(
        `update voice_agent_syncs set published_version = $2, published_fingerprint = $3
          where tenant_id = $1`,
        [m.t, before['published_version'], before['published_fingerprint']],
      ),
    );
    await changeMenu(m, SECOND, THIRD);
    expect(await publish(m)).toBe(2);
    expect(await versions(m.t)).toEqual([
      [0, false],
      [1, false],
      [2, false],
    ]);
    expect(await restoreVoiceAgent(m.deps, m.t)).toMatchObject({
      restored_version: 1,
      withdrawn_version: 2,
    });
  });

  it('a restored version the provider no longer has published is reported on the same day', async () => {
    const m = await twoVersions('Verschwunden');
    await restoreVoiceAgent(m.deps, m.t);
    const codesAt = dailyCheck(m);
    m.admin.failNext('checkPublished', 'not_found', { httpStatus: 404 });
    expect(await codesAt(at(hours(1)))).toEqual(['not_found']);

    // Ein Aussetzer beim Anbieter ist keine Aussage ueber die Fassung: nur im Log, spaeter erneut.
    m.admin.failNext('checkPublished', 'timeout');
    expect(await codesAt(at(hours(26)))).toEqual([]);
    expect(await codesAt(at(hours(27)))).toEqual(['restored_version_stale']);
  });
});

describe('restaurant B', () => {
  it('keeps its published version and its history when A goes back', async () => {
    const a = await twoVersions('Nachbar A');
    const b = await twoVersions('Nachbar B');
    const rowB = await syncRow(migrator, b.t);
    await restoreVoiceAgent(a.deps, a.t);
    expect(await syncRow(migrator, b.t)).toEqual(rowB);
    expect(await versions(b.t)).toEqual([
      [0, false],
      [1, false],
    ]);
    expect((await syncRow(migrator, a.t))['published_version']).toBe(0);
    expect(await publishVoiceAgent(a.deps, a.t)).toMatchObject({ error: 'restored_in_force' });
    expect(await publishVoiceAgent(b.deps, b.t)).toMatchObject({ status: 'already_published' });
  });
});
