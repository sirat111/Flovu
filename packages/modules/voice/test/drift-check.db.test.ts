import {
  createEventRegistry,
  runTimerPass,
  type EventRegistry,
  type TimerPassSummary,
} from '@fluvo/core';
import { listTenantsWithDueVoiceDrift } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createVoiceAgent,
  publishVoiceAgent,
  registerVoiceModule,
  syncVoiceAgent,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  type FakeAgentAdmin,
  type FakeAgentAdminCall,
} from '@fluvo/module-voice/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  asOwner,
  lockProbe,
  renameDish,
  renameRestaurant,
  seedRestaurant,
  specOf,
  syncDeps,
  syncRow,
  type Dish,
} from './helpers/sync-db.js';

// Der taegliche Drift-Abgleich (Takt `voice_drift`) gegen echtes PostgreSQL als `fluvo_app`, der Anbieter als
// Attrappe, die Uhr gestellt. Faellig ist ein Restaurant, dessen veroeffentlichter Stand `synced` ist und dessen letzte
// Pruefung beim Anbieter fehlt oder einen Tag her ist; hoechstens 3 je Lauf, alle 60 Sekunden. Zurueckgelesen wird die
// veroeffentlichte Version gegen den Soll-Stand von jetzt, nur wenn die veroeffentlichte Fassung der abgeglichenen
// entspricht; sonst steht ein Veroeffentlichen aus, und der Anbieter wird nicht gefragt. Der Anbieter wird nie innerhalb
// einer Transaktion gefragt. Weicht die Einrichtung ab oder ist eine fremde neuere Version veroeffentlicht, geht der
// feste Grund an den Meldeweg; repariert oder veroeffentlicht wird nichts. Hat inzwischen ein Abgleich eine andere
// Version veroeffentlicht, zaehlt das Ergebnis nicht. Drosselt der Anbieter, endet der Durchlauf, ohne zu buchen.
// Andere Testdateien teilen die Datenbank: Der Rundblick ist der echte, sein Ergebnis wird auf die Restaurants dieses
// Tests beschraenkt. Erfundene Namen und Preise.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const hours = (n: number): number => n * 3_600_000;
const minutes = (n: number): number => n * 60_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);
const TIMER = 'voice_drift';

const DISHES: readonly Dish[] = [
  { name: 'Pizza Probe (erfunden)', priceCents: 750 },
  { name: 'Penne Probe (erfunden)', priceCents: 990 },
];

let migrator: DbClient;
let clock: Date;
let label = 0;

interface Rig {
  readonly registry: EventRegistry;
  readonly fake: FakeAgentAdmin;
  readonly deps: VoiceAgentSyncDeps;
  readonly mine: Set<string>;
  readonly limits: number[];
}

function rig(fake: FakeAgentAdmin = createFakeAgentAdmin()): Rig {
  const deps = syncDeps(fake, () => clock);
  const mine = new Set<string>();
  const limits: number[] = [];
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      drift: {
        deps,
        listDueTenants: async (now, role, limit) => {
          limits.push(limit);
          const all = await listTenantsWithDueVoiceDrift(now, role, 100_000);
          return all.filter((t) => mine.has(t)).slice(0, limit);
        },
      },
    });
  });
  return { registry, fake, deps, mine, limits };
}

// Ein Restaurant mit Agent, abgeglichen und veroeffentlicht (Version 0), angelegt zur Zeit `clock`.
async function published(r: Rig): Promise<{ readonly t: string; readonly agentId: string }> {
  label += 1;
  const t = await seedRestaurant(migrator, `Trattoria Drift ${label} (erfunden)`, DISHES);
  const created = await createVoiceAgent(r.deps, t);
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  const pub = await publishVoiceAgent(r.deps, t);
  if (!pub.ok) throw new Error(`Testaufbau: Veroeffentlichen scheiterte (${pub.error})`);
  r.mine.add(t);
  return { t, agentId: created.provider_agent_id };
}

function passAt(r: Rig, when: Date): Promise<TimerPassSummary> {
  clock = when;
  return runTimerPass(r.registry, { now: () => clock, names: [TIMER] });
}

const checks = (calls: readonly FakeAgentAdminCall[]): FakeAgentAdminCall[] =>
  calls.filter((call) => call.method === 'checkLive');

const changing = (calls: readonly FakeAgentAdminCall[]): FakeAgentAdminCall[] =>
  calls.filter((call) => ['createAgent', 'writeDraft', 'publish'].includes(call.method));

const noticesOf = (summary: TimerPassSummary, t: string) =>
  summary.notices.filter((n) => n.tenantId === t).map((n) => n.code);

async function liveCheckedAt(t: string): Promise<unknown> {
  return (await syncRow(migrator, t))['live_checked_at'];
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  clock = T0;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('the drift check', () => {
  it('reads the published version back against the desired state, outside any transaction, and reports nothing if equal', async () => {
    const fake = createFakeAgentAdmin();
    const r = rig(fake);
    const { t, agentId } = await published(r);
    // Prueft je Aufruf, ob eine Transaktion den Abgleich-Stand dieses Restaurants sperrt.
    const probe = lockProbe(t);
    const probed: boolean[] = [];
    fake.duringNext('checkLive', async () => {
      probed.push(await probe());
    });
    const mark = fake.calls.length;

    const summary = await passAt(r, T0);

    expect(r.limits).toEqual([3]);
    expect(checks(fake.calls.slice(mark))).toEqual([
      { method: 'checkLive', agentId, spec: await specOf(t), version: 0, inTransaction: false },
    ]);
    expect(probed).toEqual([false]);
    expect(summary.notices).toEqual([]);
    expect(summary.failures).toEqual([]);
    expect(await liveCheckedAt(t)).toEqual(T0);
  });

  it('not due before live_checked_at + 24h: a second run the same day does not call the provider', async () => {
    const r = rig();
    await published(r);
    await passAt(r, T0);
    const mark = r.fake.calls.length;
    await passAt(r, at(hours(23)));
    expect(checks(r.fake.calls.slice(mark))).toEqual([]);
    await passAt(r, at(hours(24)));
    expect(checks(r.fake.calls.slice(mark))).toHaveLength(1);
  });

  it('tampered published version reports config drift and repairs nothing', async () => {
    const r = rig();
    const { t, agentId } = await published(r);
    const spec = await specOf(t);
    r.fake.tamper(agentId, 0, { ...spec, menu_names: ['Pizza Fremd (erfunden)'] });
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['verify_mismatch']);
    expect(changing(r.fake.calls.slice(mark))).toEqual([]);
    expect(r.fake.agent(agentId)?.publishedVersions).toEqual([0]);
    expect(await liveCheckedAt(t)).toEqual(T0);
    expect((await syncRow(migrator, t))['status']).toBe('synced');
  });

  it('foreign newer publish reports foreign_publish', async () => {
    const r = rig();
    const { t, agentId } = await published(r);
    r.fake.publishForeign(agentId);
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['foreign_publish']);
    expect(changing(r.fake.calls.slice(mark))).toEqual([]);
    expect((await syncRow(migrator, t))['published_version']).toBe(0);
  });

  it('pending publish skips without provider call, and counts as checked', async () => {
    const r = rig();
    const { t } = await published(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const synced = await syncVoiceAgent(r.deps, t, { trigger: 'command' });
    expect(synced).toMatchObject({ ok: true, outcome: 'written', status: 'synced' });
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(checks(r.fake.calls.slice(mark))).toEqual([]);
    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'info', code: 'drift_skipped_pending' }),
    ]);
    expect(await liveCheckedAt(t)).toEqual(T0);
  });

  it('a menu change not yet synced skips as well, without provider call', async () => {
    const r = rig();
    const { t } = await published(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(checks(r.fake.calls.slice(mark))).toEqual([]);
    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([expect.objectContaining({ code: 'drift_skipped_pending' })]);
  });

  it('concurrent publish discards the result', async () => {
    const r = rig();
    const { t } = await published(r);
    r.fake.duringNext('checkLive', async () => {
      await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
      const synced = await syncVoiceAgent(r.deps, t, { trigger: 'command' });
      if (!synced.ok) throw new Error('Testaufbau: Abgleich scheiterte');
      const pub = await publishVoiceAgent(r.deps, t);
      if (!pub.ok) throw new Error('Testaufbau: Veroeffentlichen scheiterte');
    });

    const summary = await passAt(r, T0);

    expect((await syncRow(migrator, t))['published_version']).toBe(1);
    expect(summary.notices).toEqual([]);
    expect(await liveCheckedAt(t)).toBeNull();
  });

  it("a run for A never reads or books B, and B's drift is reported only in B's run", async () => {
    const r = rig();
    const a = await published(r);
    const b = await published(r);
    r.fake.tamper(b.agentId, 0, { ...(await specOf(b.t)), menu_names: ['Pizza Fremd (erfunden)'] });
    r.mine.delete(b.t);
    const mark = r.fake.calls.length;

    const onlyA = await passAt(r, T0);

    expect(checks(r.fake.calls.slice(mark)).map((c) => c.agentId)).toEqual([a.agentId]);
    expect(onlyA.notices).toEqual([]);
    expect(await liveCheckedAt(b.t)).toBeNull();

    r.mine.add(b.t);
    const withB = await passAt(r, at(hours(1)));
    expect(withB.notices.map((n) => [n.tenantId, n.code])).toEqual([[b.t, 'verify_mismatch']]);
    expect(await liveCheckedAt(a.t)).toEqual(T0);
  });

  it('rate_limited ends the pass, books no check, and holds the restaurant back for an hour', async () => {
    const r = rig();
    const a = await published(r);
    const b = await published(r);
    r.fake.failNext('checkLive', 'rate_limited', { httpStatus: 429 });
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(summary.runs).toEqual([expect.objectContaining({ tenants: 1, stopped: true })]);
    const throttled = checks(r.fake.calls.slice(mark));
    expect(throttled).toHaveLength(1);
    expect(summary.notices).toEqual([]);
    expect(await liveCheckedAt(a.t)).toBeNull();
    expect(await liveCheckedAt(b.t)).toBeNull();
    // Bei gleicher Faelligkeit entscheidet die Kennung, welches zuerst dran war.
    const [held, other] = throttled[0]?.agentId === a.agentId ? [a, b] : [b, a];

    // Ein dauerhaft gedrosseltes Restaurant verdraengt so die uebrigen nicht.
    const next = r.fake.calls.length;
    await passAt(r, at(minutes(1)));
    expect(checks(r.fake.calls.slice(next)).map((c) => c.agentId)).toEqual([other.agentId]);
    const later = r.fake.calls.length;
    await passAt(r, at(hours(1)));
    expect(checks(r.fake.calls.slice(later)).map((c) => c.agentId)).toEqual([held.agentId]);
    expect(await liveCheckedAt(held.t)).toEqual(at(hours(1)));
  });

  it('a passing provider error is only logged and tried again after an hour', async () => {
    const r = rig();
    const { t } = await published(r);
    r.fake.failNext('checkLive', 'server_error', { httpStatus: 500 });

    const summary = await passAt(r, T0);

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      expect.objectContaining({
        tenantId: t,
        level: 'warn',
        code: 'server_error',
        httpStatus: 500,
      }),
    ]);
    expect(await liveCheckedAt(t)).toBeNull();
    const mark = r.fake.calls.length;
    await passAt(r, at(hours(1) - minutes(1)));
    expect(checks(r.fake.calls.slice(mark))).toEqual([]);
    await passAt(r, at(hours(1)));
    expect(checks(r.fake.calls.slice(mark))).toHaveLength(1);
    expect(await liveCheckedAt(t)).toEqual(at(hours(1)));
  });

  it('an agent the provider no longer knows is reported as not_found', async () => {
    const r = rig();
    const { t } = await published(r);
    r.fake.failNext('checkLive', 'not_found', { httpStatus: 404 });
    const summary = await passAt(r, T0);
    expect(summary.notices).toEqual([
      expect.objectContaining({ tenantId: t, code: 'not_found', httpStatus: 404 }),
    ]);
    expect(await liveCheckedAt(t)).toEqual(T0);
  });

  it('reports drift_overdue once a day while the last completed check is 48 hours old or older', async () => {
    const r = rig();
    const { t } = await published(r);
    await passAt(r, T0);
    expect(await liveCheckedAt(t)).toEqual(T0);
    const failAt = async (
      when: Date,
      error: 'timeout' | 'network' | 'server_error' | 'rate_limited',
    ) => {
      r.fake.failNext('checkLive', error);
      const summary = await passAt(r, when);
      expect(summary.runs).toEqual([expect.objectContaining({ tenants: 1 })]);
      return noticesOf(summary, t);
    };

    expect(await failAt(at(hours(24)), 'timeout')).toEqual([]);
    expect(await failAt(at(hours(47)), 'network')).toEqual([]);
    expect(await failAt(at(hours(48)), 'server_error')).toEqual(['drift_overdue']);
    expect(await failAt(at(hours(49)), 'rate_limited')).toEqual([]);
    expect(await failAt(at(hours(71)), 'timeout')).toEqual([]);
    expect(await failAt(at(hours(72)), 'timeout')).toEqual(['drift_overdue']);

    const ok = await passAt(r, at(hours(73)));
    expect(noticesOf(ok, t)).toEqual([]);
    expect(await liveCheckedAt(t)).toEqual(at(hours(73)));
    expect(await failAt(at(hours(97)), 'timeout')).toEqual([]);
  });

  it('a draft left unpublished for a day reports publish_pending_stale, once a day', async () => {
    const r = rig();
    const { t } = await published(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const synced = await syncVoiceAgent(r.deps, t, { trigger: 'command' });
    expect(synced).toMatchObject({ ok: true, outcome: 'written', status: 'synced' });

    expect(noticesOf(await passAt(r, T0), t)).toEqual([]);
    const day = await passAt(r, at(hours(24)));
    expect(noticesOf(day, t)).toEqual(['publish_pending_stale']);
    expect(await liveCheckedAt(t)).toEqual(at(hours(24)));
    const sameDay = await passAt(r, at(hours(24) + minutes(1)));
    expect(sameDay.runs).toEqual([expect.objectContaining({ tenants: 0 })]);
    expect(noticesOf(await passAt(r, at(hours(48))), t)).toEqual(['publish_pending_stale']);

    // Veroeffentlicht: Der naechste Lauf prueft wieder und meldet nichts.
    clock = at(hours(49));
    const pub = await publishVoiceAgent(r.deps, t);
    expect(pub.ok).toBe(true);
    const mark = r.fake.calls.length;
    expect(noticesOf(await passAt(r, at(hours(72))), t)).toEqual([]);
    expect(checks(r.fake.calls.slice(mark))).toHaveLength(1);
    await renameDish(migrator, t, 'Pizza Neu (erfunden)', 'Pizza Wieder (erfunden)');
    expect(noticesOf(await passAt(r, at(hours(96))), t)).toEqual([]);
  });

  it('without a matching active agent the day still counts as checked, with a log line', async () => {
    const r = rig();
    const { t } = await published(r);
    await asOwner(migrator, t, 'update voice_agents set revoked_at = $1', [at(-hours(1))]);
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(checks(r.fake.calls.slice(mark))).toEqual([]);
    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'info', code: 'drift_no_agent' }),
    ]);
    expect(await liveCheckedAt(t)).toEqual(T0);
    const next = await passAt(r, at(minutes(1)));
    expect(next.runs).toEqual([expect.objectContaining({ tenants: 0 })]);
  });

  it('a setup that cannot be built is skipped without provider call and counts as checked', async () => {
    const r = rig();
    const { t } = await published(r);
    await renameRestaurant(migrator, t, 'Trattoria\nKaputt (erfunden)');
    const mark = r.fake.calls.length;

    const summary = await passAt(r, T0);

    expect(checks(r.fake.calls.slice(mark))).toEqual([]);
    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'info', code: 'spec_invalid' }),
    ]);
    expect(await liveCheckedAt(t)).toEqual(T0);
  });
});
