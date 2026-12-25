import { randomUUID } from 'node:crypto';
import {
  createEventRegistry,
  runDispatchPass,
  runTimerPass,
  setMenuItemSizePrice,
  tenantScope,
  type EventRegistry,
  type RegisteredTimer,
  type TenantScope,
  type TimerNotice,
  type TimerPassSummary,
} from '@fluvo/core';
import { listTenantsWithDueVoiceSync, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  createVoiceAgent,
  publishVoiceAgent,
  registerVoiceModule,
  revokeVoiceAgent,
  syncVoiceAgent,
  VOICE_MODULE_KEY,
  type VoiceAgentAdmin,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  type FakeAgentAdmin,
  type FakeAgentAdminCall,
} from '@fluvo/module-voice/testing';
import type { AgentSpec, VoiceAutoPublish } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  asOwner,
  lastEventAt,
  markAt,
  renameDish,
  renameRestaurant,
  seedRestaurant,
  specOf,
  syncDeps,
  syncRow,
  type Dish,
} from './helpers/sync-db.js';

// Der Abgleich-Takt des Moduls `voice` (ADR 0068 Punkt 6, ADR 0056 Punkt 5) gegen echtes PostgreSQL als `fluvo_app`,
// der Anbieter als Attrappe, die Uhr gestellt. Der Takt laeuft alle 30 Sekunden, nimmt hoechstens 5 faellige
// Restaurants je Lauf und gleicht jedes mit `trigger: 'automatic'` ab; drosselt der Anbieter, endet der Lauf fuer die
// uebrigen. Gebuendelt wird ueber die Faelligkeit: 2 Minuten Ruhe, spaetestens 15 Minuten; der Rueckzug nach einem Fehler
// haelt wirklich zurueck, auch nach einem Lauf, der nichts bucht (Wurf, auch beim Melden, oder `busy`). Kein Agent und
// ein Agent ohne Abgleich-Stand zaehlen als Versuch; eine Einrichtung, die sich nicht bauen laesst, gibt sofort auf. Die
// taegliche Pruefung ruft den Anbieter nur bei geaendertem Fingerabdruck. An den Meldeweg geht nur Restaurant, Code und
// HTTP-Status: beim Schritt nach `failed`, bei verlorener Sperre und einmal taeglich fuer einen liegengebliebenen
// `failed`; gebucht wird das erst nach der Uebergabe, ein Aufgeben per Befehl gleich vom Befehl. Ein Versuch, der noch
// nicht aufgibt, ein unveroeffentlichter Entwurf und eine durch Widerruf verlorene Sperre stehen nur im Log. Jede
// Transaktion laeuft ueber den Zugang des Durchlaufs, mit der Zeit, zu der der Lauf des Restaurants beginnt. Andere
// Testdateien teilen die Datenbank: Der Rundblick ist der echte, sein Ergebnis wird aber auf die Restaurants dieses Tests
// beschraenkt. Erfundene Namen und Preise.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const seconds = (n: number): number => n * 1_000;
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

// Ein erfundener Inhaber als Akteur der Kartenbefehle.
const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f2' } as const;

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
  // Die Obergrenzen, mit denen der Takt nach faelligen Restaurants fragte.
  readonly limits: number[];
  readonly mine: Set<string>;
}

// Takt mit echtem Rundblick, beschraenkt auf die Restaurants dieses Tests (in der Reihenfolge des Rundblicks).
function rig(
  options: {
    readonly fake?: FakeAgentAdmin;
    readonly admin?: VoiceAgentAdmin;
    readonly autoPublish?: VoiceAutoPublish;
    readonly mine?: Set<string>;
  } = {},
): Rig {
  const fake = options.fake ?? createFakeAgentAdmin();
  const deps = syncDeps(options.admin ?? fake, () => clock, {
    autoPublish: options.autoPublish ?? 'off',
  });
  const limits: number[] = [];
  const mine = options.mine ?? new Set<string>();
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      sync: {
        deps,
        listDueTenants: async (now, role, templateVersion, limit) => {
          limits.push(limit);
          const all = await listTenantsWithDueVoiceSync(now, role, templateVersion, 100_000);
          return all.filter((t) => mine.has(t)).slice(0, limit);
        },
      },
    });
  });
  return { registry, fake, deps, limits, mine };
}

// So viele Gerichte, dass ihre Namen nicht in die Anweisungen der KI passen.
const LARGE_MENU: readonly Dish[] = Array.from({ length: 220 }, (_, i) => ({
  name: `Gericht mit langem Namen ${i + 1} (erfunden)`,
  priceCents: 900,
}));

// Ein Restaurant mit Agent und abgeglichenem Stand, angelegt zur Zeit `clock` ueber die Attrappe des Gestells.
async function restaurant(
  r: Rig,
  dishes: readonly Dish[] = DISHES,
): Promise<{ readonly t: string; readonly agentId: string }> {
  label += 1;
  const t = await seedRestaurant(migrator, `Trattoria Takt ${label} (erfunden)`, dishes);
  const created = await createVoiceAgent(
    syncDeps(r.fake, () => clock),
    t,
  );
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  r.mine.add(t);
  return { t, agentId: created.provider_agent_id };
}

async function passAt(
  r: Rig,
  when: Date,
  onNotice?: (notice: TimerNotice) => Promise<void>,
): Promise<TimerPassSummary> {
  clock = when;
  return runTimerPass(r.registry, {
    now: () => clock,
    ...(onNotice === undefined ? {} : { onNotice }),
  });
}

function syncTimer(r: Rig): RegisteredTimer {
  const [timer] = r.registry.timers();
  if (timer === undefined) throw new Error('Testaufbau: kein Takt');
  return timer;
}

// Ein Restaurant mit geänderter Karte, markiert zur Zeit `when`.
async function changed(
  r: Rig,
  when: Date,
): Promise<{ readonly t: string; readonly agentId: string }> {
  const x = await restaurant(r);
  await renameDish(migrator, x.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
  await markAt(migrator, x.t, when);
  return x;
}

// Ein Restaurantname, aus dem sich keine Spezifikation bauen lässt.
const BROKEN_NAME = 'Trattoria\nKaputt (erfunden)';

const ranIn = (summary: TimerPassSummary, t: string): boolean =>
  summary.failures.some((f) => f.reason === 'tenant_failed' && f.tenantId === t);

const writes = (calls: readonly FakeAgentAdminCall[]): FakeAgentAdminCall[] =>
  calls.filter((call) => call.method === 'writeDraft');

// Wie die Attrappe, aber fuer eine Vorlagen-Version weiter: Die Attrappe baut nur die heutige Vorlage, deshalb sieht sie
// jede Spezifikation mit der heutigen Version.
function nextTemplate(fake: FakeAgentAdmin): VoiceAgentAdmin {
  const asToday = (spec: AgentSpec): AgentSpec => ({
    ...spec,
    template_version: fake.templateVersion,
  });
  return {
    provider: fake.provider,
    templateVersion: fake.templateVersion + 1,
    menuNamesLeftOut: (spec) => fake.menuNamesLeftOut(spec),
    createAgent: (spec) => fake.createAgent(asToday(spec)),
    writeDraft: (ref, spec, options) => fake.writeDraft(ref, asToday(spec), options),
    publish: (ref, version) => fake.publish(ref, version),
    readBack: (ref, version, spec) => fake.readBack(ref, version, asToday(spec)),
    checkPublished: (ref, version) => fake.checkPublished(ref, version),
    checkLive: (ref, version, spec) => fake.checkLive(ref, version, asToday(spec)),
  };
}

// Wie die Attrappe, aber das Schreiben wirft für die genannten Agenten, nachdem der Abgleich seine Sperre genommen hat.
function throwingWrites(fake: FakeAgentAdmin, agents: ReadonlySet<string>): VoiceAgentAdmin {
  return {
    provider: fake.provider,
    templateVersion: fake.templateVersion,
    menuNamesLeftOut: (spec) => fake.menuNamesLeftOut(spec),
    createAgent: (spec) => fake.createAgent(spec),
    writeDraft: (ref, spec, options) =>
      agents.has(ref.agentId)
        ? Promise.reject(new Error('Absturz bei Erika Beispielfrau (erfunden)'))
        : fake.writeDraft(ref, spec, options),
    publish: (ref, version) => fake.publish(ref, version),
    readBack: (ref, version, spec) => fake.readBack(ref, version, spec),
    checkPublished: (ref, version) => fake.checkPublished(ref, version),
    checkLive: (ref, version, spec) => fake.checkLive(ref, version, spec),
  };
}

// Die Minuten nach T0, zu denen der Takt ein Restaurant aufgreift, mit einem Durchlauf je halbe Minute von `from` bis
// `to`. Aufgegriffen ist es, wenn sein Lauf geworfen, geloggt oder gemeldet hat.
async function turnsOf(r: Rig, t: string, from: number, to: number): Promise<number[]> {
  const ranAt: number[] = [];
  for (let half = from * 2; half <= to * 2; half += 1) {
    const summary = await passAt(r, at(seconds(30 * half)));
    const turned =
      ranIn(summary, t) ||
      (summary.logs ?? []).some((l) => l.tenantId === t) ||
      summary.notices.some((n) => n.tenantId === t);
    if (turned) ranAt.push(half / 2);
  }
  return ranAt;
}

// Hält den Abgleich-Stand eines Restaurants in einer Transaktion des Eigentümers gesperrt, solange `during` läuft.
async function asOwnerHolding(tenantId: string, during: () => Promise<void>): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query('select 1 from voice_agent_syncs for update');
    await during();
  });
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

describe('the sync timer', () => {
  it('takes at most 5 due restaurants per pass and syncs each automatically', async () => {
    const r = rig();
    const all: { readonly t: string; readonly agentId: string }[] = [];
    for (let i = 0; i < 7; i += 1) all.push(await restaurant(r));
    for (const [i, { t }] of all.entries()) {
      await renameDish(migrator, t, 'Pizza Probe (erfunden)', `Pizza Neu ${i} (erfunden)`);
      await markAt(migrator, t, T0);
    }

    const mark = r.fake.calls.length;
    const first = await passAt(r, at(minutes(2)));
    const afterFirst = writes(r.fake.calls.slice(mark));
    expect(afterFirst).toHaveLength(5);
    expect(new Set(afterFirst.map((call) => call.agentId)).size).toBe(5);
    expect(first.failures).toEqual([]);

    await passAt(r, at(minutes(2) + seconds(30)));
    const afterSecond = writes(r.fake.calls.slice(mark));
    expect(afterSecond).toHaveLength(7);
    expect(new Set(afterSecond.map((call) => call.agentId))).toEqual(
      new Set(all.map((x) => x.agentId)),
    );

    await passAt(r, at(minutes(3)));
    expect(writes(r.fake.calls.slice(mark))).toHaveLength(7);
    expect(r.limits).toEqual([5, 5, 5]);
    for (const { t } of all) {
      expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced' });
    }
  });

  it('bundles: ten renames within a minute give nothing one minute later and one write two minutes later', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    let name = 'Pizza Probe (erfunden)';
    let last = T0;
    for (let i = 1; i <= 10; i += 1) {
      const next = `Pizza Neu ${i} (erfunden)`;
      await renameDish(migrator, t, name, next);
      name = next;
      last = at(seconds(6 * (i - 1)));
      await markAt(migrator, t, last);
    }

    const mark = r.fake.calls.length;
    await passAt(r, new Date(last.getTime() + minutes(1)));
    expect(writes(r.fake.calls.slice(mark))).toEqual([]);

    await passAt(r, new Date(last.getTime() + minutes(2)));
    const written = writes(r.fake.calls.slice(mark));
    expect(written).toHaveLength(1);
    expect(written[0]?.spec?.menu_names).toContain('Pizza Neu 10 (erfunden)');
    expect(written[0]?.spec).toEqual(await specOf(t));

    await passAt(r, new Date(last.getTime() + minutes(2) + seconds(30)));
    expect(writes(r.fake.calls.slice(mark))).toHaveLength(1);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced' });
  });

  it('writes at the latest fifteen minutes after the first change, even while changes keep coming', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    const mark = r.fake.calls.length;
    const writesPerMinute: number[] = [];
    let name = 'Pizza Probe (erfunden)';
    for (let m = 0; m <= 15; m += 1) {
      const next = `Pizza Laufend ${m} (erfunden)`;
      await renameDish(migrator, t, name, next);
      name = next;
      await markAt(migrator, t, at(minutes(m)));
      const before = writes(r.fake.calls.slice(mark)).length;
      await passAt(r, at(minutes(m) + seconds(30)));
      writesPerMinute.push(writes(r.fake.calls.slice(mark)).length - before);
    }
    expect(writesPerMinute).toEqual([...Array<number>(15).fill(0), 1]);
  });

  it('holds back after a failure: the attempts come 1, 2, 4, 8 and 16 minutes apart', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    for (let i = 0; i < 5; i += 1) r.fake.failNext('writeDraft', 'server_error');

    const mark = r.fake.calls.length;
    const attemptsAt: number[] = [];
    for (let half = 4; half <= 68; half += 1) {
      const before = writes(r.fake.calls.slice(mark)).length;
      await passAt(r, at(seconds(30 * half)));
      if (writes(r.fake.calls.slice(mark)).length > before) attemptsAt.push(half / 2);
    }

    expect(attemptsAt).toEqual([2, 3, 5, 9, 17, 33]);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced', attempts: 0 });
  });

  it('ends the pass for all other restaurants when the provider throttles', async () => {
    const r = rig();
    const first = await restaurant(r);
    const second = await restaurant(r);
    const third = await restaurant(r);
    for (const [i, { t }] of [first, second, third].entries()) {
      await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
      await markAt(migrator, t, at(seconds(i)));
    }
    r.fake.failNext('writeDraft', 'rate_limited', { httpStatus: 429 });

    const mark = r.fake.calls.length;
    const throttled = await passAt(r, at(minutes(3)));
    expect(writes(r.fake.calls.slice(mark)).map((call) => call.agentId)).toEqual([first.agentId]);
    expect(throttled.runs).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenants: 1, stopped: true },
    ]);
    for (const { t } of [second, third]) {
      expect(await syncRow(migrator, t)).toMatchObject({ status: 'pending', attempts: 0 });
    }

    // Der naechste Lauf nimmt die beiden uebrigen; der erste wartet auf seinen Rueckzug.
    await passAt(r, at(minutes(3) + seconds(30)));
    expect(writes(r.fake.calls.slice(mark)).map((call) => call.agentId)).toEqual([
      first.agentId,
      second.agentId,
      third.agentId,
    ]);
  });

  it('the daily check calls the provider not at all while the fingerprint is the same', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    const mark = r.fake.calls.length;

    await passAt(r, at(hours(23)));
    expect(r.fake.calls.slice(mark)).toEqual([]);
    expect(await syncRow(migrator, t)).toMatchObject({ checked_at: T0 });

    await passAt(r, at(hours(24) + seconds(30)));
    expect(r.fake.calls.slice(mark)).toEqual([]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'synced',
      checked_at: at(hours(24) + seconds(30)),
    });
  });

  it('the daily check catches a renamed restaurant, for which no event exists', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameRestaurant(migrator, t, 'Osteria Umbenannt (erfunden)');
    const mark = r.fake.calls.length;

    await passAt(r, at(hours(23)));
    expect(r.fake.calls.slice(mark)).toEqual([]);

    await passAt(r, at(hours(24) + seconds(30)));
    const written = writes(r.fake.calls.slice(mark));
    expect(written).toHaveLength(1);
    expect(written[0]?.spec?.restaurant_name).toBe('Osteria Umbenannt (erfunden)');
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced' });
  });

  it('a new template version reaches all restaurants, at most 5 per pass', async () => {
    const today = rig();
    const all: { readonly t: string; readonly agentId: string }[] = [];
    for (let i = 0; i < 7; i += 1) all.push(await restaurant(today));
    const r = rig({ fake: today.fake, admin: nextTemplate(today.fake), mine: today.mine });

    const mark = today.fake.calls.length;
    const perPass: number[] = [];
    for (const offset of [minutes(1), minutes(1) + seconds(30), minutes(2)]) {
      const before = writes(today.fake.calls.slice(mark)).length;
      await passAt(r, at(offset));
      perPass.push(writes(today.fake.calls.slice(mark)).length - before);
    }

    expect(perPass).toEqual([5, 2, 0]);
    for (const { t } of all) {
      expect(await syncRow(migrator, t)).toMatchObject({
        status: 'synced',
        template_version: today.fake.templateVersion + 1,
      });
    }
  });

  it('with data_only, a pure menu change of a version published by command goes live from the timer', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const { t, agentId } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);

    const mark = r.fake.calls.length;
    await passAt(r, at(minutes(2)));

    expect(r.fake.calls.slice(mark).map((call) => call.method)).toEqual([
      'writeDraft',
      'readBack',
      'publish',
    ]);
    expect(r.fake.agent(agentId)?.publishedVersions).toEqual([0, 1]);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced', published_version: 1 });
  });

  it('with the switch off, the timer writes the draft but publishes nothing', async () => {
    const r = rig({ autoPublish: 'off' });
    const { t, agentId } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);

    const mark = r.fake.calls.length;
    await passAt(r, at(minutes(2)));

    expect(r.fake.calls.slice(mark).map((call) => call.method)).toEqual(['writeDraft', 'readBack']);
    expect(r.fake.agent(agentId)?.publishedVersions).toEqual([0]);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced', published_version: 0 });
  });
});

describe('the sync timer and the report path', () => {
  it('reports the step into failed once, with restaurant, code and HTTP status only', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    for (let i = 0; i < 6; i += 1) {
      r.fake.failNext('writeDraft', 'server_error', { httpStatus: 503 });
    }

    const noticesAt: { readonly minute: number; readonly notices: unknown }[] = [];
    for (const minute of [2, 3, 5, 9, 17, 33, 34]) {
      const summary = await passAt(r, at(minutes(minute)));
      if (summary.notices.length > 0) noticesAt.push({ minute, notices: summary.notices });
    }

    expect(noticesAt).toEqual([
      {
        minute: 33,
        notices: [
          {
            moduleKey: 'voice',
            timer: 'voice_sync',
            tenantId: t,
            code: 'server_error',
            httpStatus: 503,
          },
        ],
      },
    ]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      reported_at: at(minutes(33)),
    });
  });

  it('a code that waiting does not fix is reported at the first failure', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([
      {
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: t,
        code: 'unauthorized',
        httpStatus: 401,
      },
    ]);
  });

  it('reminds once a day of a sync left in failed, without calling the provider', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });
    await passAt(r, at(minutes(2)));
    const mark = r.fake.calls.length;

    expect((await passAt(r, at(hours(23)))).notices).toEqual([]);
    const reminder = await passAt(r, at(minutes(2) + hours(24) + seconds(30)));
    expect(reminder.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'unauthorized' },
    ]);
    expect((await passAt(r, at(minutes(3) + hours(24) + seconds(30)))).notices).toEqual([]);
    expect(r.fake.calls.slice(mark)).toEqual([]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      reported_at: at(minutes(2) + hours(24) + seconds(30)),
    });
  });

  it('reports a lost lease', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    // Waehrend des Schreibens steht der Prozess laenger still als die Sperre haelt, und der Befehl uebernimmt.
    r.fake.duringNext('writeDraft', async () => {
      clock = at(minutes(8));
      await syncVoiceAgent(r.deps, t, { trigger: 'command' });
    });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'lease_lost' },
    ]);
  });

  it('a restaurant whose sync throws is reported on its own and the others still sync', async () => {
    const r = rig();
    const first = await restaurant(r);
    const second = await restaurant(r);
    for (const [i, { t }] of [first, second].entries()) {
      await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
      await markAt(migrator, t, at(seconds(i)));
    }
    r.fake.duringNext('writeDraft', () =>
      Promise.reject(new Error('Absturz bei Erika Beispielfrau (erfunden)')),
    );

    const summary = await passAt(r, at(minutes(3)));

    expect(summary.failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: first.t,
        errorClass: 'other',
      },
    ]);
    expect(JSON.stringify(summary)).not.toContain('Erika');
    expect(await syncRow(migrator, second.t)).toMatchObject({ status: 'synced' });
  });
});

describe('the sync timer and its scope', () => {
  it('runs every transaction of a restaurant through the scope the timer hands in', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    let opened = 0;
    const scope: TenantScope = {
      tenantId: t,
      transaction: (fn) => {
        opened += 1;
        return withTenant(t, fn);
      },
    };

    clock = at(minutes(2));
    await syncTimer(r).runTenant(scope, at(minutes(2)));

    expect(opened).toBeGreaterThanOrEqual(2);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced' });
  });

  it('books the time of the pass, not a clock of its own', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    clock = at(hours(5));

    await syncTimer(r).runTenant(
      { tenantId: t, transaction: (fn) => withTenant(t, fn) },
      at(minutes(2)),
    );

    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'synced',
      checked_at: at(minutes(2)),
      synced_at: at(minutes(2)),
    });
  });
});

describe('the sync timer and runs that book nothing', () => {
  it('five restaurants that keep throwing do not keep a sixth from its turn', async () => {
    const fake = createFakeAgentAdmin();
    const throwing = new Set<string>();
    const r = rig({ fake, admin: throwingWrites(fake, throwing) });
    const broken: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const { t, agentId } = await changed(r, at(seconds(i)));
      throwing.add(agentId);
      broken.push(t);
    }
    const sixth = await changed(r, at(seconds(10)));

    const mark = r.fake.calls.length;
    const first = await passAt(r, at(minutes(2) + seconds(10)));
    expect(first.failures.map((f) => ('tenantId' in f ? f.tenantId : undefined))).toEqual(broken);
    await passAt(r, at(minutes(2) + seconds(40)));

    expect(writes(r.fake.calls.slice(mark)).map((call) => call.agentId)).toEqual([sixth.agentId]);
  });

  it('a restaurant whose write keeps throwing comes back after 1, 2, 4, 8 and 16 minutes, then every 16, without counting attempts', async () => {
    const fake = createFakeAgentAdmin();
    const throwing = new Set<string>();
    const r = rig({ fake, admin: throwingWrites(fake, throwing) });
    const { t, agentId } = await changed(r, T0);
    throwing.add(agentId);

    const ranAt: number[] = [];
    for (let half = 4; half <= 100; half += 1) {
      if (ranIn(await passAt(r, at(seconds(30 * half))), t)) ranAt.push(half / 2);
    }

    expect(ranAt).toEqual([2, 3, 5, 9, 17, 33, 49]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'pending',
      attempts: 0,
      lease_token: null,
    });
  });

  it('after a run that books something, a throw holds back one minute again', async () => {
    const fake = createFakeAgentAdmin();
    const throwing = new Set<string>();
    const r = rig({ fake, admin: throwingWrites(fake, throwing) });
    const { t, agentId } = await changed(r, T0);
    throwing.add(agentId);
    expect(await turnsOf(r, t, 2, 9)).toEqual([2, 3, 5, 9]);
    throwing.delete(agentId);
    r.fake.failNext('writeDraft', 'server_error');
    expect(await turnsOf(r, t, 9.5, 17)).toEqual([17]);
    throwing.add(agentId);

    expect(await turnsOf(r, t, 17.5, 20.5)).toEqual([18, 19]);
  });

  it('six restaurants whose report path keeps failing do not keep a seventh from its turn', async () => {
    const r = rig();
    const failed: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const { t } = await restaurant(r);
      await asOwner(
        migrator,
        t,
        `update voice_agent_syncs set status = 'failed', last_error_code = 'unauthorized', updated_at = $1`,
        [at(-hours(48) + seconds(i))],
      );
      failed.push(t);
    }
    const seventh = await changed(r, T0);
    const refuse = () => Promise.reject(new Error('Meldeweg weg'));

    const mark = r.fake.calls.length;
    const first = await passAt(r, at(minutes(2)), refuse);
    const second = await passAt(r, at(minutes(2) + seconds(30)), refuse);

    const failedIn = (summary: TimerPassSummary) =>
      summary.failures.map((f) => ('tenantId' in f ? f.tenantId : undefined));
    expect(failedIn(first)).toHaveLength(5);
    expect(failedIn(second)).toHaveLength(1);
    expect(new Set([...failedIn(first), ...failedIn(second)])).toEqual(new Set(failed));
    expect(writes(r.fake.calls.slice(mark)).map((call) => call.agentId)).toEqual([seventh.agentId]);
    for (const t of failed) {
      expect(await syncRow(migrator, t)).toMatchObject({ status: 'failed', reported_at: null });
    }
  });

  it('holds back only the restaurant whose run failed, never another one', async () => {
    const r = rig();
    const a = await changed(r, T0);
    const b = await changed(r, T0);
    const before = await syncRow(migrator, b.t);
    const onRunFailed = syncTimer(r).onRunFailed;
    if (onRunFailed === undefined) throw new Error('Testaufbau: kein Rückzug nach einem Wurf');

    await onRunFailed({ tenantId: a.t, transaction: (fn) => withTenant(a.t, fn) }, at(minutes(2)));

    expect(await syncRow(migrator, a.t)).toMatchObject({
      next_attempt_at: at(minutes(3)),
      hold_count: 1,
    });
    expect(await syncRow(migrator, b.t)).toEqual(before);
  });

  it('a state held by the lease of another run stays untouched, even after a run that books nothing', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    await asOwner(
      migrator,
      t,
      `update voice_agent_syncs set lease_token = 'lease_anderer_lauf', lease_until = $1`,
      [at(minutes(6))],
    );
    const before = await syncRow(migrator, t);
    const scope: TenantScope = { tenantId: t, transaction: (fn) => withTenant(t, fn) };

    clock = at(minutes(2));
    const result = await syncTimer(r).runTenant(scope, at(minutes(2)));
    await syncTimer(r).onRunFailed?.(scope, at(minutes(2)));

    expect(result.logs).toEqual([{ level: 'warn', code: 'busy' }]);
    expect(await syncRow(migrator, t)).toEqual(before);
  });

  it('a restaurant without an active agent counts as an attempt, comes back like one and gives up after six, which is reported', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    await asOwner(migrator, t, 'update voice_agents set revoked_at = now()', []);

    const first = await passAt(r, at(minutes(2)));
    expect(first.logs).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, level: 'warn', code: 'no_agent' },
    ]);
    expect(first.notices).toEqual([]);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'pending', attempts: 1 });

    const noticesAt: { readonly minute: number; readonly notices: unknown }[] = [];
    for (const minute of [3, 5, 9, 17, 33, 34]) {
      const summary = await passAt(r, at(minutes(minute)));
      if (summary.notices.length > 0) noticesAt.push({ minute, notices: summary.notices });
    }

    expect(noticesAt).toEqual([
      {
        minute: 33,
        notices: [{ moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'no_agent' }],
      },
    ]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      attempts: 6,
      last_error_code: 'no_agent',
      reported_at: at(minutes(33)),
    });
  });

  it('an active agent without a sync state counts as an attempt too, and the sixth gives up with its own code', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    await asOwner(migrator, t, 'update voice_agents set revoked_at = now()', []);
    await asOwner(
      migrator,
      t,
      `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', $2)`,
      [t, `agent_haendisch_${randomUUID().replaceAll('-', '')}`],
    );
    await asOwner(
      migrator,
      t,
      `update voice_agent_syncs set attempts = 5, lease_token = 'lease_abgelaufen', lease_until = $1`,
      [at(minutes(1))],
    );

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'not_managed' },
    ]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      attempts: 6,
      last_error_code: 'not_managed',
      lease_token: null,
      lease_until: null,
    });
  });

  it('a sync given up for lack of an agent is reminded once a day like any failed one, and rests in between', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    await asOwner(migrator, t, 'update voice_agents set revoked_at = now()', []);
    for (const minute of [2, 3, 5, 9, 17, 33]) await passAt(r, at(minutes(minute)));
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      reported_at: at(minutes(33)),
    });

    const reminder = await passAt(r, at(minutes(33) + hours(24)));
    const reminded = await syncRow(migrator, t);
    const quiet = await passAt(r, at(minutes(33) + hours(24) + seconds(30)));

    expect(reminder.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'no_agent' },
    ]);
    expect(reminder.logs).toBeUndefined();
    expect(reminded).toMatchObject({ status: 'failed', reported_at: at(minutes(33) + hours(24)) });
    expect(quiet).toEqual({
      runs: [{ moduleKey: 'voice', timer: 'voice_sync', tenants: 0, stopped: false }],
      notices: [],
      failures: [],
    });
    expect(await syncRow(migrator, t)).toEqual(reminded);
  });

  it('a sync given up for lack of an agent whose report could not be booked is held back, then reminded once', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    await asOwner(migrator, t, 'update voice_agents set revoked_at = now()', []);
    await asOwner(migrator, t, 'update voice_agent_syncs set attempts = 5', []);
    // Der dritte Zugang des Laufs bucht die Meldung und scheitert.
    let opened = 0;
    const flaky: TenantScope = {
      tenantId: t,
      transaction: (fn) => {
        opened += 1;
        return opened === 3
          ? Promise.reject(new Error('Buchen kaputt'))
          : tenantScope(t).transaction(fn);
      },
    };
    clock = at(minutes(2));
    const result = await syncTimer(r).runTenant(flaky, at(minutes(2)));
    expect(result.notices).toEqual([{ code: 'no_agent' }]);
    await expect(result.afterNotices?.()).rejects.toThrow('Buchen kaputt');
    await syncTimer(r).onRunFailed?.(tenantScope(t), at(minutes(2)));
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      reported_at: null,
      next_attempt_at: at(minutes(3)),
      hold_count: 1,
    });

    const early = await passAt(r, at(minutes(2) + seconds(30)));
    const reminder = await passAt(r, at(minutes(3)));
    const reminded = await syncRow(migrator, t);
    const quiet = await passAt(r, at(minutes(3) + seconds(30)));

    expect(early.runs).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenants: 0, stopped: false },
    ]);
    expect(reminder.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'no_agent' },
    ]);
    expect(reminder.logs).toBeUndefined();
    expect(reminded).toMatchObject({ reported_at: at(minutes(3)), hold_count: 0 });
    expect(quiet.runs).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenants: 0, stopped: false },
    ]);
    expect(await syncRow(migrator, t)).toEqual(reminded);
  });

  it('a restaurant whose state another transaction holds is logged as a warning, busy', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    let summary: TimerPassSummary | undefined;
    await asOwnerHolding(t, async () => {
      summary = await passAt(r, at(minutes(2)));
    });
    expect(summary?.logs).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, level: 'warn', code: 'busy' },
    ]);
    expect(summary?.notices).toEqual([]);
  });
});

describe('the sync timer and its log lines', () => {
  it('a failed attempt that does not give up is logged as a warning with code and HTTP status, not reported', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.failNext('writeDraft', 'server_error', { httpStatus: 503 });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      {
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: t,
        level: 'warn',
        code: 'server_error',
        httpStatus: 503,
      },
    ]);
  });

  it('a failed automatic publish of an open draft is logged as a warning, not reported', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const { t } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    r.fake.failNext('publish', 'server_error', { httpStatus: 502 });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      {
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: t,
        level: 'warn',
        code: 'server_error',
        httpStatus: 502,
      },
    ]);
  });

  it('a draft that stays unpublished after the run is logged as a warning, publish_pending', async () => {
    const r = rig({ autoPublish: 'off' });
    const { t } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.logs).toEqual([
      {
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: t,
        level: 'warn',
        code: 'publish_pending',
      },
    ]);
    expect(summary.notices).toEqual([]);
  });

  it('a menu too large for the instructions is logged as a warning when the timer writes it', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const { t } = await restaurant(r, LARGE_MENU);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, LARGE_MENU[0]?.name ?? '', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.logs).toEqual([
      {
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: t,
        level: 'warn',
        code: 'menu_names_left_out',
      },
    ]);
    expect(summary.notices).toEqual([]);
  });

  it('a draft published by the timer leaves no log line', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const { t } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.logs).toBeUndefined();
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced', published_version: 1 });
  });

  it('a lease lost because the agent was revoked meanwhile is only logged, not reported', async () => {
    const r = rig();
    const { t, agentId } = await changed(r, T0);
    r.fake.duringNext('writeDraft', async () => {
      const revoked = await withTenant(t, (tx) =>
        revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: agentId }, clock),
      );
      if (!revoked.ok) throw new Error('Testaufbau: Widerruf scheiterte');
    });

    const summary = await passAt(r, at(minutes(2)));

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, level: 'info', code: 'retired' },
    ]);
  });
});

describe('the sync timer, failures and reports', () => {
  it('menu changes keep coming and the automatic publish keeps failing: the attempts count on until failed, which is reported', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const { t } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    for (let i = 0; i < 20; i += 1) r.fake.failNext('publish', 'server_error', { httpStatus: 503 });
    let name = 'Pizza Probe (erfunden)';
    let round = 0;
    const rename = async (when: Date): Promise<void> => {
      round += 1;
      const next = `Pizza Runde ${round} (erfunden)`;
      await renameDish(migrator, t, name, next);
      name = next;
      await markAt(migrator, t, when);
    };
    await rename(T0);

    const notices: TimerNotice[] = [];
    for (let half = 4; half <= 240; half += 1) {
      const before = writes(r.fake.calls).length;
      const summary = await passAt(r, at(seconds(30 * half)));
      notices.push(...summary.notices);
      const row = await syncRow(migrator, t);
      if (row.status === 'failed') break;
      if (writes(r.fake.calls).length > before) await rename(clock);
    }

    expect(await syncRow(migrator, t)).toMatchObject({ status: 'failed', attempts: 6 });
    expect(notices).toEqual([
      {
        moduleKey: 'voice',
        timer: 'voice_sync',
        tenantId: t,
        code: 'server_error',
        httpStatus: 503,
      },
    ]);
  });

  it('a change during the write starts the longest wait anew from that write', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    let name = 'Pizza Probe (erfunden)';
    const rename = async (label: string, when: Date): Promise<void> => {
      const next = `Pizza ${label} (erfunden)`;
      await renameDish(migrator, t, name, next);
      name = next;
      await markAt(migrator, t, when);
    };
    const mark = r.fake.calls.length;
    const writesAt: number[] = [];
    for (let m = 0; m <= 31; m += 1) {
      await rename(`Laufend ${m}`, at(minutes(m)));
      if (m === 15) {
        r.fake.duringNext('writeDraft', () => rename('Während des Schreibens', clock));
      }
      const before = writes(r.fake.calls.slice(mark)).length;
      await passAt(r, at(minutes(m) + seconds(30)));
      if (writes(r.fake.calls.slice(mark)).length > before) writesAt.push(m);
    }

    expect(writesAt).toEqual([15, 30]);
  });

  it('an open publish that fails leaves no start of an open change behind', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const { t } = await restaurant(r);
    const published = await publishVoiceAgent(r.deps, t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await markAt(migrator, t, T0);
    r.fake.failNext('publish', 'server_error');
    r.fake.failNext('publish', 'server_error');
    await passAt(r, at(minutes(2)));
    // Ein Ereignis ohne Änderung der Namen: Der Entwurf bleibt gleich, das Veröffentlichen steht weiter aus.
    await markAt(migrator, t, at(minutes(2) + seconds(10)));

    await passAt(r, at(minutes(4) + seconds(30)));

    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'synced',
      attempts: 2,
      pending_since: null,
    });
  });

  it('brought back by command and failed again, a failed sync is reminded 24 hours after its new failure, not after the old report', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });
    expect((await passAt(r, at(minutes(2)))).notices).toHaveLength(1);
    clock = at(minutes(40));
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });
    const again = await syncVoiceAgent(r.deps, t, { trigger: 'command' });
    expect(again).toMatchObject({ ok: false, status: 'failed' });

    expect((await passAt(r, at(hours(24) + minutes(2) + seconds(30)))).notices).toEqual([]);
    expect((await passAt(r, at(hours(24) + minutes(40) + seconds(30)))).notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'unauthorized' },
    ]);
  });

  it('a reminder of a failed sync without a stored code reports a fixed code', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await asOwner(
      migrator,
      t,
      `update voice_agent_syncs set status = 'failed', last_error_code = null, updated_at = $1`,
      [T0],
    );

    const summary = await passAt(r, at(hours(24) + seconds(30)));

    expect(summary.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'failed_without_code' },
    ]);
  });

  it('books a reminder only for the restaurant reminded, never for another one left in failed', async () => {
    const r = rig();
    const a = await restaurant(r);
    const b = await restaurant(r);
    await asOwner(
      migrator,
      a.t,
      `update voice_agent_syncs set status = 'failed', last_error_code = 'unauthorized', updated_at = $1`,
      [T0],
    );
    await asOwner(
      migrator,
      b.t,
      `update voice_agent_syncs set status = 'failed', last_error_code = 'unauthorized',
              updated_at = $1, reported_at = $1`,
      [at(hours(1))],
    );

    const summary = await passAt(r, at(hours(24) + seconds(30)));

    expect(summary.notices.map((n) => n.tenantId)).toEqual([a.t]);
    expect(await syncRow(migrator, a.t)).toMatchObject({
      reported_at: at(hours(24) + seconds(30)),
    });
    expect(await syncRow(migrator, b.t)).toMatchObject({ reported_at: at(hours(1)) });
  });

  it('books that a restaurant was reported only once its notice is handed to the report path', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });
    const seen: unknown[] = [];

    await passAt(r, at(minutes(2)), async () => {
      seen.push((await syncRow(migrator, t)).reported_at);
    });

    expect(seen).toEqual([null]);
    expect(await syncRow(migrator, t)).toMatchObject({ reported_at: at(minutes(2)) });
  });

  it('a notice that does not reach the report path is not booked as reported', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    const summary = await passAt(r, at(minutes(2)), () =>
      Promise.reject(new Error('Meldeweg weg')),
    );

    expect(summary.failures).toEqual([
      expect.objectContaining({ reason: 'tenant_failed', tenantId: t }),
    ]);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'failed', reported_at: null });
  });
});

describe('the sync timer and its clock', () => {
  it('a restaurant whose turn starts more than two minutes into the pass still gets its own time to write and publish', async () => {
    const r = rig({ autoPublish: 'data_only' });
    const first = await restaurant(r);
    const second = await restaurant(r);
    for (const [i, { t }] of [first, second].entries()) {
      const published = await publishVoiceAgent(r.deps, t);
      if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
      await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
      await markAt(migrator, t, at(seconds(i)));
    }
    // Das erste Restaurant braucht beim Anbieter drei Minuten.
    r.fake.duringNext('writeDraft', () => {
      clock = at(minutes(5) + seconds(1));
      return Promise.resolve();
    });

    await passAt(r, at(minutes(2) + seconds(1)));

    expect(r.fake.agent(second.agentId)?.publishedVersions).toEqual([0, 1]);
    expect(await syncRow(migrator, second.t)).toMatchObject({
      status: 'synced',
      published_version: 1,
      checked_at: at(minutes(5) + seconds(1)),
    });
  });
});

describe('the sync timer and the time of a failure', () => {
  it('a write that fails only 110 seconds after the start backs off one minute from the failure', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.duringNext('writeDraft', () => {
      clock = at(minutes(2) + seconds(110));
      return Promise.resolve();
    });
    r.fake.failNext('writeDraft', 'server_error');

    await passAt(r, at(minutes(2)));

    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'pending',
      attempts: 1,
      next_attempt_at: at(minutes(3) + seconds(110)),
    });
  });

  it('a write that throws only 110 seconds after the start is held back one minute from the throw', async () => {
    const fake = createFakeAgentAdmin();
    const admin: VoiceAgentAdmin = {
      ...throwingWrites(fake, new Set()),
      writeDraft: () => {
        clock = at(minutes(2) + seconds(110));
        return Promise.reject(new Error('Absturz bei Erika Beispielfrau (erfunden)'));
      },
    };
    const r = rig({ fake, admin });
    const { t } = await changed(r, T0);

    await passAt(r, at(minutes(2)));

    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'pending',
      next_attempt_at: at(minutes(3) + seconds(110)),
      updated_at: at(minutes(2) + seconds(110)),
      hold_count: 1,
    });
  });
});

describe('the sync timer and a setup that cannot be built', () => {
  it('gives up at once and reports spec_invalid, without calling the provider', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await renameRestaurant(migrator, t, BROKEN_NAME);
    await markAt(migrator, t, T0);
    // Eine abgelaufene Sperre eines früheren Laufs.
    await asOwner(
      migrator,
      t,
      `update voice_agent_syncs set lease_token = 'lease_abgelaufen', lease_until = $1`,
      [at(minutes(1))],
    );

    const mark = r.fake.calls.length;
    const first = await passAt(r, at(minutes(2)));
    const second = await passAt(r, at(minutes(2) + seconds(30)));

    expect(first.notices).toEqual([
      { moduleKey: 'voice', timer: 'voice_sync', tenantId: t, code: 'spec_invalid' },
    ]);
    expect(first.failures).toEqual([]);
    expect(second.notices).toEqual([]);
    expect(r.fake.calls.slice(mark)).toEqual([]);
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      last_error_code: 'spec_invalid',
      reported_at: at(minutes(2)),
      lease_token: null,
      lease_until: null,
    });
  });
});

describe('the sync timer and the command', () => {
  it('a sync the command gives up is booked as reported by the command, so the timer does not report it again at once', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    clock = at(minutes(1));
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    const result = await syncVoiceAgent(r.deps, t, { trigger: 'command' });

    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(await syncRow(migrator, t)).toMatchObject({ reported_at: at(minutes(1)) });
    expect((await passAt(r, at(minutes(2)))).notices).toEqual([]);
  });

  it('a failure the command books while the notice is handed on is not booked as reported by the timer', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    await passAt(r, at(minutes(2)), async () => {
      clock = at(minutes(2) + seconds(10));
      r.fake.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });
      await syncVoiceAgent(r.deps, t, { trigger: 'command' });
    });

    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      updated_at: at(minutes(2) + seconds(10)),
      reported_at: at(minutes(2) + seconds(10)),
    });
  });
});

describe('the sync timer and a change during the write', () => {
  it('a change marked during the write keeps its own time as the last change', async () => {
    const r = rig();
    const { t } = await changed(r, T0);
    r.fake.duringNext('writeDraft', async () => {
      await renameDish(migrator, t, 'Pizza Neu (erfunden)', 'Pizza Neuer (erfunden)');
      await markAt(migrator, t, at(minutes(3)));
    });

    await passAt(r, at(minutes(2)));

    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'pending',
      changed_at: at(minutes(3)),
    });
  });
});

describe('the sync timer and menu events', () => {
  it('a size that gets its first price is written two minutes later; a changed price marks nothing', async () => {
    const r = rig();
    label += 1;
    const t = (await seedTenant(migrator, { name: `Trattoria Größe ${label} (erfunden)` })).id;
    const category = await seedCategory(migrator, t, await seedMenu(migrator, t), {
      name: 'Pizza (erfunden)',
    });
    const pizza = await seedItem(migrator, t, category, { name: 'Pizza Probe (erfunden)' });
    await seedVariant(migrator, t, pizza, { name: 'klein', priceCents: 750 });
    const calzone = await seedItem(migrator, t, category, {
      name: 'Calzone Probe (erfunden)',
      sortOrder: 1,
    });
    const family = await seedCategorySize(migrator, t, category, { name: 'Familie (erfunden)' });
    clock = new Date(Date.now() - minutes(10));
    const created = await createVoiceAgent(
      syncDeps(r.fake, () => clock),
      t,
    );
    if (!created.ok) throw new Error('Testaufbau: Anlegen scheiterte');
    r.mine.add(t);
    expect((await specOf(t)).menu_names).not.toContain('Familie (erfunden)');
    const setPrice = async (cents: number): Promise<void> => {
      const result = await withTenant(t, (tx) =>
        setMenuItemSizePrice(
          tx,
          { ...OWNER, item_id: calzone, size_id: family, price_cents: cents },
          { newId: () => randomUUID() },
        ),
      );
      if (!result.ok) throw new Error(`Testaufbau: Preis scheiterte (${result.error})`);
      const dispatched = await runDispatchPass(r.registry, {
        now: () => new Date(),
        listTenants: () => Promise.resolve([t]),
      });
      expect(dispatched).toMatchObject({ errored: 0 });
    };

    await setPrice(1190);
    const occurred = await lastEventAt(migrator, t, 'menu_item.price_changed');
    const mark = r.fake.calls.length;
    await passAt(r, new Date(occurred.getTime() + minutes(1)));
    expect(writes(r.fake.calls.slice(mark))).toEqual([]);
    await passAt(r, new Date(occurred.getTime() + minutes(2)));
    const written = writes(r.fake.calls.slice(mark));
    expect(written).toHaveLength(1);
    expect(written[0]?.spec?.menu_names).toContain('Familie (erfunden)');

    await setPrice(1290);
    expect(await syncRow(migrator, t)).toMatchObject({ status: 'synced' });
  });
});
