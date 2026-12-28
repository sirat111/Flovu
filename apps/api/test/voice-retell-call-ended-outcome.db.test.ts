// Die allgemeine Sperrfrist bleibt hier lang, BEVOR das erste withTenant den (lazy) Pool erzeugt: Das Ende eines
// Anrufs wartet mit eigener, kurzer Frist, unabhaengig von dieser Einstellung.
process.env['FLOVU_LOCK_TIMEOUT_MS'] = '5000';

import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { answerBeforeLockWaitOf } from './helpers/call-lock-race.js';
import { movableClock } from './helpers/clock.js';
import {
  RETELL_EVENTS_URL,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  logEntries,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Ergebnis eines Anrufs am Gespraechsende (ADR 0069 Messvorgabe, ADR 0070): Ein Anruf, der eine Bestellung angelegt
// hat, traegt `order_id` und `outcome = 'ordered'`; das Ende aendert daran nichts, gleich mit welchem Endgrund Retell
// es meldet (aufgelegt, Uebergabe, Abbruch, Fehler) — kein Verstoss gegen die Bedingung der Tabelle, kein 500, keine
// endlose Wiederholung. Nur ein Anruf ohne Bestellung bekommt am Ende `no_order`. `order_id` wird nie umgehaengt oder
// geleert. Haelt jemand die Zeile des Anrufs, antwortet das Ende mit 503 innerhalb seiner eigenen Sperrfrist von 2 s.
// Endet ein Anruf ohne Bestellung und verwirft dabei ein noch gueltiges Angebot, ging womoeglich eine Bestellung
// verloren: Das geht ungedrosselt an den Meldeweg, nur mit Kennungen. Selbst signierte Ereignisse, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const END_MS = START_MS + 120_000;
const NAME = 'Testkund';
// Zwischen der Frist des Anruf-Endes (2 s) und der frueheren (3 s).
const LOCK_WAIT_LIMIT_MS = 2_500;

let migrator: DbClient;
let tenantA: string;
let agentA: string;
let itemA: OrderableItem;

interface CallRow {
  readonly order_id: string | null;
  readonly outcome: string | null;
  readonly ended_at: Date | null;
}

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

async function fn(
  app: FastifyInstance,
  name: string,
  callId: string,
  args: unknown,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name,
    args,
    call: retellCall(callId, agentA, { retell_llm_dynamic_variables: undefined }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
}

async function quoted(app: FastifyInstance, callId: string, quantity = 1): Promise<string> {
  const res = await fn(app, 'quote_order', callId, {
    order_type: 'pickup',
    items: [{ item_id: itemA.itemId, variant_id: itemA.variantId, quantity }],
    contact_name: NAME,
  });
  const id: unknown = Reflect.get(Object(Reflect.get(Object(res.json()), 'result')), 'quote_id');
  if (typeof id !== 'string') throw new Error('Antwort ohne Angebotsnummer');
  return id;
}

async function ordered(app: FastifyInstance, callId: string, quoteId: string): Promise<void> {
  const res = await fn(app, 'create_order', callId, { quote_id: quoteId });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
}

async function started(app: FastifyInstance, callId: string): Promise<void> {
  const raw = JSON.stringify({ event: 'call_started', call: retellCall(callId, agentA) });
  expect((await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS })).statusCode).toBe(204);
}

async function ended(
  app: FastifyInstance,
  callId: string,
  reason = 'user_hangup',
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    event: 'call_ended',
    call: retellCall(callId, agentA, {
      end_timestamp: END_MS,
      duration_ms: END_MS - START_MS,
      disconnection_reason: reason,
    }),
  });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
}

async function callRow(callId: string): Promise<CallRow | undefined> {
  return runAsTenant(migrator, tenantA, async () => {
    const res = await migrator.query<CallRow>(
      `select order_id::text as order_id, outcome, ended_at from voice_calls where provider_call_id = $1`,
      [callId],
    );
    return res.rows[0];
  });
}

async function orderIdOf(quoteId: string): Promise<string | undefined> {
  return runAsTenant(migrator, tenantA, async () => {
    const res = await migrator.query<{ id: string }>(
      `select id::text as id from orders where idempotency_key = $1`,
      [`quote:${quoteId}`],
    );
    return res.rows[0]?.id;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Ergebnis (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  await seedIntakeTablet(migrator, tenantA);
  itemA = await seedOrderableItem(
    migrator,
    tenantA,
    (await seedMenuTree(migrator, tenantA)).categoryId,
    { name: 'Pizza Ergebnis (erfunden)', priceCents: 990 },
  );
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/events — the outcome of a call without an order', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('a call with a quote but no order ends as no_order', async () => {
    const callId = fakeProviderId('call_outcome_quote');
    await quoted(app, callId);
    expect((await ended(app, callId)).statusCode).toBe(204);
    expect(await callRow(callId)).toMatchObject({ outcome: 'no_order', order_id: null });
  });

  it('a call without any function call ends as no_order', async () => {
    const callId = fakeProviderId('call_outcome_empty');
    await started(app, callId);
    expect((await ended(app, callId)).statusCode).toBe(204);
    expect(await callRow(callId)).toMatchObject({ outcome: 'no_order', order_id: null });
  });

  it('an end that arrives before any other event ends as no_order', async () => {
    const callId = fakeProviderId('call_outcome_end_first');
    expect((await ended(app, callId)).statusCode).toBe(204);
    expect(await callRow(callId)).toMatchObject({ outcome: 'no_order', order_id: null });
  });
});

describe('POST /api/voice/retell/events — the outcome of a call with an order', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    'user_hangup',
    'agent_hangup',
    'call_transfer',
    'inactivity',
    'error_llm_websocket_open',
  ])('an end with the reason %s answers 204 and keeps ordered and the order', async (reason) => {
    const callId = fakeProviderId('call_outcome_ordered');
    const quoteId = await quoted(app, callId);
    await ordered(app, callId, quoteId);
    const orderId = await orderIdOf(quoteId);
    expect(orderId).toBeDefined();

    const res = await ended(app, callId, reason);

    expect(res.statusCode).toBe(204);
    expect(await callRow(callId)).toMatchObject({
      outcome: 'ordered',
      order_id: orderId,
      ended_at: new Date(END_MS),
    });
  });

  it('a second end after an order answers 204 and changes nothing', async () => {
    const callId = fakeProviderId('call_outcome_twice');
    const quoteId = await quoted(app, callId);
    await ordered(app, callId, quoteId);
    const orderId = await orderIdOf(quoteId);
    expect((await ended(app, callId)).statusCode).toBe(204);

    expect((await ended(app, callId, 'call_transfer')).statusCode).toBe(204);

    expect(await callRow(callId)).toMatchObject({ outcome: 'ordered', order_id: orderId });
  });
});

describe('voice_calls.order_id is never moved or cleared', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('a retry writes the same order; a second quote answers already_ordered and leaves the first order at the call', async () => {
    const callId = fakeProviderId('call_link_kept');
    const first = await quoted(app, callId, 1);
    await ordered(app, callId, first);
    const orderId = await orderIdOf(first);
    expect(orderId).toBeDefined();

    await ordered(app, callId, first);
    expect(await callRow(callId)).toMatchObject({ outcome: 'ordered', order_id: orderId });

    const second = await quoted(app, callId, 2);
    const res = await fn(app, 'create_order', callId, { quote_id: second });
    expect(res.json()).toMatchObject({
      result: { outcome: 'already_ordered', next_step: 'hand_to_human' },
    });
    expect(await orderIdOf(second)).toBeUndefined();
    expect(await callRow(callId)).toMatchObject({ outcome: 'ordered', order_id: orderId });

    expect((await ended(app, callId)).statusCode).toBe(204);
    expect(await callRow(callId)).toMatchObject({ outcome: 'ordered', order_id: orderId });
  });
});

describe('POST /api/voice/retell/events — call_ended waits at most 2 s for a held call', () => {
  it('answers 503 busy before a lock wait of 3 s runs out', async () => {
    const app = buildVoiceApp();
    const callId = fakeProviderId('call_end_two_s');
    await quoted(app, callId);
    const holder = await connectMigrator();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantA]);
      await holder.query(`select id from voice_calls where provider_call_id = $1 for update`, [
        callId,
      ]);

      const held = { migrator, holder, tenantId: tenantA, providerCallId: callId };
      const res = await answerBeforeLockWaitOf(LOCK_WAIT_LIMIT_MS, held, () => ended(app, callId));

      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: 'busy' });
    } finally {
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
      await app.close();
    }
  }, 30_000);
});

describe('POST /api/voice/retell/events — a call that ends with a valid quote but no order is reported', () => {
  const LOST = 'server.voice_quote_lost';

  function reportingApp(): {
    readonly app: FastifyInstance;
    readonly reports: ErrorReport[];
    readonly lines: string[];
  } {
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const app = buildVoiceApp({
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    return { app, reports, lines };
  }

  it('reports each such end once, with ids and a fixed reason only, not throttled', async () => {
    const { app, reports, lines } = reportingApp();
    const first = fakeProviderId('call_lost_one');
    const calls = [first, fakeProviderId('call_lost_two')];
    try {
      for (const callId of calls) {
        await quoted(app, callId);
        expect((await ended(app, callId)).statusCode).toBe(204);
      }
      // Ein zweites Ende desselben Anrufs meldet nichts mehr.
      expect((await ended(app, first)).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    const lost = reports.filter((report) => report.kind === LOST);
    expect(lost.map((report) => report.tenant_id)).toEqual([tenantA, tenantA]);
    for (const report of lost) expect(report.error_type).toBe('quote_lost');
    expect(JSON.stringify(reports)).not.toContain(NAME);
    const logged = logEntries(lines).filter((entry) => entry['event'] === 'voice.quote_lost');
    expect(logged.map((entry) => entry['call_id'])).toEqual(calls);
    expect(lines.join('\n')).not.toContain(NAME);
  });

  it('reports nothing for a call with an order and a call without a quote', async () => {
    const { app, reports } = reportingApp();
    try {
      const withOrder = fakeProviderId('call_lost_ordered');
      await ordered(app, withOrder, await quoted(app, withOrder));
      expect((await ended(app, withOrder)).statusCode).toBe(204);

      const empty = fakeProviderId('call_lost_empty');
      await started(app, empty);
      expect((await ended(app, empty)).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(reports.filter((report) => report.kind === LOST)).toEqual([]);
  });

  it('reports nothing when the only quote of the call was already superseded', async () => {
    const { app, reports } = reportingApp();
    try {
      const callId = fakeProviderId('call_lost_superseded');
      await quoted(app, callId);
      // Ungueltige Argumente bei `quote_order`: Der Gast hat seine Bestellung geaendert, das Angebot gilt nicht mehr.
      const changed = await fn(app, 'quote_order', callId, { order_type: 'pickup', items: [] });
      expect(changed.json()).toMatchObject({ ok: false, error: 'invalid_arguments' });
      expect((await ended(app, callId)).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(reports.filter((report) => report.kind === LOST)).toEqual([]);
  });
});
