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
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  createFakeFallbackAgentAdmin,
  type FakeAgentAdmin,
  type FakeFallbackAgentAdmin,
} from '@fluvo/module-voice/testing';
import type { VoiceAgentRole } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DISHES,
  fallbackDeps,
  revokeRoleByHand,
  roleRow,
  seedBothAgents,
  setNumber,
  type WithBothAgents,
} from './helpers/role-db.js';
import { seedRestaurant, specOf, syncDeps } from './helpers/sync-db.js';

// Der tägliche Drift-Abgleich mit beiden Agenten, gegen echtes PostgreSQL als `fluvo_app`, die Uhr gestellt. Jede Rolle
// hat ihren eigenen Takt (`voice_drift`, `voice_fallback_drift`), fragt nur nach ihrem Agenten und bucht nur dessen
// Stand: Wirft der Abgleich des einen, antwortet der Anbieter ihm nicht oder drosselt er ihn, ändert das am Stand und an
// der Meldung des anderen nichts. Die Codes des Notfall-Agenten tragen das Präfix `fallback_`. Der Rundblick ist der
// echte, beschränkt auf die Restaurants dieses Tests. Erfundene Namen und Preise, Rufnummern aus dem Bereich
// +49 30 23125 xxx.

const T0 = new Date('2026-12-18T09:00:00.000Z');
const HOUR = 3_600_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);
const NUMBER = '+493023125061';

const ORDER_TIMER = 'voice_drift';
const FALLBACK_TIMER = 'voice_fallback_drift';

let migrator: DbClient;
let clock: Date;
let label = 0;

interface Rig {
  readonly registry: EventRegistry;
  readonly order: FakeAgentAdmin;
  readonly fallback: FakeFallbackAgentAdmin;
  readonly deps: VoiceAgentSyncDeps;
  // Dieselben Ports ohne Notfall-Teil: legt nur den Bestell-Agenten an und veröffentlicht nur ihn.
  readonly orderDeps: VoiceAgentSyncDeps;
  readonly mine: Set<string>;
}

function rig(): Rig {
  const order = createFakeAgentAdmin();
  const fallback = createFakeFallbackAgentAdmin();
  const orderDeps = syncDeps(order, () => clock);
  const deps = syncDeps(order, () => clock, { fallback: fallbackDeps(fallback) });
  const mine = new Set<string>();
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      drift: {
        deps,
        listDueTenants: async (now, role, limit) => {
          const all = await listTenantsWithDueVoiceDrift(now, role, 100_000);
          return all.filter((t) => mine.has(t)).slice(0, limit);
        },
      },
    });
  });
  return { registry, order, fallback, deps, orderDeps, mine };
}

async function publish(deps: VoiceAgentSyncDeps, t: string): Promise<void> {
  const published = await publishVoiceAgent(deps, t);
  if (!published.ok) throw new Error(`Testaufbau: Veröffentlichen scheiterte (${published.error})`);
}

const nextName = (): string => {
  label += 1;
  return `Trattoria Drift Rolle ${label} (erfunden)`;
};

async function withoutFallback(r: Rig): Promise<string> {
  const t = await seedRestaurant(migrator, nextName(), DISHES);
  await setNumber(migrator, t, NUMBER);
  const created = await createVoiceAgent(r.orderDeps, t);
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  await publish(r.orderDeps, t);
  return t;
}

async function withUnpublishedFallback(r: Rig): Promise<string> {
  const { t } = await seedBothAgents(migrator, r.deps, nextName(), NUMBER);
  await publish(r.orderDeps, t);
  return t;
}

// Beide veröffentlicht, danach der Agent einer Rolle von Hand widerrufen.
async function withRevoked(r: Rig, role: VoiceAgentRole): Promise<string> {
  const { t } = await seedBothAgents(migrator, r.deps, nextName(), NUMBER);
  await publish(r.deps, t);
  await revokeRoleByHand(migrator, t, role, T0);
  r.mine.add(t);
  return t;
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

// Beide Agenten veröffentlicht und fällig.
async function withBothPublished(r: Rig): Promise<WithBothAgents> {
  const x = await seedBothAgents(migrator, r.deps, nextName(), NUMBER);
  await publish(r.deps, x.t);
  r.mine.add(x.t);
  return x;
}

// Was der eine Agent erlebt, während der andere eine Abweichung hat.
type Trouble = 'throw' | 'timeout' | 'rate_limited';

// Der nächste Abgleich des Agenten dieser Rolle scheitert so. Der Wurf trägt eine Meldung, die nirgends erscheinen darf.
function troubleNext(r: Rig, role: VoiceAgentRole, trouble: Trouble): void {
  const admin = role === 'order' ? r.order : r.fallback;
  if (trouble !== 'throw') {
    admin.failNext('checkLive', trouble);
    return;
  }
  admin.duringNext('checkLive', () =>
    Promise.reject(Object.assign(new Error(`Absturz bei ${NUMBER}`), { code: '40001' })),
  );
}

// Ändert die veröffentlichte Einrichtung des Agenten dieser Rolle von Hand.
async function tamper(r: Rig, x: WithBothAgents, role: VoiceAgentRole): Promise<void> {
  const restaurant_name = 'Von Hand (erfunden)';
  if (role === 'order') {
    r.order.tamper(x.orderAgentId, 0, { ...(await specOf(x.t)), restaurant_name });
    return;
  }
  const live = r.fallback.agent(x.fallbackAgentId)?.specs.get(0);
  if (live === undefined) throw new Error('Testaufbau: keine veröffentlichte Version');
  r.fallback.tamper(x.fallbackAgentId, 0, { ...live, restaurant_name });
}

const timerOf = (role: VoiceAgentRole): string => (role === 'order' ? ORDER_TIMER : FALLBACK_TIMER);
const codeOf = (role: VoiceAgentRole, code: string): string =>
  role === 'order' ? code : `fallback_${code}`;

// Wie der Stand nach dem Scheitern aussieht: Ein Wurf zählt als Prüfung des Tages, ein Fehler, den Warten behebt, hält
// eine Stunde zurück.
const bookedAfter = (trouble: Trouble) =>
  trouble === 'throw'
    ? { live_checked_at: T0, live_retry_at: null }
    : { live_checked_at: null, live_retry_at: at(HOUR) };

const checks = (calls: readonly { readonly method: string }[]): number =>
  calls.filter((call) => call.method === 'checkLive').length;

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  clock = T0;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('the drift check books each agent on its own', () => {
  it.each([
    ['missing', withoutFallback],
    ['never published', withUnpublishedFallback],
  ] as const)(
    'with the fallback agent %s, an order agent the provider did not answer for is not checked yet',
    async (_label, build) => {
      const r = rig();
      const t = await build(r);
      r.mine.add(t);
      r.order.failNext('checkLive', 'timeout');

      const failed = await passAt(r, T0);

      expect(failed.runs).toMatchObject([{ tenants: 1 }, { tenants: 0 }]);
      expect(failed.notices).toEqual([]);
      expect(failed.logs).toEqual([
        { moduleKey: 'voice', timer: ORDER_TIMER, tenantId: t, level: 'warn', code: 'timeout' },
      ]);
      expect(await roleRow(migrator, t, 'order')).toMatchObject(bookedAfter('timeout'));

      // Nach einer Stunde ist er wieder dran, nicht erst am nächsten Tag.
      await passAt(r, at(HOUR));
      expect(checks(r.order.calls)).toBe(2);
      expect(await roleRow(migrator, t, 'order')).toMatchObject({
        live_checked_at: at(HOUR),
        live_retry_at: null,
      });
      expect(r.fallback.calls.filter((call) => call.method === 'checkLive')).toEqual([]);
    },
  );

  it.each([
    ['order', 'fallback'],
    ['fallback', 'order'],
  ] as const)(
    'the timer of the %s agent asks for and books only its own agent, never the %s agent',
    async (role, other) => {
      const r = rig();
      const { t } = await withBothPublished(r);
      const before = await roleRow(migrator, t, other);

      const summary = await passAt(r, T0, [timerOf(role)]);

      expect(summary.notices).toEqual([]);
      expect(checks((role === 'order' ? r.order : r.fallback).calls)).toBe(1);
      expect(checks((other === 'order' ? r.order : r.fallback).calls)).toBe(0);
      expect(await roleRow(migrator, t, role)).toMatchObject({ live_checked_at: T0 });
      expect(await roleRow(migrator, t, other)).toEqual(before);
    },
  );

  it.each([
    ['fallback', 'order'],
    ['order', 'fallback'],
  ] as const)(
    'with the %s agent revoked by hand, only its own state counts as checked, not that of the %s agent',
    async (revoked, other) => {
      const r = rig();
      const t = await withRevoked(r, revoked);
      const before = await roleRow(migrator, t, other);

      await passAt(r, T0, [timerOf(revoked)]);
      expect(await roleRow(migrator, t, revoked)).toMatchObject({ live_checked_at: T0 });
      expect(await roleRow(migrator, t, other)).toEqual(before);

      troubleNext(r, other, 'timeout');
      await passAt(r, T0, [timerOf(other)]);
      expect(await roleRow(migrator, t, other)).toMatchObject(bookedAfter('timeout'));
      expect(await roleRow(migrator, t, revoked)).toMatchObject({ live_checked_at: T0 });
    },
  );
});

describe('trouble at one agent leaves the drift check of the other alone', () => {
  it.each<[VoiceAgentRole, VoiceAgentRole, Trouble]>([
    ['order', 'fallback', 'throw'],
    ['order', 'fallback', 'timeout'],
    ['order', 'fallback', 'rate_limited'],
    ['fallback', 'order', 'throw'],
    ['fallback', 'order', 'timeout'],
    ['fallback', 'order', 'rate_limited'],
  ])(
    'the %s agent in trouble, the %s agent deviates (%s): the deviation is reported and booked',
    async (role, other, trouble) => {
      const r = rig();
      const x = await withBothPublished(r);
      await tamper(r, x, other);
      troubleNext(r, role, trouble);

      const summary = await passAt(r, T0);

      expect(summary.notices).toEqual([
        {
          moduleKey: 'voice',
          timer: timerOf(other),
          tenantId: x.t,
          code: codeOf(other, 'verify_mismatch'),
        },
      ]);
      const where = { moduleKey: 'voice', timer: timerOf(role), tenantId: x.t };
      expect(summary.failures).toEqual(
        trouble === 'throw'
          ? [{ reason: 'tenant_failed', ...where, errorClass: 'database', sqlstate: '40001' }]
          : [],
      );
      expect(summary.logs ?? []).toEqual(
        trouble === 'throw' ? [] : [{ ...where, level: 'warn', code: codeOf(role, trouble) }],
      );
      expect(summary.runs.map((run) => [run.timer, run.stopped])).toEqual(
        [ORDER_TIMER, FALLBACK_TIMER].map((timer) => [
          timer,
          trouble === 'rate_limited' && timer === timerOf(role),
        ]),
      );
      expect(await roleRow(migrator, x.t, role)).toMatchObject(bookedAfter(trouble));
      expect(await roleRow(migrator, x.t, other)).toMatchObject({
        live_checked_at: T0,
        live_retry_at: null,
      });
    },
  );

  it.each<[VoiceAgentRole, VoiceAgentRole, Trouble]>([
    ['order', 'fallback', 'timeout'],
    ['order', 'fallback', 'rate_limited'],
    ['fallback', 'order', 'timeout'],
    ['fallback', 'order', 'rate_limited'],
  ])(
    'a throw at the %s agent keeps the retry time of the %s agent (%s): it alone is due an hour later',
    async (role, other, trouble) => {
      const r = rig();
      const { t } = await withBothPublished(r);
      troubleNext(r, role, 'throw');
      troubleNext(r, other, trouble);

      const summary = await passAt(r, T0);

      expect(summary.failures).toMatchObject([{ timer: timerOf(role), tenantId: t }]);
      expect(await roleRow(migrator, t, role)).toMatchObject(bookedAfter('throw'));
      expect(await roleRow(migrator, t, other)).toMatchObject(bookedAfter(trouble));

      const later = await passAt(r, at(HOUR));
      expect(later.runs.map((run) => [run.timer, run.tenants])).toEqual(
        [ORDER_TIMER, FALLBACK_TIMER].map((timer) => [timer, timer === timerOf(other) ? 1 : 0]),
      );
      expect(await roleRow(migrator, t, other)).toMatchObject({
        live_checked_at: at(HOUR),
        live_retry_at: null,
      });
    },
  );

  it('a provider throttling the order agent ends only the pass of its timer for the other restaurants', async () => {
    const r = rig();
    const a = await withBothPublished(r);
    const b = await withBothPublished(r);
    troubleNext(r, 'order', 'rate_limited');

    const summary = await passAt(r, T0);

    expect(summary.runs).toMatchObject([
      { timer: ORDER_TIMER, tenants: 1, stopped: true },
      { timer: FALLBACK_TIMER, tenants: 2, stopped: false },
    ]);
    expect(checks(r.order.calls)).toBe(1);
    for (const { t } of [a, b]) {
      expect(await roleRow(migrator, t, 'fallback')).toMatchObject({ live_checked_at: T0 });
      expect(await roleRow(migrator, t, 'order')).toMatchObject({ live_checked_at: null });
    }
  });

  it.each<Trouble>(['throw', 'timeout', 'rate_limited'])(
    'trouble at both agents of one restaurant changes nothing at another one (%s)',
    async (trouble) => {
      const r = rig();
      const a = await withBothPublished(r);
      const b = await withBothPublished(r);
      r.mine.delete(b.t);
      const rowsOfB = async () => [
        await roleRow(migrator, b.t, 'order'),
        await roleRow(migrator, b.t, 'fallback'),
      ];
      const before = await rowsOfB();
      troubleNext(r, 'order', trouble);
      troubleNext(r, 'fallback', trouble);

      await passAt(r, T0);

      for (const role of ['order', 'fallback'] as const) {
        expect(await roleRow(migrator, a.t, role)).toMatchObject(bookedAfter(trouble));
      }
      expect(await rowsOfB()).toEqual(before);
    },
  );
});
