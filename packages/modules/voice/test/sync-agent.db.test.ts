import { randomUUID } from 'node:crypto';
import { resolveVoiceAgent } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedVoiceAgent,
  voiceAgentRowsOf,
  type DbClient,
} from '@fluvo/db/testing';
import {
  agentSpecFingerprint,
  agentSpecFrameFingerprint,
  createVoiceAgent,
  publishVoiceAgent,
  RETELL_TEMPLATE_VERSION,
  syncVoiceAgent,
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
  fingerprintOf,
  lockProbe,
  markChanged,
  renameDish,
  renameRestaurant,
  seedRestaurant,
  specOf,
  syncDeps,
  syncRow,
  type Dish,
} from './helpers/sync-db.js';

// Abgleich der Einrichtung mit dem Anbieter (ADR 0068) gegen echtes PostgreSQL als `fluvo_app`, der Anbieter als
// Attrappe: Anlegen trägt Agent und Stand ein; ein Abgleich schreibt nur bei geändertem Fingerabdruck, immer vollständig,
// und bucht erst nach bestandener Gegenprobe; eine Änderung während des Schreibens hält den Stand offen; zwei Abgleiche
// zugleich buchen nie beide; nie ein Aufruf in einer offenen Transaktion; Rückzug und Aufgeben mit gestellter Uhr;
// Veröffentlichen nur abgeglichener Entwürfe; Restaurant B bleibt bei allem unberührt. Erfundene Namen und Preise.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const minutes = (n: number): number => n * 60_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const DISHES: readonly Dish[] = [
  { name: 'Pizza Probe (erfunden)', priceCents: 750 },
  { name: 'Pizza Muster (erfunden)', priceCents: 1234 },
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
  options: { readonly probe?: boolean; readonly admin?: FakeAgentAdmin } = {},
): Promise<Managed> {
  const t = await seedRestaurant(migrator, `Trattoria Abgleich ${label} (erfunden)`, DISHES);
  const admin =
    options.admin ??
    createFakeAgentAdmin(options.probe === true ? { inTransaction: lockProbe(t) } : {});
  const deps = syncDeps(admin, () => clock);
  const created = await createVoiceAgent(deps, t);
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  return { t, admin, deps, agentId: created.provider_agent_id };
}

// Ein Restaurantname, aus dem sich keine Spezifikation bauen lässt.
const BROKEN_NAME = 'Trattoria' + String.fromCharCode(10) + 'Kaputt (erfunden)';

const since = (admin: FakeAgentAdmin, mark: number): FakeAgentAdminCall[] =>
  admin.calls.slice(mark);
const methods = (calls: readonly FakeAgentAdminCall[]): string[] => calls.map((c) => c.method);

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  clock = T0;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('createVoiceAgent', () => {
  it('creates the agent at the provider, registers it with the role order and stores a synced state', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    const result = await createVoiceAgent(
      syncDeps(admin, () => clock),
      t,
    );

    expect(result).toEqual({
      ok: true,
      voice_agent_id: expect.any(String),
      provider_agent_id: expect.any(String),
      status: 'synced',
    });
    if (!result.ok) return;
    expect(methods(admin.calls)).toEqual(['createAgent', 'readBack']);
    expect(admin.calls[0]?.spec).toEqual(await specOf(t));
    expect(await resolveVoiceAgent('retell', result.provider_agent_id)).toEqual({
      tenant_id: t,
      role: 'order',
    });

    const rows = await voiceAgentRowsOf(migrator, t);
    expect(rows.agents).toHaveLength(1);
    expect(rows.agents[0]).toMatchObject({ id: result.voice_agent_id, role: 'order' });
    const fingerprint = await fingerprintOf(t);
    expect(rows.syncs).toHaveLength(1);
    expect(rows.syncs[0]).toMatchObject({
      voice_agent_id: result.voice_agent_id,
      provider_flow_id: admin.agent(result.provider_agent_id)?.flowId,
      draft_version: 0,
      template_version: RETELL_TEMPLATE_VERSION,
      desired_fingerprint: fingerprint,
      synced_fingerprint: fingerprint,
      status: 'synced',
      attempts: 0,
      last_error_code: null,
      lease_until: null,
      lease_token: null,
      published_version: null,
      published_at: null,
    });
  });

  it('a second create reports agent_exists and calls the provider no more', async () => {
    const m = await managed('Zweimal');
    const mark = m.admin.calls.length;
    expect(await createVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'agent_exists' });
    expect(since(m.admin, mark)).toEqual([]);
    const rows = await voiceAgentRowsOf(migrator, m.t);
    expect(rows.agents).toHaveLength(1);
    expect(rows.syncs).toHaveLength(1);
  });

  it('an agent registered by hand blocks a create as well', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Von Hand (erfunden)', DISHES);
    await seedVoiceAgent(migrator, t);
    const admin = createFakeAgentAdmin();
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({
      ok: false,
      error: 'agent_exists',
    });
    expect(admin.calls).toEqual([]);
  });

  it('a create that fails at the provider leaves no rows', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Teilfehler (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.failNext('createAgent', 'server_error');
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'server_error',
      uncertain: true,
    });
    expect(await voiceAgentRowsOf(migrator, t)).toEqual({ agents: [], syncs: [] });
  });

  it('an unknown restaurant is tenant_not_found, without a call', async () => {
    const admin = createFakeAgentAdmin();
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        randomUUID(),
      ),
    ).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(admin.calls).toEqual([]);
  });

  it('a menu change during the create is caught: the state stays pending', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Wechsel (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.duringNext('createAgent', () =>
      renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Wechsel (erfunden)'),
    );
    const result = await createVoiceAgent(
      syncDeps(admin, () => clock),
      t,
    );

    expect(result).toMatchObject({ ok: true, status: 'pending' });
    const row = await syncRow(migrator, t);
    expect(row).toMatchObject({
      status: 'pending',
      desired_fingerprint: await fingerprintOf(t),
    });
    expect(row['synced_fingerprint']).not.toBe(await fingerprintOf(t));
  });

  it('a failed read-back after the create is named in the result; the state stays pending', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Ungeprueft (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.failNext('readBack', 'timeout');
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({
      ok: true,
      voice_agent_id: expect.any(String),
      provider_agent_id: expect.any(String),
      status: 'pending',
      read_back_error: 'timeout',
    });
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'pending',
      synced_fingerprint: null,
      last_error_code: 'timeout',
    });
  });

  it('two creates at the same time: the second names what it left at the provider', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Doppelt (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    const deps = syncDeps(admin, () => clock);
    let inner: unknown;
    admin.duringNext('createAgent', async () => {
      inner = await createVoiceAgent(deps, t);
    });

    const outer = await createVoiceAgent(deps, t);
    expect(inner).toMatchObject({ ok: true, status: 'synced' });
    expect(outer).toEqual({
      ok: false,
      error: 'agent_exists',
      orphaned: { provider_flow_id: expect.any(String), provider_agent_id: expect.any(String) },
    });
    if (outer.ok || outer.error !== 'agent_exists' || outer.orphaned === undefined) return;
    expect(outer.orphaned.provider_agent_id).not.toBe(
      inner !== null && typeof inner === 'object' && 'provider_agent_id' in inner
        ? inner.provider_agent_id
        : undefined,
    );
    expect(admin.agent(outer.orphaned.provider_agent_id ?? '')?.flowId).toBe(
      'provider_flow_id' in outer.orphaned ? outer.orphaned.provider_flow_id : undefined,
    );
    const rows = await voiceAgentRowsOf(migrator, t);
    expect(rows.agents).toHaveLength(1);
    expect(rows.syncs).toHaveLength(1);
  });

  it('an unclear create names what may be left at the provider and enters nothing', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Unklar (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.failNext('createAgent', 'timeout', { takesEffect: true });
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'timeout',
      uncertain: true,
      orphaned: { provider_flow_id: expect.any(String), provider_agent_id: expect.any(String) },
    });
    expect(await voiceAgentRowsOf(migrator, t)).toEqual({ agents: [], syncs: [] });
  });

  it('an unexpected error after the provider created the agent returns what is left there, and enters nothing', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Wurf (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.duringNext('readBack', async () => {
      throw new Error('Testaufbau: unerwarteter Fehler');
    });
    const result = await createVoiceAgent(
      syncDeps(admin, () => clock),
      t,
    );
    expect(result).toEqual({
      ok: false,
      error: 'not_registered',
      orphaned: { provider_flow_id: expect.any(String), provider_agent_id: expect.any(String) },
      error_class: 'other',
    });
    expect(JSON.stringify(result)).not.toContain('Testaufbau');
    if (result.ok || result.error !== 'not_registered') return;
    expect(admin.agent(result.orphaned.provider_agent_id ?? '')).toBeDefined();
    expect(await voiceAgentRowsOf(migrator, t)).toEqual({ agents: [], syncs: [] });
  });

  it('a database error while entering the created agent returns what is left at the provider', async () => {
    const other = await managed('Anlegen Ablauf vergeben');
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Ablauf (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    // Zwischen Anlegen und Eintragen bekommt ein anderes Restaurant denselben Ablauf: Der Eintrag verletzt UNIQUE.
    admin.duringNext('readBack', async () => {
      const agentId = admin.calls.at(-1)?.agentId ?? '';
      const flowId = admin.agent(agentId)?.flowId ?? '';
      await asOwner(migrator, other.t, 'update voice_agent_syncs set provider_flow_id = $1', [
        flowId,
      ]);
    });
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({
      ok: false,
      error: 'not_registered',
      orphaned: { provider_flow_id: expect.any(String), provider_agent_id: expect.any(String) },
      error_class: 'database',
      sqlstate: '23505',
    });
    expect(await voiceAgentRowsOf(migrator, t)).toEqual({ agents: [], syncs: [] });
  });

  it('a read-back after the create that fails with a code waiting does not fix gives up at once', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Endcode (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.failNext('readBack', 'unauthorized', { httpStatus: 401 });
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({
      ok: true,
      voice_agent_id: expect.any(String),
      provider_agent_id: expect.any(String),
      status: 'failed',
      read_back_error: 'unauthorized',
      read_back_http_status: 401,
    });
    expect(await syncRow(migrator, t)).toMatchObject({
      status: 'failed',
      synced_fingerprint: null,
      last_error_code: 'unauthorized',
      next_attempt_at: null,
      reported_at: clock,
    });
  });

  it('a restaurant whose setup cannot be built is spec_invalid, without a call and without rows', async () => {
    const t = await seedRestaurant(migrator, BROKEN_NAME, DISHES);
    const admin = createFakeAgentAdmin();

    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({ ok: false, error: 'spec_invalid' });
    expect(admin.calls).toEqual([]);
    expect(await voiceAgentRowsOf(migrator, t)).toEqual({ agents: [], syncs: [] });
  });

  it('passes the HTTP status of the provider through', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Status (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.failNext('createAgent', 'invalid_request', { httpStatus: 422 });
    expect(
      await createVoiceAgent(
        syncDeps(admin, () => clock),
        t,
      ),
    ).toEqual({ ok: false, error: 'provider_error', code: 'invalid_request', http_status: 422 });
  });

  it('a read-back that does not match is never booked as synced', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Anlegen Gegenprobe (erfunden)', DISHES);
    const admin = createFakeAgentAdmin();
    admin.failNext('readBack', 'verify_mismatch');
    const result = await createVoiceAgent(
      syncDeps(admin, () => clock),
      t,
    );

    expect(result).not.toMatchObject({ ok: true, status: 'synced' });
    for (const row of (await voiceAgentRowsOf(migrator, t)).syncs) {
      expect(row['status']).not.toBe('synced');
      expect(row['synced_fingerprint']).toBeNull();
    }
  });
});

// Passen die Namen der Karte nicht in die Anweisungen der KI, fehlen sie dort ganz. Das sagt jedes gelungene Ergebnis,
// sonst fiele es niemandem auf.
describe('a menu too large for the instructions of the agent', () => {
  const LARGE: readonly Dish[] = Array.from({ length: 220 }, (_, i) => ({
    name: `Gericht mit langem Namen ${i + 1} (erfunden)`,
    priceCents: 900,
  }));

  it('is named by the create, by the write and by a run without a change', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Große Karte (erfunden)', LARGE);
    const deps = syncDeps(createFakeAgentAdmin(), () => clock);
    expect(await createVoiceAgent(deps, t)).toMatchObject({ ok: true, menu_names_left_out: true });
    expect(await syncVoiceAgent(deps, t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'unchanged',
      menu_names_left_out: true,
    });
    await renameDish(migrator, t, LARGE[0]?.name ?? '', 'Pizza Neu (erfunden)');
    expect(await syncVoiceAgent(deps, t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      menu_names_left_out: true,
    });
  });
});

describe('syncVoiceAgent', () => {
  it('with the same fingerprint it calls the provider not at all and notes the check', async () => {
    const m = await managed('Gleich');
    const mark = m.admin.calls.length;
    clock = at(minutes(5));
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    expect(since(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ status: 'synced', checked_at: clock });
  });

  it('availability and price change nothing at the provider', async () => {
    const m = await managed('Verfuegbar');
    const mark = m.admin.calls.length;
    await asOwner(migrator, m.t, 'update menu_items set available = false where name = $1', [
      'Pizza Probe (erfunden)',
    ]);
    await asOwner(
      migrator,
      m.t,
      'update menu_item_variants set price_cents = price_cents + 50',
      [],
    );
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    expect(since(m.admin, mark)).toEqual([]);
  });

  it('a renamed dish: one complete write, read back, then the state is booked as synced', async () => {
    const m = await managed('Umbenannt');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const mark = m.admin.calls.length;
    clock = at(minutes(3));

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'written',
      status: 'synced',
      published: false,
    });
    const calls = since(m.admin, mark);
    expect(methods(calls)).toEqual(['writeDraft', 'readBack']);
    const written = calls[0]?.spec;
    expect(written).toEqual(await specOf(m.t));
    expect(written?.menu_names).toContain('Pizza Neu (erfunden)');
    expect(written?.menu_names).not.toContain('Pizza Probe (erfunden)');

    const fingerprint = await fingerprintOf(m.t);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      desired_fingerprint: fingerprint,
      synced_fingerprint: fingerprint,
      synced_at: clock,
      attempts: 0,
      last_error_code: null,
      next_attempt_at: null,
      lease_until: null,
      lease_token: null,
    });

    const after = m.admin.calls.length;
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    expect(since(m.admin, after)).toEqual([]);
  });

  it('a read-back that does not match is not booked: the draft counts as unknown, one attempt is counted', async () => {
    const m = await managed('Abweichung');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.failNext('readBack', 'verify_mismatch');

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'verify_mismatch',
      status: 'pending',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'pending',
      synced_fingerprint: null,
      attempts: 1,
      last_error_code: 'verify_mismatch',
      next_attempt_at: at(minutes(1)),
      lease_until: null,
      lease_token: null,
    });
  });

  it('a draft that failed its read-back is written again, even after the menu was changed back', async () => {
    const m = await managed('Zurueck nach Abweichung');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.failNext('readBack', 'verify_mismatch');
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toMatchObject({
      ok: false,
      code: 'verify_mismatch',
    });
    await renameDish(migrator, m.t, 'Pizza Neu (erfunden)', 'Pizza Probe (erfunden)');
    const mark = m.admin.calls.length;

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toEqual({
      ok: true,
      outcome: 'written',
      status: 'synced',
      published: false,
    });
    const calls = since(m.admin, mark);
    expect(methods(calls)).toEqual(['writeDraft', 'readBack']);
    expect(calls[0]?.spec).toEqual(await specOf(m.t));
  });

  it('a half-written draft is written again, even after the menu was changed back', async () => {
    const m = await managed('Zurueck nach Teilschreiben');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.failNext('writeDraft', 'server_error', { takesEffect: 'flow_only' });
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toMatchObject({
      ok: false,
      code: 'server_error',
    });
    await renameDish(migrator, m.t, 'Pizza Neu (erfunden)', 'Pizza Probe (erfunden)');

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });
    expect(
      m.admin.agent(m.agentId)?.flowSpecs.get(m.admin.agent(m.agentId)?.latestVersion ?? -1),
    ).toEqual(await specOf(m.t));
  });

  it.each(['unauthorized', 'invalid_request', 'setup_rejected', 'live_flow_shared'] as const)(
    'gives up at once after %s, which waiting does not fix',
    async (code) => {
      const m = await managed(`Endgueltig ${code}`);
      await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
      m.admin.failNext('writeDraft', code);
      expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
        ok: false,
        error: 'provider_error',
        code,
        status: 'failed',
      });
      expect(await syncRow(migrator, m.t)).toMatchObject({
        status: 'failed',
        attempts: 1,
        last_error_code: code,
        next_attempt_at: null,
      });
    },
  );

  it('passes the HTTP status of the provider through', async () => {
    const m = await managed('Status');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.failNext('writeDraft', 'server_error', { httpStatus: 503 });
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'server_error',
      http_status: 503,
      status: 'pending',
    });
  });

  it('hands the provider a deadline two minutes after the start of the write', async () => {
    const m = await managed('Frist');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    clock = at(minutes(7));
    await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' });
    expect(m.admin.deadlines.at(-1)).toBe(clock.getTime() + minutes(2));
  });

  it('a change during the write keeps the state pending, and the next run writes it', async () => {
    const m = await managed('Waehrenddessen');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.duringNext('writeDraft', async () => {
      await renameDish(migrator, m.t, 'Penne Probe (erfunden)', 'Penne Neu (erfunden)');
      await markChanged(migrator, m.t);
    });
    const mark = m.admin.calls.length;

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'written',
      status: 'pending',
      published: false,
    });
    const written = since(m.admin, mark)[0]?.spec;
    if (written === undefined || written === null) throw new Error('Testaufbau: kein Schreiben');
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'pending',
      synced_fingerprint: agentSpecFingerprint(written),
    });

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'written',
      status: 'synced',
      published: false,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      synced_fingerprint: await fingerprintOf(m.t),
    });
  });

  it('a second sync at the same time gets busy and writes nothing', async () => {
    const m = await managed('Gleichzeitig');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    let inner: unknown;
    m.admin.duringNext('writeDraft', async () => {
      inner = await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' });
    });
    const mark = m.admin.calls.length;

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });
    expect(inner).toEqual({ ok: false, error: 'busy' });
    expect(methods(since(m.admin, mark)).filter((name) => name === 'writeDraft')).toHaveLength(1);
  });

  it('a lost lease books nothing and leaves the state pending for the next run', async () => {
    const m = await managed('Sperre weg');
    const before = await syncRow(migrator, m.t);
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.duringNext('writeDraft', () =>
      asOwner(migrator, m.t, `update voice_agent_syncs set lease_token = 'token-fremd-unecht'`, []),
    );

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'lease_lost',
    });
    const after = await syncRow(migrator, m.t);
    // Was beim Anbieter steht, ist unbekannt: Der nächste Lauf schreibt in jedem Fall.
    expect(after).toMatchObject({ status: 'pending', synced_fingerprint: null });
    expect(Number(after['change_seq'])).toBe(Number(before['change_seq']) + 1);
  });

  it('an expired lease can be taken over; the first run then books nothing', async () => {
    const m = await managed('Abgelaufen');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    // Die Sperre hält 5 Minuten.
    const first = syncDeps(m.admin, () => at(minutes(10)));
    const second = syncDeps(m.admin, () => at(minutes(16)));
    let taken: unknown;
    m.admin.duringNext('writeDraft', async () => {
      taken = await syncVoiceAgent(second, m.t, { trigger: 'automatic' });
    });

    expect(await syncVoiceAgent(first, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'lease_lost',
    });
    expect(taken).toMatchObject({ ok: true, outcome: 'written' });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      synced_fingerprint: await fingerprintOf(m.t),
    });
  });

  it('backs off 1, 2, 4, 8 and 16 minutes, then gives up after six attempts', async () => {
    const m = await managed('Rueckzug');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const waits = [1, 2, 4, 8, 16];
    for (const [i, wait] of waits.entries()) {
      clock = at(minutes(60 * (i + 1)));
      m.admin.failNext('writeDraft', 'server_error');
      expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
        ok: false,
        error: 'provider_error',
        code: 'server_error',
        status: 'pending',
      });
      expect(await syncRow(migrator, m.t)).toMatchObject({
        status: 'pending',
        attempts: i + 1,
        last_error_code: 'server_error',
        next_attempt_at: new Date(clock.getTime() + minutes(wait)),
      });
    }
    clock = at(minutes(60 * 7));
    m.admin.failNext('writeDraft', 'server_error');
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'server_error',
      status: 'failed',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ status: 'failed', attempts: 6 });

    // Aufgegeben: Nur der Befehl holt den Abgleich zurück.
    const mark = m.admin.calls.length;
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'failed',
    });
    expect(since(m.admin, mark)).toEqual([]);
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      attempts: 0,
      last_error_code: null,
      synced_fingerprint: await fingerprintOf(m.t),
    });
  });

  it('a setup that cannot be built gives up at once as spec_invalid, without a call; the command reports it itself', async () => {
    const m = await managed('Kaputt Befehl');
    await renameRestaurant(migrator, m.t, BROKEN_NAME);
    const mark = m.admin.calls.length;

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toEqual({
      ok: false,
      error: 'spec_invalid',
    });
    expect(since(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'failed',
      last_error_code: 'spec_invalid',
      reported_at: clock,
      lease_token: null,
    });

    await renameRestaurant(migrator, m.t, 'Trattoria Wieder Heil (erfunden)');
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });
  });

  it('started by the timer, a setup that cannot be built gives up as spec_invalid and is left for the timer to report', async () => {
    const m = await managed('Kaputt Takt');
    await renameRestaurant(migrator, m.t, BROKEN_NAME);

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'spec_invalid',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'failed',
      last_error_code: 'spec_invalid',
      reported_at: null,
    });
  });

  it('a failure the command books as failed is booked as reported by the command', async () => {
    const m = await managed('Befehl Aufgegeben');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.failNext('writeDraft', 'unauthorized', { httpStatus: 401 });

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'command' })).toMatchObject({
      ok: false,
      status: 'failed',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ status: 'failed', reported_at: clock });
  });

  it('a restaurant without agent is no_agent; an agent registered by hand is not_managed', async () => {
    const admin = createFakeAgentAdmin();
    const deps = syncDeps(admin, () => clock);
    const none = await seedRestaurant(migrator, 'Trattoria Ohne Agent (erfunden)', DISHES);
    expect(await syncVoiceAgent(deps, none, { trigger: 'command' })).toEqual({
      ok: false,
      error: 'no_agent',
    });
    const byHand = await seedRestaurant(migrator, 'Trattoria Handarbeit (erfunden)', DISHES);
    await seedVoiceAgent(migrator, byHand);
    expect(await syncVoiceAgent(deps, byHand, { trigger: 'command' })).toEqual({
      ok: false,
      error: 'not_managed',
    });
    expect(admin.calls).toEqual([]);
  });
});

describe('no call to the provider inside an open transaction', () => {
  it('the probe sees a lock that a transaction holds on the sync state', async () => {
    const m = await managed('Pruefer');
    const probe = lockProbe(m.t);
    expect(await probe()).toBe(false);
    await runAsTenant(migrator, m.t, async () => {
      await migrator.query('select 1 from voice_agent_syncs for update');
      expect(await probe()).toBe(true);
    });
    expect(await probe()).toBe(false);
  });

  it('create, sync, publish and the automatic publish call the provider outside every transaction', async () => {
    const m = await managed('Ohne Transaktion', { probe: true });
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' });
    await publishVoiceAgent(m.deps, m.t);
    await renameDish(migrator, m.t, 'Penne Probe (erfunden)', 'Penne Neu (erfunden)');
    await syncVoiceAgent({ ...m.deps, autoPublish: 'data_only' }, m.t, { trigger: 'automatic' });

    const called = new Set(methods(m.admin.calls));
    expect([...called].sort()).toEqual(['createAgent', 'publish', 'readBack', 'writeDraft']);
    expect(m.admin.calls.filter((c) => c.method === 'publish')).toHaveLength(2);
    expect(m.admin.calls.filter((c) => c.inTransaction)).toEqual([]);
  });
});

describe('publishVoiceAgent', () => {
  it('publishes a synced draft and records what was published', async () => {
    const m = await managed('Veroeffentlichen');
    const mark = m.admin.calls.length;
    clock = at(minutes(30));

    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: true,
      status: 'published',
      published_version: 0,
    });
    expect(since(m.admin, mark).filter((c) => c.method === 'publish')).toEqual([
      expect.objectContaining({ method: 'publish', agentId: m.agentId, version: 0 }),
    ]);
    expect(m.admin.agent(m.agentId)?.publishedVersions).toEqual([0]);
    const row = await syncRow(migrator, m.t);
    expect(row).toMatchObject({
      published_version: 0,
      published_fingerprint: row['synced_fingerprint'],
      published_template_version: RETELL_TEMPLATE_VERSION,
      published_at: clock,
    });
  });

  it('publishing the same draft again calls the provider no more', async () => {
    const m = await managed('Nochmal');
    await publishVoiceAgent(m.deps, m.t);
    const mark = m.admin.calls.length;
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: true,
      status: 'already_published',
      published_version: 0,
    });
    expect(since(m.admin, mark)).toEqual([]);
  });

  it('a draft that is not synced is never published', async () => {
    const m = await managed('Nicht abgeglichen');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    m.admin.failNext('readBack', 'verify_mismatch');
    await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' });
    const mark = m.admin.calls.length;

    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'not_synced' });
    expect(since(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: null });
  });

  it('a publish that fails at the provider records nothing', async () => {
    const m = await managed('Fehlschlag');
    m.admin.failNext('publish', 'invalid_request');
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'invalid_request',
      step: 'publish',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      published_version: null,
      published_at: null,
    });
  });

  it('records the frame of what was published', async () => {
    const m = await managed('Rahmen');
    await publishVoiceAgent(m.deps, m.t);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      published_frame_fingerprint: agentSpecFrameFingerprint(await specOf(m.t)),
    });
  });

  it('reads the draft back first; a draft that does not match is not published and counts as unknown', async () => {
    const m = await managed('Vorher pruefen');
    m.admin.failNext('readBack', 'verify_mismatch');
    const mark = m.admin.calls.length;
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'verify_mismatch',
      step: 'read_back',
    });
    expect(methods(since(m.admin, mark))).toEqual(['readBack']);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'pending',
      synced_fingerprint: null,
      published_version: null,
    });
  });

  it.each(['not_found', 'unexpected_response'] as const)(
    'a read-back before the publish that fails with %s counts the draft as unknown; the next sync writes it',
    async (code) => {
      const m = await managed(`Entwurf weg ${code}`);
      m.admin.failNext('readBack', code);
      expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
        ok: false,
        error: 'provider_error',
        code,
        step: 'read_back',
      });
      expect(await syncRow(migrator, m.t)).toMatchObject({
        status: 'pending',
        synced_fingerprint: null,
        lease_token: null,
      });
      const mark = m.admin.calls.length;
      expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
        ok: true,
        outcome: 'written',
      });
      expect(methods(since(m.admin, mark))).toEqual(['writeDraft', 'readBack']);
    },
  );

  it.each(['timeout', 'network', 'rate_limited', 'server_error'] as const)(
    'a read-back before the publish that fails with %s keeps the draft synced',
    async (code) => {
      const m = await managed(`Gegenprobe kurz weg ${code}`);
      const fingerprint = await fingerprintOf(m.t);
      m.admin.failNext('readBack', code);
      expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
        ok: false,
        error: 'provider_error',
        code,
        step: 'read_back',
      });
      expect(await syncRow(migrator, m.t)).toMatchObject({
        status: 'synced',
        synced_fingerprint: fingerprint,
        lease_token: null,
      });
    },
  );

  it('a menu changed since the last sync is not_synced, without a call', async () => {
    const m = await managed('Seitdem geaendert');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const mark = m.admin.calls.length;
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'not_synced' });
    expect(since(m.admin, mark)).toEqual([]);
  });

  it('a publish that may have happened is uncertain and records nothing', async () => {
    const m = await managed('Unklar');
    m.admin.failNext('publish', 'timeout', { takesEffect: true });
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'timeout',
      uncertain: true,
      step: 'publish',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: null });
  });

  it('passes the HTTP status of the provider through', async () => {
    const m = await managed('Status Veroeffentlichen');
    m.admin.failNext('publish', 'server_error', { httpStatus: 500 });
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'server_error',
      http_status: 500,
      uncertain: true,
      step: 'publish',
    });
  });

  it('a publish whose lease was taken over is lease_lost; a later call books it', async () => {
    const m = await managed('Sperre weg Veroeffentlichen');
    m.admin.duringNext('publish', () =>
      asOwner(migrator, m.t, `update voice_agent_syncs set lease_token = 'token-fremd-unecht'`, []),
    );
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'lease_lost' });
    expect(m.admin.agent(m.agentId)?.publishedVersions).toEqual([0]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: null });

    clock = at(minutes(6));
    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({
      ok: true,
      status: 'published',
      published_version: 0,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0 });
  });

  it('after a publish, a menu change goes into a new draft and the published version stays', async () => {
    const m = await managed('Neuer Entwurf');
    await publishVoiceAgent(m.deps, m.t);
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');

    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      outcome: 'written',
      published: false,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ draft_version: 1, published_version: 0 });
    expect(m.admin.agent(m.agentId)).toMatchObject({ latestVersion: 1, publishedVersions: [0] });
  });

  it.each(['readBack', 'publish'] as const)(
    'a provider that throws during %s leaves the lease free',
    async (method) => {
      const m = await managed(`Wurf ${method}`);
      m.admin.duringNext(method, () => Promise.reject(new Error('Absturz (erfunden)')));

      await expect(publishVoiceAgent(m.deps, m.t)).rejects.toThrow('Absturz');

      expect(await syncRow(migrator, m.t)).toMatchObject({ lease_token: null, lease_until: null });
    },
  );

  it('a setup that cannot be built is spec_invalid: nothing published, given up and reported by the command', async () => {
    const m = await managed('Kaputt Veroeffentlichen');
    await renameRestaurant(migrator, m.t, BROKEN_NAME);
    const mark = m.admin.calls.length;

    expect(await publishVoiceAgent(m.deps, m.t)).toEqual({ ok: false, error: 'spec_invalid' });
    expect(since(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'failed',
      last_error_code: 'spec_invalid',
      reported_at: clock,
      published_version: null,
    });
  });

  it('a restaurant without agent is no_agent; an agent registered by hand is not_managed', async () => {
    const admin = createFakeAgentAdmin();
    const deps = syncDeps(admin, () => clock);
    const none = await seedRestaurant(migrator, 'Trattoria Ohne (erfunden)', DISHES);
    expect(await publishVoiceAgent(deps, none)).toEqual({ ok: false, error: 'no_agent' });
    const byHand = await seedRestaurant(migrator, 'Trattoria Hand (erfunden)', DISHES);
    await seedVoiceAgent(migrator, byHand);
    expect(await publishVoiceAgent(deps, byHand)).toEqual({ ok: false, error: 'not_managed' });
    expect(admin.calls).toEqual([]);
  });
});

describe('automatic publish after a menu change', () => {
  async function publishedOnce(label: string): Promise<Managed> {
    const m = await managed(label);
    const published = await publishVoiceAgent(m.deps, m.t);
    if (!published.ok) throw new Error('Testaufbau: Veröffentlichen scheiterte');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    return m;
  }

  it('with data_only and a version published by command, the new draft is published and read back', async () => {
    const m = await publishedOnce('Automatisch');
    const mark = m.admin.calls.length;
    expect(
      await syncVoiceAgent({ ...m.deps, autoPublish: 'data_only' }, m.t, { trigger: 'automatic' }),
    ).toEqual({ ok: true, outcome: 'written', status: 'synced', published: true });
    const calls = since(m.admin, mark);
    expect(methods(calls)).toEqual(['writeDraft', 'readBack', 'publish']);
    expect(calls[2]?.version).toBe(1);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      draft_version: 1,
      published_version: 1,
      published_fingerprint: await fingerprintOf(m.t),
    });
  });

  it('a failed automatic publish is booked as an attempt, and the next run publishes', async () => {
    const m = await publishedOnce('Nachholen');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'server_error', { httpStatus: 503 });
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'server_error',
      http_status: 503,
      uncertain: true,
      status: 'synced',
      step: 'publish',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      synced_fingerprint: await fingerprintOf(m.t),
      draft_version: 1,
      published_version: 0,
      attempts: 1,
      last_error_code: 'server_error',
      next_attempt_at: at(minutes(1)),
    });

    clock = at(minutes(2));
    const mark = m.admin.calls.length;
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'published',
      published_version: 1,
    });
    expect(methods(since(m.admin, mark))).toEqual(['readBack', 'publish']);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      published_version: 1,
      published_fingerprint: await fingerprintOf(m.t),
      attempts: 0,
      last_error_code: null,
      next_attempt_at: null,
    });
  });

  it('a publish whose check failed is not booked as published; the next run publishes again', async () => {
    const m = await publishedOnce('Pruefung weg');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'timeout', { takesEffect: true });
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: false,
      code: 'timeout',
      uncertain: true,
      step: 'publish',
    });
    expect(m.admin.agent(m.agentId)?.publishedVersions).toEqual([0, 1]);
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0 });

    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'published',
      published_version: 1,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 1 });
  });

  it('a read-back before the delayed publish names its step', async () => {
    const m = await publishedOnce('Nachholen Gegenprobe');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'rate_limited');
    await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    m.admin.failNext('readBack', 'timeout');
    // Ein vorübergehender Fehler sagt nichts über den Entwurf: Er bleibt abgeglichen wie beim Veröffentlichen per Befehl.
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: false,
      error: 'provider_error',
      code: 'timeout',
      status: 'synced',
      step: 'read_back',
    });
  });

  it.each(['timeout', 'network', 'rate_limited', 'server_error'] as const)(
    'a read-back before the delayed publish that fails with %s keeps the draft as it is, as the command does',
    async (code) => {
      const m = await publishedOnce(`Nachholen kurz weg ${code}`);
      const deps = { ...m.deps, autoPublish: 'data_only' as const };
      m.admin.failNext('publish', 'rate_limited');
      await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
      const fingerprint = await fingerprintOf(m.t);
      m.admin.failNext('readBack', code);

      expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
        ok: false,
        code,
        status: 'synced',
        step: 'read_back',
      });
      expect(await syncRow(migrator, m.t)).toMatchObject({
        status: 'synced',
        synced_fingerprint: fingerprint,
        draft_version: 1,
        published_version: 0,
        lease_token: null,
      });
      // Der nächste Lauf holt nur das Veröffentlichen nach, ohne den Entwurf neu zu schreiben.
      const mark = m.admin.calls.length;
      expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toEqual({
        ok: true,
        outcome: 'published',
        published_version: 1,
      });
      expect(methods(since(m.admin, mark))).toEqual(['readBack', 'publish']);
    },
  );

  it('a read-back before the delayed publish that fails for a moment counts as an attempt and holds back', async () => {
    const m = await publishedOnce('Nachholen zaehlt');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'rate_limited');
    await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    expect(await syncRow(migrator, m.t)).toMatchObject({ attempts: 1 });
    m.admin.failNext('readBack', 'timeout');

    await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });

    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      attempts: 2,
      last_error_code: 'timeout',
      next_attempt_at: new Date(clock.getTime() + minutes(2)),
      lease_token: null,
    });
  });

  it('a read-back before the delayed publish that does not match counts the draft as unknown', async () => {
    const m = await publishedOnce('Nachholen abweichend');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'rate_limited');
    await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    m.admin.failNext('readBack', 'verify_mismatch');

    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: false,
      code: 'verify_mismatch',
      status: 'pending',
      step: 'read_back',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'pending',
      synced_fingerprint: null,
    });
  });

  it('a marking during the delayed publish keeps the state pending', async () => {
    const m = await publishedOnce('Nachholen Markierung');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'rate_limited');
    await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    clock = at(minutes(2));
    m.admin.duringNext('readBack', async () => {
      await renameDish(migrator, m.t, 'Pizza Muster (erfunden)', 'Pizza Spaet (erfunden)');
      await markChanged(migrator, m.t);
    });

    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'published',
      published_version: 1,
    });
    const row = await syncRow(migrator, m.t);
    expect(row).toMatchObject({ status: 'pending', published_version: 1 });
    expect(row['pending_since']).not.toBeNull();

    // Der nächste Lauf schreibt die Änderung, die während des Veröffentlichens kam.
    const mark = m.admin.calls.length;
    await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    expect(methods(since(m.admin, mark))).toContain('writeDraft');
    expect(await syncRow(migrator, m.t)).toMatchObject({
      synced_fingerprint: await fingerprintOf(m.t),
    });
  });

  it('after a successful write, a failed automatic publish counts on from the earlier attempts', async () => {
    const m = await publishedOnce('Weiter zaehlen');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    for (let i = 0; i < 5; i += 1) {
      clock = at(minutes(60 * (i + 1)));
      m.admin.failNext('writeDraft', 'server_error');
      await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    }
    expect(await syncRow(migrator, m.t)).toMatchObject({ status: 'pending', attempts: 5 });

    clock = at(minutes(60 * 6));
    m.admin.failNext('publish', 'server_error');
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: false,
      code: 'server_error',
      status: 'failed',
      step: 'publish',
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'failed',
      synced_fingerprint: await fingerprintOf(m.t),
      attempts: 6,
      next_attempt_at: null,
    });
  });

  it('after a successful write and publish, the attempts are back at zero', async () => {
    const m = await publishedOnce('Neu zaehlen');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    for (let i = 0; i < 5; i += 1) {
      clock = at(minutes(60 * (i + 1)));
      m.admin.failNext('writeDraft', 'server_error');
      await syncVoiceAgent(deps, m.t, { trigger: 'automatic' });
    }

    clock = at(minutes(60 * 6));
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      outcome: 'written',
      published: true,
    });
    expect(await syncRow(migrator, m.t)).toMatchObject({ status: 'synced', attempts: 0 });
  });

  it('a draft not yet published says so, and keeps the error of the failed publish, even after a command', async () => {
    const m = await publishedOnce('Live veraltet');
    const deps = { ...m.deps, autoPublish: 'data_only' as const };
    m.admin.failNext('publish', 'unauthorized', { httpStatus: 401 });
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: false,
      code: 'unauthorized',
      status: 'failed',
      step: 'publish',
    });
    const mark = m.admin.calls.length;
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'command' })).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    expect(since(m.admin, mark)).toEqual([]);
    expect(await syncRow(migrator, m.t)).toMatchObject({
      status: 'synced',
      published_version: 0,
      last_error_code: 'unauthorized',
    });
  });

  it('a draft written with the switch off is pending to publish until the command publishes it', async () => {
    const m = await publishedOnce('Live veraltet aus');
    await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' });
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
    await publishVoiceAgent(m.deps, m.t);
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toEqual({
      ok: true,
      outcome: 'unchanged',
    });
  });

  it('a write that outlasts its deadline publishes nothing more', async () => {
    const m = await publishedOnce('Frist vorbei');
    m.admin.duringNext('writeDraft', async () => {
      clock = at(minutes(3));
    });
    const mark = m.admin.calls.length;
    expect(
      await syncVoiceAgent({ ...m.deps, autoPublish: 'data_only' }, m.t, { trigger: 'automatic' }),
    ).toMatchObject({ ok: false, code: 'timeout' });
    expect(methods(since(m.admin, mark))).not.toContain('publish');
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0 });
  });

  it.each<[string, (m: Managed) => Promise<VoiceAgentSyncDeps>]>([
    [
      'a new server address',
      async (m) => ({ ...m.deps, serverBaseUrl: 'https://fluvo-neu.invalid' }),
    ],
    [
      'a new restaurant name',
      async (m) => {
        await asOwner(migrator, m.t, 'update tenants set name = $1', [
          'Trattoria Neuer Name (erfunden)',
        ]);
        return m.deps;
      },
    ],
    [
      'a version published under another template',
      async (m) => {
        await asOwner(
          migrator,
          m.t,
          'update voice_agent_syncs set published_template_version = published_template_version + 1',
          [],
        );
        return m.deps;
      },
    ],
  ])('%s is written, but never published by itself', async (_name, change) => {
    const m = await publishedOnce(`Rahmen ${_name}`);
    const deps = { ...(await change(m)), autoPublish: 'data_only' as const };
    const mark = m.admin.calls.length;
    expect(await syncVoiceAgent(deps, m.t, { trigger: 'automatic' })).toMatchObject({
      ok: true,
      outcome: 'written',
      published: false,
    });
    expect(methods(since(m.admin, mark))).not.toContain('publish');
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0 });
  });

  it('a sync started by command never publishes, even with data_only', async () => {
    const m = await publishedOnce('Befehl');
    const mark = m.admin.calls.length;
    expect(
      await syncVoiceAgent({ ...m.deps, autoPublish: 'data_only' }, m.t, { trigger: 'command' }),
    ).toMatchObject({ ok: true, outcome: 'written', published: false });
    expect(methods(since(m.admin, mark))).not.toContain('publish');
    // Auch ein danach fälliges Veröffentlichen holt der Befehl nicht nach.
    expect(
      await syncVoiceAgent({ ...m.deps, autoPublish: 'data_only' }, m.t, { trigger: 'command' }),
    ).toEqual({ ok: true, outcome: 'unchanged', publish_pending: true });
    expect(methods(since(m.admin, mark))).not.toContain('publish');
  });

  it('with the switch off nothing is published by itself', async () => {
    const m = await publishedOnce('Schalter aus');
    const mark = m.admin.calls.length;
    expect(await syncVoiceAgent(m.deps, m.t, { trigger: 'automatic' })).toMatchObject({
      published: false,
    });
    expect(methods(since(m.admin, mark))).not.toContain('publish');
    expect(await syncRow(migrator, m.t)).toMatchObject({ published_version: 0 });
  });

  it('without a version published by command nothing is published by itself', async () => {
    const m = await managed('Nie veroeffentlicht');
    await renameDish(migrator, m.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const mark = m.admin.calls.length;
    expect(
      await syncVoiceAgent({ ...m.deps, autoPublish: 'data_only' }, m.t, { trigger: 'automatic' }),
    ).toMatchObject({ published: false });
    expect(methods(since(m.admin, mark))).not.toContain('publish');
  });
});

describe('restaurant B', () => {
  it('stays untouched by everything A does, at the provider and in the database', async () => {
    const admin = createFakeAgentAdmin();
    const b = await managed('B unberuehrt', { admin });
    const a = await managed('A tut alles', { admin });
    const rowsB = await voiceAgentRowsOf(migrator, b.t);
    const mark = admin.calls.length;

    await renameDish(migrator, a.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    await syncVoiceAgent(a.deps, a.t, { trigger: 'automatic' });
    await publishVoiceAgent(a.deps, a.t);
    await renameDish(migrator, a.t, 'Penne Probe (erfunden)', 'Penne Neu (erfunden)');
    admin.failNext('writeDraft', 'server_error');
    await syncVoiceAgent(a.deps, a.t, { trigger: 'automatic' });
    expect(await createVoiceAgent(a.deps, a.t)).toEqual({ ok: false, error: 'agent_exists' });

    expect(since(admin, mark).filter((c) => c.agentId !== a.agentId)).toEqual([]);
    expect(await voiceAgentRowsOf(migrator, b.t)).toEqual(rowsB);
    expect(await syncVoiceAgent(b.deps, b.t, { trigger: 'command' })).toEqual({
      ok: true,
      outcome: 'unchanged',
      publish_pending: true,
    });
  });
});
