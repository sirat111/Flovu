import { createEventRegistry, runTimerPass, type TimerPassSummary } from '@fluvo/core';
import { listTenantsWithDueVoiceDrift, resolveVoiceAgent, sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  voiceAgentRowsOf,
  voicePublicationsOf,
  type DbClient,
} from '@fluvo/db/testing';
import {
  agentSpecFingerprint,
  buildFallbackSetup,
  checkFallbackSetup,
  createVoiceAgent,
  fallbackAgentSpecFingerprint,
  publishVoiceAgent,
  readFallbackAgentSpec,
  registerVoiceAgent,
  registerVoiceModule,
  restoreVoiceAgent,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  syncVoiceAgent,
  VOICE_MODULE_KEY,
  type ReadTransferNumber,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  createFakeFallbackAgentAdmin,
  type FakeAgentAdmin,
  type FakeAgentAdminCall,
  type FakeFallbackAgentAdmin,
  type FakeFallbackAgentAdminCall,
} from '@fluvo/module-voice/testing';
import { CreateVoiceAgentResultSchema, type FallbackAgentSpec } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  markChanged,
  renameDish,
  renameRestaurant,
  seedRestaurant,
  SERVER_BASE_URL,
  setDishAvailable,
  specOf,
  syncDeps,
  type Dish,
} from './helpers/sync-db.js';

// Der Notfall-Agent im Abgleich (ADR 0068), gegen echtes PostgreSQL als `fluvo_app`, beide Anbieter-Ports als Attrappe:
// Anlegen legt je Restaurant Bestell- und Notfall-Agent an und trägt beide mit ihrer Rolle ein; der Abgleich gleicht
// beide ab und scheitert, wenn einer scheitert; die zweite Nummer kommt über einen Port herein und ändert nur den
// Fingerabdruck des Notfall-Agenten; der Drift-Abgleich meldet je Agent getrennt; der Notfall-Agent eines Restaurants
// trägt nie Nummer oder Namen eines anderen. Ohne Notfall-Teil in den Abhängigkeiten bleibt alles wie bisher (eigene
// Tests). Erfundene Namen, Preise und Rufnummern aus dem Bereich +49 30 23125 xxx.

const T0 = new Date('2026-12-17T09:00:00.000Z');

const DISHES: readonly Dish[] = [
  { name: 'Pizza Probe (erfunden)', priceCents: 750 },
  { name: 'Penne Probe (erfunden)', priceCents: 990 },
];

const NUMBER_A = '+493023125011';
const NUMBER_A_NEW = '+493023125012';
const NUMBER_B = '+493023125021';

let migrator: DbClient;
let clock: Date;
let label = 0;

// Die zweite Nummer je Restaurant, wie sie der Port `readTenantTransferPhone` des Kerns liefern wird. Gelesen wird im Kontext des Restaurants,
// das die Transaktion gerade bedient; so zeigt der Test auch, dass der Port nur unter `withTenant` gerufen wird.
const numbers = new Map<string, string | null>();
const readTransferNumber: ReadTransferNumber = async (tx) => {
  const res = await tx.execute<{ tenant: string | null }>(
    sql`select current_setting('app.tenant_id', true) as tenant`,
  );
  const tenant = res.rows[0]?.tenant;
  if (tenant === undefined || tenant === null || tenant === '') {
    throw new Error('Testaufbau: zweite Nummer ausserhalb eines Restaurants gelesen');
  }
  return numbers.get(tenant) ?? null;
};

interface Rig {
  readonly order: FakeAgentAdmin;
  readonly fallback: FakeFallbackAgentAdmin;
  readonly deps: VoiceAgentSyncDeps;
}

function rig(
  order: FakeAgentAdmin = createFakeAgentAdmin(),
  fallback: FakeFallbackAgentAdmin = createFakeFallbackAgentAdmin(),
): Rig {
  return {
    order,
    fallback,
    deps: syncDeps(order, () => clock, { fallback: { admin: fallback, readTransferNumber } }),
  };
}

async function restaurant(name?: string, number: string | null = NUMBER_A): Promise<string> {
  label += 1;
  const t = await seedRestaurant(migrator, name ?? `Trattoria Notfall ${label} (erfunden)`, DISHES);
  numbers.set(t, number);
  return t;
}

interface Created {
  readonly t: string;
  readonly r: Rig;
  readonly orderAgentId: string;
  readonly fallbackAgentId: string;
}

async function created(r: Rig = rig(), name?: string, number?: string): Promise<Created> {
  const t = await restaurant(name, number);
  const result = await createVoiceAgent(r.deps, t);
  expect(result).toMatchObject({ ok: true, fallback: { provider_agent_id: expect.any(String) } });
  if (!result.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${result.error})`);
  return { t, r, orderAgentId: result.provider_agent_id, fallbackAgentId: fallbackIdOf(result) };
}

// Die Kennung des Notfall-Agenten beim Anbieter aus dem Ergebnis des Anlegens.
function fallbackIdOf(result: unknown): string {
  const fallback: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'fallback') : undefined;
  const id: unknown =
    typeof fallback === 'object' && fallback !== null
      ? Reflect.get(fallback, 'provider_agent_id')
      : undefined;
  if (typeof id !== 'string') throw new Error('Testaufbau: kein Notfall-Agent angelegt');
  return id;
}

function fallbackSpecOf(t: string): Promise<FallbackAgentSpec> {
  return withTenant(t, (tx) =>
    readFallbackAgentSpec(tx, {
      templateVersion: RETELL_FALLBACK_TEMPLATE_VERSION,
      serverBaseUrl: SERVER_BASE_URL,
      readTransferNumber,
    }),
  );
}

const orderFingerprintOf = async (t: string) => agentSpecFingerprint(await specOf(t));
const fallbackFingerprintOf = async (t: string) =>
  fallbackAgentSpecFingerprint(await fallbackSpecOf(t));

type AnyCall = FakeAgentAdminCall | FakeFallbackAgentAdminCall;
const methods = (calls: readonly AnyCall[]): string[] => calls.map((c) => c.method);

// Agenten und Abgleich-Stände eines Restaurants nach Rolle.
async function rowsOf(t: string) {
  const rows = await voiceAgentRowsOf(migrator, t);
  const roleOf = new Map(rows.agents.map((agent) => [agent['id'], agent['role']]));
  const syncOf = (role: string) =>
    rows.syncs.find((sync) => roleOf.get(sync['voice_agent_id']) === role);
  return {
    roles: rows.agents.map((agent) => String(agent['role'])).sort(),
    agents: rows.agents,
    syncs: rows.syncs,
    order: syncOf('order'),
    fallback: syncOf('fallback'),
  };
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

describe('createVoiceAgent with a fallback agent', () => {
  it('creates the order and the fallback agent and registers both with their role and a synced state', async () => {
    const r = rig();
    const t = await restaurant('Trattoria Beide Anlegen (erfunden)');
    const result = await createVoiceAgent(r.deps, t);

    expect(result).toMatchObject({
      ok: true,
      status: 'synced',
      fallback: {
        voice_agent_id: expect.any(String),
        provider_agent_id: expect.any(String),
        status: 'synced',
      },
    });
    expect(methods(r.order.calls)).toEqual(['createAgent', 'readBack']);
    expect(methods(r.fallback.calls)).toEqual(['createAgent', 'readBack']);

    const spec = await fallbackSpecOf(t);
    expect(spec).toEqual({
      role: 'fallback',
      restaurant_name: 'Trattoria Beide Anlegen (erfunden)',
      privacy_notice: false,
      transfer_number: NUMBER_A,
      template_version: RETELL_FALLBACK_TEMPLATE_VERSION,
      server_base_url: SERVER_BASE_URL,
    });
    expect(r.fallback.calls[0]?.spec).toEqual(spec);

    const fallbackAgentId = fallbackIdOf(result);
    expect(await resolveVoiceAgent('retell', fallbackAgentId)).toMatchObject({ tenant_id: t });

    const rows = await rowsOf(t);
    expect(rows.roles).toEqual(['fallback', 'order']);
    expect(rows.syncs).toHaveLength(2);
    const fingerprint = fallbackAgentSpecFingerprint(spec);
    expect(rows.fallback).toMatchObject({
      provider_flow_id: r.fallback.agent(fallbackAgentId)?.flowId,
      template_version: RETELL_FALLBACK_TEMPLATE_VERSION,
      desired_fingerprint: fingerprint,
      synced_fingerprint: fingerprint,
      status: 'synced',
      attempts: 0,
      last_error_code: null,
    });
    expect(rows.order).toMatchObject({
      desired_fingerprint: await orderFingerprintOf(t),
      status: 'synced',
    });
  });

  it('without a second number creates nothing at the provider and reports spec_invalid for the fallback agent', async () => {
    const r = rig();
    const t = await restaurant(undefined, null);
    expect(await createVoiceAgent(r.deps, t)).toMatchObject({
      ok: false,
      error: 'spec_invalid',
      role: 'fallback',
    });
    expect(r.order.calls).toEqual([]);
    expect(r.fallback.calls).toEqual([]);
    expect((await rowsOf(t)).agents).toEqual([]);
  });

  it('a failed fallback create fails the create and names the role; a second create adds only the fallback agent', async () => {
    const r = rig();
    const t = await restaurant();
    r.fallback.failNext('createAgent', 'server_error');
    expect(await createVoiceAgent(r.deps, t)).toMatchObject({
      ok: false,
      role: 'fallback',
      error: 'provider_error',
      code: 'server_error',
    });
    expect((await rowsOf(t)).roles).toEqual(['order']);

    const orderMark = r.order.calls.length;
    const again = await createVoiceAgent(r.deps, t);
    expect(again).toMatchObject({ ok: true, fallback: { status: 'synced' } });
    expect(r.order.calls.slice(orderMark)).toEqual([]);
    expect((await rowsOf(t)).roles).toEqual(['fallback', 'order']);
  });

  it('a second create that adds only the fallback agent still names a menu too large for the order agent', async () => {
    const r = rig();
    const large = Array.from({ length: 220 }, (_, i) => ({
      name: `Gericht mit langem Namen ${i + 1} (erfunden)`,
      priceCents: 900,
    }));
    const t = await seedRestaurant(migrator, 'Trattoria Große Karte (erfunden)', large);
    numbers.set(t, NUMBER_A);
    r.fallback.failNext('createAgent', 'server_error');
    expect(await createVoiceAgent(r.deps, t)).toMatchObject({ ok: false, role: 'fallback' });
    const again = await createVoiceAgent(r.deps, t);
    expect(again).toMatchObject({ ok: true, menu_names_left_out: true });
  });

  // Ein Agent im Ergebnis des Anlegens, ohne Gegenprobe-Fehler, wenn nicht anders angegeben.
  const summary = (status: 'synced' | 'pending' | 'failed', readBack: object = {}) => ({
    voice_agent_id: expect.any(String),
    provider_agent_id: expect.any(String),
    status,
    ...readBack,
  });

  it('a failed read-back of the order agent stays in the result next to a sound fallback agent', async () => {
    const r = rig();
    const t = await restaurant();
    r.order.failNext('readBack', 'server_error', { httpStatus: 503 });
    const result = await createVoiceAgent(r.deps, t);
    expect(result).toEqual({
      ok: true,
      ...summary('pending', { read_back_error: 'server_error', read_back_http_status: 503 }),
      fallback: summary('synced'),
    });
    expect((await rowsOf(t)).order).toMatchObject({ last_error_code: 'server_error' });
  });

  it('a failed read-back of the fallback agent is named at that agent, not at the order agent', async () => {
    const r = rig();
    const t = await restaurant();
    r.fallback.failNext('readBack', 'unauthorized', { httpStatus: 401 });
    const result = await createVoiceAgent(r.deps, t);
    expect(result).toEqual({
      ok: true,
      ...summary('synced'),
      fallback: summary('failed', { read_back_error: 'unauthorized', read_back_http_status: 401 }),
    });
    expect((await rowsOf(t)).fallback).toMatchObject({
      status: 'failed',
      last_error_code: 'unauthorized',
    });
  });

  it('a failed read-back of both agents keeps both codes, in the shape of the result schema', async () => {
    const r = rig();
    const t = await restaurant();
    r.order.failNext('readBack', 'timeout');
    r.fallback.failNext('readBack', 'network');
    const result = await createVoiceAgent(r.deps, t);
    expect(result).toEqual({
      ok: true,
      ...summary('pending', { read_back_error: 'timeout' }),
      fallback: summary('pending', { read_back_error: 'network' }),
    });
    expect(CreateVoiceAgentResultSchema.parse(result)).toEqual(result);
  });

  it('keeps the newly created order agents failed read-back in the result when the fallback create then fails', async () => {
    const r = rig();
    const t = await restaurant();
    r.order.failNext('readBack', 'server_error', { httpStatus: 503 });
    r.fallback.failNext('createAgent', 'unauthorized', { httpStatus: 401 });
    const result = await createVoiceAgent(r.deps, t);
    expect(result).toMatchObject({
      ok: false,
      role: 'fallback',
      error: 'provider_error',
      code: 'unauthorized',
      order_read_back_error: 'server_error',
      order_read_back_http_status: 503,
    });
    expect(CreateVoiceAgentResultSchema.parse(result)).toEqual(result);
    // Der Bestell-Agent ist angelegt und eingetragen; sein Stand trägt den Fehler der Gegenprobe.
    expect((await rowsOf(t)).order).toMatchObject({ last_error_code: 'server_error' });
  });

  it('with both agents in place, a second create reports agent_exists and calls no provider port', async () => {
    const c = await created();
    const orderMark = c.r.order.calls.length;
    const fallbackMark = c.r.fallback.calls.length;
    expect(await createVoiceAgent(c.r.deps, c.t)).toMatchObject({
      ok: false,
      error: 'agent_exists',
    });
    expect(c.r.order.calls.slice(orderMark)).toEqual([]);
    expect(c.r.fallback.calls.slice(fallbackMark)).toEqual([]);
  });
});

describe('syncVoiceAgent with a fallback agent', () => {
  it('leaves both agents alone when nothing changed', async () => {
    const c = await created();
    const orderMark = c.r.order.calls.length;
    const fallbackMark = c.r.fallback.calls.length;
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'unchanged',
      fallback: { ok: true, outcome: 'unchanged' },
    });
    expect(c.r.order.calls.slice(orderMark)).toEqual([]);
    expect(c.r.fallback.calls.slice(fallbackMark)).toEqual([]);
  });

  it('a new second number changes only the fallback fingerprint and writes only the fallback agent', async () => {
    const c = await created();
    const orderBefore = await orderFingerprintOf(c.t);
    const fallbackBefore = await fallbackFingerprintOf(c.t);

    numbers.set(c.t, NUMBER_A_NEW);
    expect(await orderFingerprintOf(c.t)).toBe(orderBefore);
    const fallbackAfter = await fallbackFingerprintOf(c.t);
    expect(fallbackAfter).not.toBe(fallbackBefore);

    const orderMark = c.r.order.calls.length;
    const fallbackMark = c.r.fallback.calls.length;
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'unchanged',
      fallback: { ok: true, outcome: 'written', status: 'synced' },
    });
    expect(c.r.order.calls.slice(orderMark)).toEqual([]);
    const written = c.r.fallback.calls.slice(fallbackMark);
    expect(methods(written)).toEqual(['writeDraft', 'readBack']);
    expect(written[0]?.agentId).toBe(c.fallbackAgentId);
    expect(written[0]?.spec?.transfer_number).toBe(NUMBER_A_NEW);

    const rows = await rowsOf(c.t);
    expect(rows.fallback).toMatchObject({
      desired_fingerprint: fallbackAfter,
      synced_fingerprint: fallbackAfter,
      status: 'synced',
    });
    expect(rows.order).toMatchObject({ synced_fingerprint: orderBefore, status: 'synced' });
  });

  it('menu changes, including an item that is just not available, leave the fallback agent as it is', async () => {
    const c = await created();
    const fallbackBefore = await fallbackFingerprintOf(c.t);
    const orderBefore = await orderFingerprintOf(c.t);

    await setDishAvailable(migrator, c.t, 'Penne Probe (erfunden)', false);
    await renameDish(migrator, c.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    expect(await fallbackFingerprintOf(c.t)).toBe(fallbackBefore);
    expect(await orderFingerprintOf(c.t)).not.toBe(orderBefore);

    const fallbackMark = c.r.fallback.calls.length;
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      fallback: { ok: true, outcome: 'unchanged' },
    });
    expect(c.r.fallback.calls.slice(fallbackMark)).toEqual([]);
  });

  it('a renamed restaurant writes both agents, the fallback agent with the new name in its text', async () => {
    const c = await created();
    await renameRestaurant(migrator, c.t, 'Osteria Neu Notfall (erfunden)');
    const fallbackMark = c.r.fallback.calls.length;
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      fallback: { ok: true, outcome: 'written' },
    });
    const written = c.r.fallback.calls.slice(fallbackMark);
    expect(written[0]?.spec?.restaurant_name).toBe('Osteria Neu Notfall (erfunden)');
  });

  it('a failing fallback agent fails the sync and names its role, while the order agent is still synced', async () => {
    const c = await created();
    await renameRestaurant(migrator, c.t, 'Osteria Notfall Fehler (erfunden)');
    c.r.fallback.failNext('writeDraft', 'unauthorized');
    const orderMark = c.r.order.calls.length;

    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({
      ok: false,
      role: 'fallback',
      error: 'provider_error',
      code: 'unauthorized',
    });
    expect(methods(c.r.order.calls.slice(orderMark))).toEqual(['writeDraft', 'readBack']);
    const rows = await rowsOf(c.t);
    expect(rows.order).toMatchObject({
      synced_fingerprint: await orderFingerprintOf(c.t),
      status: 'synced',
    });
    expect(rows.fallback).toMatchObject({ status: 'failed', last_error_code: 'unauthorized' });
  });

  it('a failing order agent fails the sync even when the fallback agent is fine', async () => {
    const c = await created();
    await renameRestaurant(migrator, c.t, 'Osteria Bestellung Fehler (erfunden)');
    c.r.order.failNext('writeDraft', 'unauthorized');
    const fallbackMark = c.r.fallback.calls.length;

    const result = await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' });
    expect(result).toMatchObject({ ok: false, error: 'provider_error', code: 'unauthorized' });
    expect(Reflect.get(result, 'role')).not.toBe('fallback');
    expect(methods(c.r.fallback.calls.slice(fallbackMark))).toEqual(['writeDraft', 'readBack']);
    const rows = await rowsOf(c.t);
    expect(rows.fallback).toMatchObject({
      synced_fingerprint: await fallbackFingerprintOf(c.t),
      status: 'synced',
    });
    expect(rows.order).toMatchObject({ status: 'failed' });
  });

  it('a second number that is gone fails the fallback agent with spec_invalid, without a call, and leaves the order agent alone', async () => {
    const c = await created();
    numbers.set(c.t, null);
    const orderMark = c.r.order.calls.length;
    const fallbackMark = c.r.fallback.calls.length;
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({
      ok: false,
      role: 'fallback',
      error: 'spec_invalid',
    });
    expect(c.r.order.calls.slice(orderMark)).toEqual([]);
    expect(c.r.fallback.calls.slice(fallbackMark)).toEqual([]);
    const rows = await rowsOf(c.t);
    expect(rows.order).toMatchObject({ status: 'synced' });
    expect(rows.fallback).toMatchObject({ status: 'failed', last_error_code: 'spec_invalid' });
  });
});

describe('registerVoiceAgent with a role', () => {
  const agentId = () => `agent_fallback_probe_${String(label)}_${String(Date.now())}`;

  it('registers a fallback agent next to the order agent, one active of each role', async () => {
    const t = await restaurant();
    const order = await withTenant(t, (tx) =>
      registerVoiceAgent(tx, { provider: 'retell', provider_agent_id: `${agentId()}_o` }),
    );
    const fallback = await withTenant(t, (tx) =>
      registerVoiceAgent(tx, {
        provider: 'retell',
        provider_agent_id: `${agentId()}_f`,
        role: 'fallback',
      }),
    );
    expect(order).toMatchObject({ ok: true });
    expect(fallback).toMatchObject({ ok: true });
    expect((await rowsOf(t)).roles).toEqual(['fallback', 'order']);

    const second = await withTenant(t, (tx) =>
      registerVoiceAgent(tx, {
        provider: 'retell',
        provider_agent_id: `${agentId()}_f2`,
        role: 'fallback',
      }),
    );
    expect(second).toEqual({ ok: false, error: 'agent_exists' });
    expect((await rowsOf(t)).roles).toEqual(['fallback', 'order']);
  });
});

describe('the kept versions', () => {
  // Der Fingerabdruck des Notfall-Agenten entsteht aus der zweiten Nummer: Eine Historie davon verriete alte Nummern.
  it('hold only those of the order agent, also after a second publish of the fallback agent', async () => {
    const c = await created();
    expect(await publishVoiceAgent(c.r.deps, c.t)).toMatchObject({ ok: true });
    numbers.set(c.t, NUMBER_A_NEW);
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({ ok: true });
    expect(await publishVoiceAgent(c.r.deps, c.t)).toMatchObject({
      status: 'already_published',
      fallback: { status: 'published', published_version: 1 },
    });
    const rows = await rowsOf(c.t);
    expect(await voicePublicationsOf(migrator, c.t)).toEqual([
      expect.objectContaining({ version: 0, fingerprint: rows.order?.['published_fingerprint'] }),
    ]);
  });
});

describe('publishing the fallback agent while a restored order version is in force', () => {
  it('puts the new second number live and leaves the restored order version in place', async () => {
    const c = await created();
    expect(await publishVoiceAgent(c.r.deps, c.t)).toMatchObject({ ok: true });
    await renameDish(migrator, c.t, DISHES[0]?.name ?? '', 'Pizza Neu (erfunden)');
    await markChanged(migrator, c.t);
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({ ok: true });
    expect(await publishVoiceAgent(c.r.deps, c.t)).toMatchObject({ published_version: 1 });
    expect(await restoreVoiceAgent(c.r.deps, c.t)).toMatchObject({ restored_version: 0 });

    numbers.set(c.t, NUMBER_A_NEW);
    expect(await syncVoiceAgent(c.r.deps, c.t, { trigger: 'command' })).toMatchObject({ ok: true });
    expect(await publishVoiceAgent(c.r.deps, c.t)).toEqual({
      ok: false,
      error: 'restored_in_force',
      role: 'order',
      fallback: { ok: true, status: 'published', published_version: 1 },
    });
    const rows = await rowsOf(c.t);
    expect(rows.order).toMatchObject({ published_version: 0 });
    expect(rows.fallback).toMatchObject({ published_version: 1 });
  });
});

describe('the drift check with both agents', () => {
  // Je Rolle ein eigener Takt; hier laufen beide.
  const TIMERS = ['voice_drift', 'voice_fallback_drift'];

  async function publishedRig(): Promise<
    Created & { readonly registry: ReturnType<typeof createEventRegistry> }
  > {
    const c = await created();
    const published = await publishVoiceAgent(c.r.deps, c.t);
    expect(published).toMatchObject({ ok: true });
    expect(c.r.fallback.agent(c.fallbackAgentId)?.publishedVersions).toContain(0);
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {
        drift: {
          deps: c.r.deps,
          listDueTenants: async (now, role, limit) => {
            const all = await listTenantsWithDueVoiceDrift(now, role, 100_000);
            return all.filter((t) => t === c.t).slice(0, limit);
          },
        },
      });
    });
    return { ...c, registry };
  }

  const pass = (registry: ReturnType<typeof createEventRegistry>): Promise<TimerPassSummary> =>
    runTimerPass(registry, { now: () => clock, names: TIMERS });

  const codesOf = (summary: TimerPassSummary, t: string): string[] =>
    summary.notices.filter((n) => n.tenantId === t).map((n) => n.code);

  const tamperedFallback = (spec: FallbackAgentSpec): FallbackAgentSpec => ({
    ...spec,
    restaurant_name: 'Von Hand Geaendert (erfunden)',
  });

  it('reads both published agents back and reports nothing when both match', async () => {
    const p = await publishedRig();
    const summary = await pass(p.registry);
    expect(codesOf(summary, p.t)).toEqual([]);
    expect(p.r.order.calls.filter((c) => c.method === 'checkLive')).toHaveLength(1);
    expect(p.r.fallback.calls.filter((c) => c.method === 'checkLive')).toHaveLength(1);
    expect(p.r.fallback.calls.find((c) => c.method === 'checkLive')?.agentId).toBe(
      p.fallbackAgentId,
    );
  });

  it('reports a hand-made change to each agent separately', async () => {
    const onlyFallback = await publishedRig();
    onlyFallback.r.fallback.tamper(
      onlyFallback.fallbackAgentId,
      0,
      tamperedFallback(await fallbackSpecOf(onlyFallback.t)),
    );
    const fallbackCodes = codesOf(await pass(onlyFallback.registry), onlyFallback.t);
    expect(fallbackCodes).toHaveLength(1);
    expect(fallbackCodes[0]).toContain('verify_mismatch');

    const onlyOrder = await publishedRig();
    onlyOrder.r.order.tamper(onlyOrder.orderAgentId, 0, {
      ...(await specOf(onlyOrder.t)),
      restaurant_name: 'Von Hand Geaendert (erfunden)',
    });
    const orderCodes = codesOf(await pass(onlyOrder.registry), onlyOrder.t);
    expect(orderCodes).toHaveLength(1);
    expect(orderCodes[0]).toContain('verify_mismatch');

    // Am Code lässt sich ablesen, welcher Agent abweicht.
    expect(fallbackCodes[0]).not.toBe(orderCodes[0]);

    const both = await publishedRig();
    both.r.fallback.tamper(both.fallbackAgentId, 0, tamperedFallback(await fallbackSpecOf(both.t)));
    both.r.order.tamper(both.orderAgentId, 0, {
      ...(await specOf(both.t)),
      restaurant_name: 'Von Hand Geaendert (erfunden)',
    });
    expect([...codesOf(await pass(both.registry), both.t)].sort()).toEqual(
      [...fallbackCodes, ...orderCodes].sort(),
    );
  });
});

describe('two restaurants', () => {
  it('the fallback agent of A never carries the number or the name of B', async () => {
    const r = rig();
    const a = await created(r, 'Trattoria Alpha Notfall (erfunden)', NUMBER_A);
    const b = await created(r, 'Osteria Beta Notfall (erfunden)', NUMBER_B);

    const createdFor = (agentId: string) =>
      r.fallback.calls.find((c) => c.method === 'readBack' && c.agentId === agentId)?.spec;
    const specA = createdFor(a.fallbackAgentId);
    const specB = createdFor(b.fallbackAgentId);
    expect(specA).toMatchObject({
      restaurant_name: 'Trattoria Alpha Notfall (erfunden)',
      transfer_number: NUMBER_A,
    });
    expect(specB).toMatchObject({
      restaurant_name: 'Osteria Beta Notfall (erfunden)',
      transfer_number: NUMBER_B,
    });
    if (specA === undefined || specA === null) throw new Error('Testaufbau: kein Notfall-Agent A');

    const setupA = JSON.stringify(buildFallbackSetup(specA));
    expect(setupA).not.toContain('Beta');
    expect(setupA.replace(/\D/g, '')).not.toContain(NUMBER_B.replace(/\D/g, ''));
    expect(
      checkFallbackSetup(buildFallbackSetup(specA), {
        restaurantName: specA.restaurant_name,
        transferNumber: NUMBER_B,
      }),
    ).toContain('transfer_number_fixed');

    // Eine neue Nummer bei B schreibt nur den Notfall-Agenten von B.
    numbers.set(b.t, '+493023125022');
    const mark = r.fallback.calls.length;
    expect(await syncVoiceAgent(r.deps, b.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      fallback: { ok: true, outcome: 'written' },
    });
    expect(await syncVoiceAgent(r.deps, a.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      fallback: { ok: true, outcome: 'unchanged' },
    });
    const touched = new Set(r.fallback.calls.slice(mark).map((c) => c.agentId));
    expect(touched).toEqual(new Set([b.fallbackAgentId]));
    expect((await rowsOf(a.t)).fallback).toMatchObject({
      synced_fingerprint: await fallbackFingerprintOf(a.t),
    });
    expect((await fallbackSpecOf(a.t)).transfer_number).toBe(NUMBER_A);
  });
});
