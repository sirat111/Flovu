import {
  createEventRegistry,
  runDispatchPass,
  runTimerPass,
  setTenantTransferPhone,
  type EventRegistry,
  type TimerPassSummary,
} from '@fluvo/core';
import { listTenantsWithDueVoiceSync, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createVoiceAgent,
  publishVoiceAgent,
  registerVoiceModule,
  revokeVoiceAgent,
  syncVoiceAgent,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  createFakeFallbackAgentAdmin,
  type FakeAgentAdmin,
  type FakeFallbackAgentAdmin,
} from '@fluvo/module-voice/testing';
import type { VoiceAutoPublish } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DISH,
  DISHES,
  fallbackDeps,
  findRoleRow,
  holdingRoleRow,
  markRoleAt,
  revokeRoleByHand,
  roleRow,
  seedBothAgents,
  setNumber,
  type WithBothAgents,
} from './helpers/role-db.js';
import { lastEventAt, renameDish, seedRestaurant, syncDeps } from './helpers/sync-db.js';

// Der eigene Takt des Notfall-Agenten (`voice_fallback_sync`) neben dem des Bestell-Agenten (`voice_sync`), gegen echtes
// PostgreSQL als `fluvo_app`, beide Anbieter-Ports als Attrappe, die Uhr gestellt (ADR 0068). Jeder Takt fragt nach seiner
// Rolle, gleicht nur sie ab und bucht nur ihren Stand: Was beim einen scheitert, ändert am anderen nichts. Der
// Notfall-Agent wird nie von selbst veröffentlicht; ein neuer Entwurf geht deshalb sofort an den Meldeweg. Seine Codes
// tragen das Präfix `fallback_`. Ein Restaurant ohne Notfall-Agent berührt dieser Takt nie. Keine Meldung, keine Logzeile
// und kein Fehler nennt eine Rufnummer. Andere Testdateien teilen die Datenbank: Der Rundblick ist der echte, sein
// Ergebnis wird auf die Restaurants dieses Tests beschränkt. Erfundene Namen und Preise, Rufnummern aus dem Bereich
// +49 30 23125 xxx.

const T0 = new Date('2026-12-18T09:00:00.000Z');
const seconds = (n: number): number => n * 1_000;
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const ORDER_TIMER = 'voice_sync';
const FALLBACK_TIMER = 'voice_fallback_sync';

const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f3' } as const;
const NUMBER = '+493023125031';
const NEW_NUMBER = '+493023125032';
const NUMBER_B = '+493023125041';
const NEW_NUMBER_B = '+493023125042';

let migrator: DbClient;
let clock: Date;
let label = 0;

interface Rig {
  readonly registry: EventRegistry;
  readonly order: FakeAgentAdmin;
  readonly fallback: FakeFallbackAgentAdmin;
  readonly deps: VoiceAgentSyncDeps;
  readonly mine: Set<string>;
}

function rig(autoPublish: VoiceAutoPublish = 'off'): Rig {
  const order = createFakeAgentAdmin();
  const fallback = createFakeFallbackAgentAdmin();
  const deps = syncDeps(order, () => clock, { autoPublish, fallback: fallbackDeps(fallback) });
  const mine = new Set<string>();
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      sync: {
        deps,
        listDueTenants: async (now, role, templateVersion, limit) => {
          const all = await listTenantsWithDueVoiceSync(now, role, templateVersion, 100_000);
          return all.filter((t) => mine.has(t)).slice(0, limit);
        },
      },
    });
  });
  return { registry, order, fallback, deps, mine };
}

async function both(r: Rig, number: string = NUMBER): Promise<WithBothAgents> {
  label += 1;
  const name = `Trattoria Notfalltakt ${label} (erfunden)`;
  const x = await seedBothAgents(migrator, r.deps, name, number);
  r.mine.add(x.t);
  return x;
}

// Ein Restaurant, dessen zweite Nummer zur Zeit `when` geändert und dessen Notfall-Stand dazu markiert ist.
async function numberChanged(
  r: Rig,
  when: Date,
  from: string = NUMBER,
  to: string = NEW_NUMBER,
): Promise<WithBothAgents> {
  const x = await both(r, from);
  await setNumber(migrator, x.t, to);
  await markRoleAt(migrator, x.t, 'fallback', when);
  return x;
}

async function menuChanged(t: string, when: Date): Promise<void> {
  await renameDish(migrator, t, DISH, 'Pizza Neu (erfunden)');
  await markRoleAt(migrator, t, 'order', when);
}

async function publishBoth(r: Rig, t: string): Promise<void> {
  const published = await publishVoiceAgent(r.deps, t);
  if (!published.ok) throw new Error(`Testaufbau: Veröffentlichen scheiterte (${published.error})`);
}

// Ein Durchlauf der Takte; ohne Angabe beider. Gilt für jeden: Die Takte gibt es, und nichts nennt eine Rufnummer.
async function passAt(
  r: Rig,
  when: Date,
  names: readonly string[] = [ORDER_TIMER, FALLBACK_TIMER],
): Promise<TimerPassSummary> {
  clock = when;
  const summary = await runTimerPass(r.registry, { now: () => clock, names });
  expect(summary.runs.map((run) => run.timer)).toEqual([...names]);
  expect(JSON.stringify(summary)).not.toContain('23125');
  return summary;
}

// Wie viele Restaurants der Takt in diesem Durchlauf aufgriff.
const turned = (summary: TimerPassSummary, timer: string): number | undefined =>
  summary.runs.find((run) => run.timer === timer)?.tenants;

const notice = (timer: string, tenantId: string, code: string, httpStatus?: number) => ({
  moduleKey: 'voice',
  timer,
  tenantId,
  code,
  ...(httpStatus === undefined ? {} : { httpStatus }),
});

const logLine = (
  timer: string,
  tenantId: string,
  level: 'info' | 'warn',
  code: string,
  httpStatus?: number,
) => ({ ...notice(timer, tenantId, code, httpStatus), level });

const methodsSince = (
  calls: readonly { readonly method: string }[],
  mark: number,
): readonly string[] => calls.slice(mark).map((call) => call.method);

const rowsOf = async (t: string) => ({
  order: await roleRow(migrator, t, 'order'),
  fallback: await roleRow(migrator, t, 'fallback'),
});

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  clock = T0;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('the fallback sync timer', () => {
  it('does not take up a synced fallback agent all the time: only once a day, without the provider', async () => {
    const r = rig();
    const { t } = await both(r);
    const mark = r.fallback.calls.length;

    for (const offset of [seconds(30), minutes(1), hours(1), hours(23)]) {
      const quiet = await passAt(r, at(offset));
      expect(turned(quiet, FALLBACK_TIMER)).toBe(0);
      expect(turned(quiet, ORDER_TIMER)).toBe(0);
    }
    const daily = await passAt(r, at(hours(24) + seconds(30)));
    expect(turned(daily, FALLBACK_TIMER)).toBe(1);
    expect(turned(await passAt(r, at(hours(24) + minutes(1))), FALLBACK_TIMER)).toBe(0);

    expect(methodsSince(r.fallback.calls, mark)).toEqual([]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'synced',
      attempts: 0,
      checked_at: at(hours(24) + seconds(30)),
    });
  });

  it.each<VoiceAutoPublish>(['off', 'data_only'])(
    'with automatic publishing %s, a new number is written but never published, and reported at once',
    async (autoPublish) => {
      const r = rig(autoPublish);
      const { t, orderAgentId, fallbackAgentId } = await both(r);
      await publishBoth(r, t);
      await setNumber(migrator, t, NEW_NUMBER);
      await markRoleAt(migrator, t, 'fallback', T0);
      const before = await roleRow(migrator, t, 'order');
      const orderMark = r.order.calls.length;
      const mark = r.fallback.calls.length;

      expect(turned(await passAt(r, at(minutes(1))), FALLBACK_TIMER)).toBe(0);
      const written = await passAt(r, at(minutes(2)));

      expect(methodsSince(r.fallback.calls, mark)).toEqual(['writeDraft', 'readBack']);
      expect(r.fallback.calls[mark]).toMatchObject({
        agentId: fallbackAgentId,
        spec: { transfer_number: NEW_NUMBER },
      });
      expect(written.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_publish_pending')]);
      expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
        status: 'synced',
        published_version: 0,
      });

      // Danach nur noch eine Logzeile am Tag; veröffentlicht wird weiter nichts.
      const next = await passAt(r, at(minutes(2) + seconds(30)));
      expect(next.notices).toEqual([]);
      const daily = await passAt(r, at(hours(25)));
      expect(daily.notices).toEqual([]);
      expect(daily.logs).toContainEqual(
        logLine(FALLBACK_TIMER, t, 'warn', 'fallback_publish_pending'),
      );
      expect(methodsSince(r.fallback.calls, mark)).toEqual(['writeDraft', 'readBack']);
      expect(r.fallback.agent(fallbackAgentId)?.publishedVersions).toEqual([0]);

      expect(methodsSince(r.order.calls, orderMark)).toEqual([]);
      expect(r.order.agent(orderAgentId)?.publishedVersions).toEqual([0]);
      expect(await roleRow(migrator, t, 'order')).toMatchObject({
        status: 'synced',
        change_seq: before['change_seq'],
        synced_at: before['synced_at'],
      });
    },
  );

  it('a number changed and changed back matches the published version again: written, nothing to report', async () => {
    const r = rig();
    const { t, fallbackAgentId } = await both(r);
    await publishBoth(r, t);
    await setNumber(migrator, t, NEW_NUMBER);
    await markRoleAt(migrator, t, 'fallback', T0);
    expect((await passAt(r, at(minutes(2)))).notices).toEqual([
      notice(FALLBACK_TIMER, t, 'fallback_publish_pending'),
    ]);

    await setNumber(migrator, t, NUMBER);
    await markRoleAt(migrator, t, 'fallback', at(minutes(10)));
    const mark = r.fallback.calls.length;
    const back = await passAt(r, at(minutes(12)));

    expect(methodsSince(r.fallback.calls, mark)).toEqual(['writeDraft', 'readBack']);
    expect(r.fallback.calls[mark]).toMatchObject({ spec: { transfer_number: NUMBER } });
    expect(back.notices).toEqual([]);
    expect(back.logs).toBeUndefined();
    expect(r.fallback.agent(fallbackAgentId)?.publishedVersions).toEqual([0]);

    const daily = await passAt(r, at(hours(25)));
    expect(turned(daily, FALLBACK_TIMER)).toBe(1);
    expect(daily.notices).toEqual([]);
    expect((daily.logs ?? []).filter((log) => log.timer === FALLBACK_TIMER)).toEqual([]);
  });

  it('a number changed back within the quiet time writes and reports nothing', async () => {
    const r = rig();
    const { t } = await both(r);
    await publishBoth(r, t);
    await markRoleAt(migrator, t, 'fallback', T0);
    const mark = r.fallback.calls.length;

    const summary = await passAt(r, at(minutes(2)));

    expect(turned(summary, FALLBACK_TIMER)).toBe(1);
    expect(methodsSince(r.fallback.calls, mark)).toEqual([]);
    expect(summary.notices).toEqual([]);
    expect(summary.logs).toBeUndefined();
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({ status: 'synced' });
  });

  it('a menu change still goes live from the order timer with data_only, and leaves the fallback agent alone', async () => {
    const r = rig('data_only');
    const { t, orderAgentId } = await both(r);
    await publishBoth(r, t);
    await menuChanged(t, T0);
    const before = await roleRow(migrator, t, 'fallback');
    const mark = r.fallback.calls.length;

    const summary = await passAt(r, at(minutes(2)));

    expect(r.order.agent(orderAgentId)?.publishedVersions).toEqual([0, 1]);
    expect(summary.notices).toEqual([]);
    expect(summary.logs).toBeUndefined();
    expect(turned(summary, FALLBACK_TIMER)).toBe(0);
    expect(methodsSince(r.fallback.calls, mark)).toEqual([]);
    expect(await roleRow(migrator, t, 'fallback')).toEqual(before);
  });

  it('never touches a restaurant without a fallback agent: no call, no attempt, no notice, no log line', async () => {
    const r = rig();
    label += 1;
    const t = await seedRestaurant(migrator, `Trattoria Ohne Notfall ${label} (erfunden)`, DISHES);
    const orderDeps = syncDeps(r.order, () => clock);
    const created = await createVoiceAgent(orderDeps, t);
    if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
    r.mine.add(t);
    await menuChanged(t, T0);

    const due = await passAt(r, at(minutes(2)));
    expect(turned(due, ORDER_TIMER)).toBe(1);
    const summaries = [due];
    for (const offset of [minutes(3), hours(12), hours(25), hours(50)]) {
      summaries.push(await passAt(r, at(offset)));
    }

    for (const summary of summaries) {
      expect(turned(summary, FALLBACK_TIMER)).toBe(0);
      expect(summary.notices).toEqual([]);
      expect((summary.logs ?? []).filter((log) => log.timer === FALLBACK_TIMER)).toEqual([]);
      expect(summary.failures).toEqual([]);
    }
    expect(r.fallback.calls).toEqual([]);
    expect(await findRoleRow(migrator, t, 'fallback')).toBeUndefined();
    expect(await roleRow(migrator, t, 'order')).toMatchObject({
      status: 'synced',
      attempts: 0,
      hold_count: 0,
    });
  });
});

describe('a failing fallback agent leaves the order agent alone', () => {
  it('a failure that waiting may fix is logged with the prefix and holds back only the fallback agent', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    const before = await roleRow(migrator, t, 'order');
    r.fallback.failNext('writeDraft', 'server_error', { httpStatus: 503 });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      logLine(FALLBACK_TIMER, t, 'warn', 'fallback_server_error', 503),
    ]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'pending',
      attempts: 1,
      last_error_code: 'server_error',
      next_attempt_at: at(minutes(3)),
    });
    expect(await roleRow(migrator, t, 'order')).toEqual(before);
  });

  it('a given-up fallback agent is reported with the prefix, then reminded once a day', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    const before = await roleRow(migrator, t, 'order');
    r.fallback.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    const gaveUp = await passAt(r, at(minutes(2)));

    expect(gaveUp.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_unauthorized', 401)]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'failed',
      last_error_code: 'unauthorized',
      reported_at: at(minutes(2)),
    });
    expect(await roleRow(migrator, t, 'order')).toEqual(before);

    const mark = r.fallback.calls.length;
    expect((await passAt(r, at(hours(23)))).notices).toEqual([]);
    const reminder = await passAt(r, at(hours(24) + minutes(3)));
    expect(reminder.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_unauthorized')]);
    expect((await passAt(r, at(hours(24) + minutes(4)))).notices).toEqual([]);
    expect(methodsSince(r.fallback.calls, mark)).toEqual([]);
    expect(await roleRow(migrator, t, 'order')).toMatchObject({ status: 'synced', attempts: 0 });
  });

  it('a number that is gone gives up at once with fallback_spec_invalid, without the provider', async () => {
    const r = rig();
    const { t } = await both(r);
    await setNumber(migrator, t, null);
    await markRoleAt(migrator, t, 'fallback', T0);
    const before = await roleRow(migrator, t, 'order');
    const mark = r.fallback.calls.length;

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_spec_invalid')]);
    expect(methodsSince(r.fallback.calls, mark)).toEqual([]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'failed',
      last_error_code: 'spec_invalid',
    });
    expect(await roleRow(migrator, t, 'order')).toEqual(before);
  });

  it('a run that throws holds back only the fallback agent, and the failure names no number', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    const before = await roleRow(migrator, t, 'order');
    r.fallback.duringNext('writeDraft', () =>
      Promise.reject(new Error(`Absturz beim Schreiben von ${NEW_NUMBER}`)),
    );

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'voice',
        timer: FALLBACK_TIMER,
        tenantId: t,
        errorClass: 'other',
      },
    ]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      hold_count: 1,
      attempts: 0,
      next_attempt_at: at(minutes(3)),
    });
    expect(await roleRow(migrator, t, 'order')).toEqual(before);
  });

  it('a fallback agent revoked by hand counts attempts on its own state only, until it is given up', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    await revokeRoleByHand(migrator, t, 'fallback', T0);
    const before = await roleRow(migrator, t, 'order');
    const mark = r.fallback.calls.length;

    const first = await passAt(r, at(minutes(2)));
    expect(first.notices).toEqual([]);
    expect(first.logs).toEqual([logLine(FALLBACK_TIMER, t, 'warn', 'fallback_no_agent')]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'pending',
      attempts: 1,
    });

    const given: { readonly minute: number; readonly notices: unknown }[] = [];
    for (const minute of [3, 5, 9, 17, 33, 34]) {
      const summary = await passAt(r, at(minutes(minute)));
      if (summary.notices.length > 0) given.push({ minute, notices: summary.notices });
    }
    expect(given).toEqual([
      { minute: 33, notices: [notice(FALLBACK_TIMER, t, 'fallback_no_agent')] },
    ]);
    expect(methodsSince(r.fallback.calls, mark)).toEqual([]);
    expect(await roleRow(migrator, t, 'order')).toEqual(before);
  });

  it('a state held by another transaction is logged as fallback_busy', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    const before = await rowsOf(t);
    let summary: TimerPassSummary | undefined;
    await holdingRoleRow(migrator, t, 'fallback', async () => {
      summary = await passAt(r, at(minutes(2)));
    });
    expect(summary?.logs).toEqual([logLine(FALLBACK_TIMER, t, 'warn', 'fallback_busy')]);
    expect(await rowsOf(t)).toEqual(before);
  });

  it('a lost lease is reported as fallback_lease_lost', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    // Während des Schreibens steht der Prozess länger still, als die Sperre hält, und der Befehl übernimmt.
    r.fallback.duringNext('writeDraft', async () => {
      clock = at(minutes(8));
      await syncVoiceAgent(r.deps, t, { trigger: 'command' });
    });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_lease_lost')]);
  });

  it('a fallback agent revoked during the write is only logged, as fallback_retired', async () => {
    const r = rig();
    const { t, fallbackAgentId } = await numberChanged(r, T0);
    const before = await roleRow(migrator, t, 'order');
    r.fallback.duringNext('writeDraft', async () => {
      const revoked = await withTenant(t, (tx) =>
        revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: fallbackAgentId }, clock),
      );
      if (!revoked.ok) throw new Error('Testaufbau: Widerruf scheiterte');
    });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([logLine(FALLBACK_TIMER, t, 'info', 'fallback_retired')]);
    expect(await roleRow(migrator, t, 'order')).toEqual(before);
  });

  it('a throttled provider ends the pass of the fallback timer, not that of the order timer', async () => {
    const r = rig();
    const first = await numberChanged(r, T0);
    const second = await numberChanged(r, at(seconds(1)));
    await menuChanged(second.t, T0);
    r.fallback.failNext('writeDraft', 'rate_limited', { httpStatus: 429 });

    const summary = await passAt(r, at(minutes(3)));

    expect(summary.runs).toEqual([
      { moduleKey: 'voice', timer: ORDER_TIMER, tenants: 1, stopped: false },
      { moduleKey: 'voice', timer: FALLBACK_TIMER, tenants: 1, stopped: true },
    ]);
    expect(summary.logs).toContainEqual(
      logLine(FALLBACK_TIMER, first.t, 'warn', 'fallback_rate_limited', 429),
    );
    expect(await roleRow(migrator, second.t, 'fallback')).toMatchObject({
      status: 'pending',
      attempts: 0,
    });
  });
});

describe('a failing order agent leaves the fallback agent alone', () => {
  it('a given-up order agent is reported without a prefix and changes nothing at the fallback agent', async () => {
    const r = rig();
    const { t } = await both(r);
    await menuChanged(t, T0);
    const before = await roleRow(migrator, t, 'fallback');
    r.order.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([notice(ORDER_TIMER, t, 'unauthorized', 401)]);
    expect(await roleRow(migrator, t, 'order')).toMatchObject({ status: 'failed' });
    expect(await roleRow(migrator, t, 'fallback')).toEqual(before);
  });

  it('a run of the order agent that throws holds back only the order agent', async () => {
    const r = rig();
    const { t } = await both(r);
    await menuChanged(t, T0);
    const before = await roleRow(migrator, t, 'fallback');
    r.order.duringNext('writeDraft', () => Promise.reject(new Error('Absturz (erfunden)')));

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.failures).toHaveLength(1);
    expect(await roleRow(migrator, t, 'order')).toMatchObject({ hold_count: 1 });
    expect(await roleRow(migrator, t, 'fallback')).toEqual(before);
  });

  it('an order agent revoked by hand counts no attempt at the fallback agent', async () => {
    const r = rig();
    const { t } = await both(r);
    await menuChanged(t, T0);
    await revokeRoleByHand(migrator, t, 'order', T0);
    const before = await roleRow(migrator, t, 'fallback');

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.logs).toEqual([logLine(ORDER_TIMER, t, 'warn', 'no_agent')]);
    expect(await roleRow(migrator, t, 'order')).toMatchObject({ attempts: 1 });
    expect(await roleRow(migrator, t, 'fallback')).toEqual(before);
  });

  it('with both given up, each timer reports, books and reminds only its own agent', async () => {
    const r = rig();
    const { t } = await numberChanged(r, T0);
    await menuChanged(t, T0);
    r.order.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });
    r.fallback.failNext('writeDraft', 'invalid_request', { httpStatus: 422 });

    const failed = await passAt(r, at(minutes(2)));
    expect(failed.notices).toEqual([
      notice(ORDER_TIMER, t, 'unauthorized', 401),
      notice(FALLBACK_TIMER, t, 'fallback_invalid_request', 422),
    ]);

    // Nur der Bestell-Takt läuft: Seine Erinnerung gilt nicht als Meldung des Notfall-Agenten.
    const day = at(hours(24) + minutes(3));
    const order = await passAt(r, day, [ORDER_TIMER]);
    expect(order.notices).toEqual([notice(ORDER_TIMER, t, 'unauthorized')]);
    expect(await roleRow(migrator, t, 'order')).toMatchObject({ reported_at: day });
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({ reported_at: at(minutes(2)) });

    const fallback = await passAt(r, at(hours(24) + minutes(4)));
    expect(fallback.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_invalid_request')]);
    expect(await roleRow(migrator, t, 'order')).toMatchObject({ reported_at: day });
    expect((await passAt(r, at(hours(24) + minutes(5)))).notices).toEqual([]);
  });
});

describe('two restaurants in the fallback sync timer', () => {
  it('a new number of B writes only the fallback agent of B, and its failure never touches A', async () => {
    const r = rig();
    const a = await both(r, NUMBER);
    const b = await numberChanged(r, T0, NUMBER_B, NEW_NUMBER_B);
    const beforeA = await rowsOf(a.t);
    const mark = r.fallback.calls.length;
    r.fallback.failNext('writeDraft', 'server_error');

    const failed = await passAt(r, at(minutes(2)));
    const written = await passAt(r, at(minutes(3)));

    expect(failed.logs?.map((log) => log.tenantId)).toEqual([b.t]);
    expect(written.notices).toEqual([notice(FALLBACK_TIMER, b.t, 'fallback_publish_pending')]);
    const calls = r.fallback.calls.slice(mark);
    expect(new Set(calls.map((call) => call.agentId))).toEqual(new Set([b.fallbackAgentId]));
    expect(await rowsOf(a.t)).toEqual(beforeA);

    // A bekommt später seine eigene neue Nummer, nie die von B.
    await setNumber(migrator, a.t, NEW_NUMBER);
    await markRoleAt(migrator, a.t, 'fallback', at(minutes(4)));
    const later = r.fallback.calls.length;
    await passAt(r, at(minutes(6)));
    const ofA = r.fallback.calls.slice(later);
    expect(new Set(ofA.map((call) => call.agentId))).toEqual(new Set([a.fallbackAgentId]));
    expect(ofA[0]?.spec?.transfer_number).toBe(NEW_NUMBER);
  });
});

describe('from the owner to the draft of the fallback agent', () => {
  it('a number changed by the owner is written after the quiet time, reported and not published', async () => {
    const r = rig('data_only');
    // Das Ereignis trägt die Zeit der Datenbank; die gestellte Uhr beginnt deshalb bei jetzt.
    clock = new Date();
    const { t, fallbackAgentId } = await both(r);
    const b = await both(r, NUMBER_B);
    await publishBoth(r, t);
    await publishBoth(r, b.t);
    const before = await roleRow(migrator, t, 'order');
    const beforeB = await rowsOf(b.t);
    const orderMark = r.order.calls.length;
    const mark = r.fallback.calls.length;

    const changed = await withTenant(t, (tx) =>
      setTenantTransferPhone(tx, { ...OWNER, transfer_phone: NEW_NUMBER }),
    );
    expect(changed).toEqual({ ok: true, changed: true });
    const occurred = await lastEventAt(migrator, t, 'tenant.transfer_phone_changed');
    const dispatched = await runDispatchPass(r.registry, {
      now: () => new Date(),
      listTenants: () => Promise.resolve([t, b.t]),
    });

    expect(dispatched).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'pending',
      changed_at: occurred,
      pending_since: occurred,
    });
    expect(await roleRow(migrator, t, 'order')).toEqual(before);

    const early = await passAt(r, new Date(occurred.getTime() + minutes(1)));
    expect(turned(early, FALLBACK_TIMER)).toBe(0);
    // Eine Sekunde Abstand, weil die Datenbank feiner als Millisekunden misst.
    const due = await passAt(r, new Date(occurred.getTime() + minutes(2) + seconds(1)));

    expect(due.notices).toEqual([notice(FALLBACK_TIMER, t, 'fallback_publish_pending')]);
    expect(methodsSince(r.fallback.calls, mark)).toEqual(['writeDraft', 'readBack']);
    expect(r.fallback.calls[mark]).toMatchObject({
      agentId: fallbackAgentId,
      spec: { transfer_number: NEW_NUMBER },
    });
    expect(r.fallback.agent(fallbackAgentId)?.publishedVersions).toEqual([0]);
    expect(methodsSince(r.order.calls, orderMark)).toEqual([]);
    expect(await roleRow(migrator, t, 'order')).toEqual(before);
    expect(await rowsOf(b.t)).toEqual(beforeB);
  });

  it('the publish command settles what the timer reported', async () => {
    const r = rig();
    const { t, fallbackAgentId } = await both(r);
    await publishBoth(r, t);
    await setNumber(migrator, t, NEW_NUMBER);
    await markRoleAt(migrator, t, 'fallback', T0);
    expect((await passAt(r, at(minutes(2)))).notices).toHaveLength(1);

    clock = at(minutes(5));
    await publishBoth(r, t);
    expect(r.fallback.agent(fallbackAgentId)?.publishedVersions).toEqual([0, 1]);

    const daily = await passAt(r, at(hours(25)));
    expect(turned(daily, FALLBACK_TIMER)).toBe(1);
    expect(daily.notices).toEqual([]);
    expect((daily.logs ?? []).filter((log) => log.timer === FALLBACK_TIMER)).toEqual([]);
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({ published_version: 1 });
  });
});
