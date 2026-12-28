// Kurzes Sperr-Limit nur fuer diese Datei, BEVOR das erste withTenant den (lazy) Pool erzeugt: Wartet das Ende eines
// Anrufs auf eine gehaltene Sperre, scheitert es nach 400 ms statt nach dem Standard von 5 s.
process.env['FLOVU_LOCK_TIMEOUT_MS'] = '400';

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
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import { phoneForms, withoutClock } from './helpers/log-capture.js';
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

// Ende eines Anrufs (ADR 0070, Loeschweg): `call_ended` verwirft die Angebote genau dieses Anrufs in derselben
// Transaktion, in der es das Ende festhaelt; die Angebote anderer Anrufe und anderer Restaurants bleiben. Ein zweites
// Ende und ein Ende ohne Angebote sind 204. Danach legt `quote_order` nichts mehr ab. Haelt gerade jemand das
// Gespraech, antwortet der Server 503 `busy`, damit Retell das Ende erneut schickt, und aendert nichts. Eine fremde
// Anruf-ID ist 404 und loescht nichts. Die Logzeile nennt nur Kennungen und die Zahl der verworfenen Angebote.
// Selbst signierte Ereignisse, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const END_MS = START_MS + 120_000;

const NAME = 'Testkund';
const CALLER = '+493023125403';
const CALLER_SPOKEN = '+49 30 23125 403';

// Was eine Logzeile des Anruf-Endes tragen darf: pino, Fastify und Kennungen, Dauer, Ergebnis und die Zahl.
const LOG_KEYS = new Set([
  'level',
  'time',
  'pid',
  'hostname',
  'reqId',
  'msg',
  'event',
  'tenant_id',
  'call_id',
  'ms',
  'result',
  'discarded',
  // Grund des Endes, nur als fester Code.
  'end_code',
]);

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
let agentA: string;
let agentB: string;
let itemA: OrderableItem;
let itemB: OrderableItem;

interface CallRow {
  readonly id: string;
  readonly started_at: Date | null;
  readonly ended_at: Date | null;
}

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

function pickupArgs(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
    contact_name: NAME,
  };
}

async function quote(
  app: FastifyInstance,
  callId: string,
  agentId: string = agentA,
  item: OrderableItem = itemA,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name: 'quote_order',
    args: pickupArgs(item),
    call: retellCall(callId, agentId, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
    }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
}

async function ended(
  app: FastifyInstance,
  callId: string,
  agentId: string = agentA,
  startMs: number = START_MS,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    event: 'call_ended',
    call: retellCall(callId, agentId, {
      start_timestamp: startMs,
      end_timestamp: END_MS,
      duration_ms: END_MS - startMs,
      disconnection_reason: 'user_hangup',
    }),
  });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
}

async function started(app: FastifyInstance, callId: string, agentId: string = agentA) {
  const raw = JSON.stringify({ event: 'call_started', call: retellCall(callId, agentId) });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
}

async function callRow(tenantId: string, callId: string): Promise<CallRow | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<CallRow>(
      `select id::text as id, started_at, ended_at from voice_calls where provider_call_id = $1`,
      [callId],
    );
    return res.rows[0];
  });
}

async function quoteCount(tenantId: string, callId: string): Promise<number> {
  const call = await callRow(tenantId, callId);
  if (call === undefined) return 0;
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from order_quotes where conversation_ref = $1`,
      [call.id],
    );
    return res.rows[0]?.n ?? -1;
  });
}

// Ein Angebot fuer den Anruf ablegen; scheitert laut, wenn keins entsteht.
async function quoted(
  app: FastifyInstance,
  callId: string,
  agentId: string = agentA,
  item: OrderableItem = itemA,
): Promise<void> {
  const res = await quote(app, callId, agentId, item);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'ok' } });
  expect(await quoteCount(agentId === agentB ? tenantB : tenantA, callId)).toBe(1);
}

function expectNoContent(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(204);
  expect(res.rawPayload.length).toBe(0);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Ende A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Ende B (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  await seedIntakeTablet(migrator, tenantA);
  await seedAlwaysOpen(migrator, tenantB);
  await seedIntakeTablet(migrator, tenantB);
  itemA = await seedOrderableItem(
    migrator,
    tenantA,
    (await seedMenuTree(migrator, tenantA)).categoryId,
    {
      name: 'Pizza Ende A (erfunden)',
      priceCents: 990,
    },
  );
  itemB = await seedOrderableItem(
    migrator,
    tenantB,
    (await seedMenuTree(migrator, tenantB)).categoryId,
    {
      name: 'Pizza Ende B (erfunden)',
      priceCents: 990,
    },
  );
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/events — call_ended discards the quotes of the call', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('deletes the quotes of this call; those of another call and of restaurant B stay', async () => {
    const call = fakeProviderId('call_end');
    const otherCall = fakeProviderId('call_end_other');
    const callOfB = fakeProviderId('call_end_b');
    await quoted(app, call);
    await quoted(app, otherCall);
    await quoted(app, callOfB, agentB, itemB);

    expectNoContent(await ended(app, call));

    expect(await quoteCount(tenantA, call)).toBe(0);
    expect(await quoteCount(tenantA, otherCall)).toBe(1);
    expect(await quoteCount(tenantB, callOfB)).toBe(1);
    expect((await callRow(tenantA, call))?.ended_at).toEqual(new Date(END_MS));
  });

  it('a second call_ended answers 204 and leaves no quote', async () => {
    const call = fakeProviderId('call_end_twice');
    await quoted(app, call);
    expectNoContent(await ended(app, call));
    expectNoContent(await ended(app, call));
    expect(await quoteCount(tenantA, call)).toBe(0);
  });

  it('call_ended without quotes answers 204', async () => {
    const call = fakeProviderId('call_end_empty');
    expectNoContent(await started(app, call));
    expectNoContent(await ended(app, call));
    expect((await callRow(tenantA, call))?.ended_at).toEqual(new Date(END_MS));
  });

  it('quote_order after call_ended hands over to a human and files nothing', async () => {
    const call = fakeProviderId('call_end_late');
    await quoted(app, call);
    expectNoContent(await ended(app, call));

    const late = await quote(app, call);
    expect(late.statusCode).toBe(200);
    expect(late.json()).toMatchObject({ next_step: 'hand_to_human' });
    expect(await quoteCount(tenantA, call)).toBe(0);
  });

  it('a call id of A ended by the agent of B is 404 and deletes nothing', async () => {
    const call = fakeProviderId('call_end_foreign');
    await quoted(app, call);

    const res = await ended(app, call, agentB);

    expect(res.statusCode).toBe(404);
    expect(await quoteCount(tenantA, call)).toBe(1);
    expect((await callRow(tenantA, call))?.ended_at).toBeNull();
  });

  it('quote_order and call_ended at the same time leave no quote', async () => {
    const call = fakeProviderId('call_end_race');
    expectNoContent(await started(app, call));

    const [quoteRes, endRes] = await Promise.all([quote(app, call), ended(app, call)]);

    expect(quoteRes.statusCode).toBe(200);
    expect(endRes.statusCode).toBe(204);
    // Ein Angebot entstand vor dem Ende und wurde mit ihm verworfen, oder der Server uebergab, weil das Ende zuerst kam.
    const answer: unknown = quoteRes.json();
    const savedId: unknown = Reflect.get(Object(Reflect.get(Object(answer), 'result')), 'quote_id');
    const handedOver = Reflect.get(Object(answer), 'next_step') === 'hand_to_human';
    expect(typeof savedId === 'string' || handedOver).toBe(true);
    expect(await quoteCount(tenantA, call)).toBe(0);
  });
});

// Ein Funktionsaufruf legte die Zeile des Anrufs ohne Beginn an, und `call_started` ging verloren: Das Ende bringt die
// Startzeit selbst mit und traegt sie nach. Eine schon gesetzte Startzeit bleibt.
describe('POST /api/voice/retell/events — call_ended and the start of the call', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('sets the start from its payload when a function call created the row without one', async () => {
    const call = fakeProviderId('call_end_start');
    await quoted(app, call);
    expect((await callRow(tenantA, call))?.started_at).toBeNull();

    expectNoContent(await ended(app, call));

    expect(await callRow(tenantA, call)).toMatchObject({
      started_at: new Date(START_MS),
      ended_at: new Date(END_MS),
    });
  });

  it('never overwrites a start that is already set', async () => {
    const call = fakeProviderId('call_end_start_kept');
    expectNoContent(await started(app, call));
    expect((await callRow(tenantA, call))?.started_at).toEqual(new Date(START_MS));

    expectNoContent(await ended(app, call, agentA, START_MS + 30_000));

    expect(await callRow(tenantA, call)).toMatchObject({
      started_at: new Date(START_MS),
      ended_at: new Date(END_MS),
    });
  });
});

describe('POST /api/voice/retell/events — call_ended while the conversation is held', () => {
  it('answers 503 busy and changes nothing; once free, 204 and the quotes are gone', async () => {
    const app = buildVoiceApp();
    const call = fakeProviderId('call_end_busy');
    const holder = await connectMigrator();
    try {
      await quoted(app, call);
      const row = await callRow(tenantA, call);
      if (row === undefined) throw new Error('Anruf fehlt');

      // Der Halter sperrt die Zeile des Anrufs und das Gespraech, wie es ein laufendes Ablegen taete.
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantA]);
      await holder.query(`select id from voice_calls where id = $1 for update`, [row.id]);
      await holder.query(
        `select pg_advisory_xact_lock(hashtextextended(
           'order_quote:' || current_setting('app.tenant_id')::uuid::text || ':' || $1::uuid::text, 0))`,
        [row.id],
      );

      const busy = await ended(app, call);
      expect(busy.statusCode).toBe(503);
      expect(busy.json()).toEqual({ error: 'busy' });

      await holder.query('rollback');
      expect((await callRow(tenantA, call))?.ended_at).toBeNull();
      expect(await quoteCount(tenantA, call)).toBe(1);

      expectNoContent(await ended(app, call));
      expect((await callRow(tenantA, call))?.ended_at).toEqual(new Date(END_MS));
      expect(await quoteCount(tenantA, call)).toBe(0);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/events — the log line of call_ended', () => {
  it('names only ids and the number of discarded quotes', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const call = fakeProviderId('call_end_log');
    try {
      await quoted(app, call);
      expectNoContent(await ended(app, call));
    } finally {
      await app.close();
    }

    const endLines = logEntries(lines).filter((entry) => entry['event'] === 'voice.call_ended');
    expect(endLines).toEqual([expect.objectContaining({ call_id: call, discarded: 1 })]);
    for (const key of Object.keys(endLines[0] ?? {})) expect([...LOG_KEYS], key).toContain(key);

    const log = withoutClock(lines.join('\n'));
    for (const secret of [NAME, ...phoneForms(CALLER_SPOKEN), CALLER.slice(3)]) {
      expect(log, secret).not.toContain(secret);
    }
  });
});
