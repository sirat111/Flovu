// Die allgemeine Sperrfrist bleibt hier lang, BEVOR das erste withTenant den (lazy) Pool erzeugt: Eine gesperrte
// Anruf-Zeile beim Anlegen muss mit der eigenen, kurzen Sperrfrist des Anlegens scheitern, nicht mit dieser. Sie liegt
// ueber der Frist von `create_order` (6 s): Fehlte die kurze Sperrfrist, liefe zuerst diese Frist ab.
process.env['FLOVU_LOCK_TIMEOUT_MS'] = '20000';

import { resolveVoiceAgent } from '@fluvo/db';
import { tenantCheckPort, type OrderCheckPort } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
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
import { sleepUntilAborted, type VoiceOptions } from '../src/routes/voice-retell.js';
import { parseServerEnv } from '../src/server-env.js';
import { voiceInputsOf } from '../src/voice-env.js';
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
import { searchableFor } from './helpers/control-values.js';

// Frist je Funktion (ADR 0070 Punkt 4, Studio K12, K17): `create_order` hat 6 s ab Eingang, die Pruef-Funktionen und
// `quote_order` 2 s. Verpasst `create_order` seine Frist oder findet es die Anruf-Zeile gesperrt (55P03), antwortet der
// Server 503 — nie „an einen Menschen uebergeben" und nie „nicht angelegt": Retell wiederholt, und die Wiederholung
// findet die Bestellung ueber die Nummer des Angebots. Beim Anlegen wartet der Server je Wartestelle hoechstens 800 ms.
// Jedes 503 beim Anlegen geht an den Meldeweg, gedrosselt je Fenster und Restaurant, ohne Personendaten. Nach Ablauf
// seiner Frist schreibt `quote_order` kein Angebot mehr fest. Die Frist reicht der Test ueber `sleep` herein: Sie
// endet sofort oder nie, ohne Uhr und ohne Wartezeit. Selbst signierte Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const NAME = 'Testkund';
const CALLER = '+493023125451';
const UNAVAILABLE = 'server.voice_order_unavailable';
const CREATE_DEADLINE_MS = 6_000;
const CHECK_DEADLINE_MS = 2_000;

let migrator: DbClient;

interface Shop {
  readonly tenantId: string;
  readonly agentId: string;
  readonly item: OrderableItem;
}

let shopA: Shop;
let shopB: Shop;
// Ein Test-Restaurant (`tenants.is_test`): Nur fuer es gilt eine Frist aus der Umgebung.
let shopTest: Shop;

function buildVoiceApp(
  overrides: Partial<BuildAppOptions> = {},
  voice: Partial<VoiceOptions> = {},
): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: {
      retellApiKeys: RETELL_KEYS,
      retellSourceIps: RETELL_SOURCE_IPS,
      // Die Dauer seit Eingang bleibt 0: Jede Frist, die der Server ab Eingang rechnet, kommt ungekuerzt bei `sleep` an.
      elapsedMs: () => 0,
      ...voice,
    },
    ...overrides,
  });
}

// Eine Frist, die sofort endet, wenn sie hoechstens `limitMs` lang ist, und sonst nie.
function endingAtMost(limitMs: number): (ms: number, signal: AbortSignal) => Promise<void> {
  return (ms) => (ms <= limitMs ? Promise.resolve() : new Promise<void>(() => undefined));
}

// Eine Frist, die nie endet.
const neverEnding = (): Promise<void> => new Promise<void>(() => undefined);

// Eine Frist, die der Test ablaufen laesst, sobald die Arbeit an der Stelle ist, die er pruefen will.
function manualDeadline(): {
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  expire(): void;
} {
  const pending: Array<() => void> = [];
  return {
    sleep: () =>
      new Promise<void>((resolve) => {
        pending.push(resolve);
      }),
    expire: () => {
      for (const resolve of pending.splice(0)) resolve();
    },
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function pickupArgs(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
    contact_name: NAME,
  };
}

async function fn(
  app: FastifyInstance,
  name: string,
  callId: string,
  args: unknown,
  shop: Shop = shopA,
  ts: number = TS,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name,
    args,
    call: retellCall(callId, shop.agentId, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
    }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts });
}

async function quoted(
  app: FastifyInstance,
  callId: string,
  shop: Shop = shopA,
  ts: number = TS,
): Promise<string> {
  const res = await fn(app, 'quote_order', callId, pickupArgs(shop.item), shop, ts);
  expect(res.statusCode).toBe(200);
  const id: unknown = Reflect.get(Object(Reflect.get(Object(res.json()), 'result')), 'quote_id');
  if (typeof id !== 'string') throw new Error('Antwort ohne Angebotsnummer');
  return id;
}

function order(
  app: FastifyInstance,
  callId: string,
  quoteId: string,
  shop: Shop = shopA,
  ts: number = TS,
): Promise<LightMyRequestResponse> {
  return fn(app, 'create_order', callId, { quote_id: quoteId }, shop, ts);
}

async function started(app: FastifyInstance, callId: string, shop: Shop = shopA) {
  const raw = JSON.stringify({ event: 'call_started', call: retellCall(callId, shop.agentId) });
  const res = await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
  expect(res.statusCode).toBe(204);
}

function expectOrdered(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({
    ok: true,
    tool: 'create_order',
    result: { outcome: 'ordered', next_step: 'proceed' },
  });
}

// 503 und nichts, was die KI als Uebergabe oder als „nicht angelegt" lesen koennte.
function expectUnavailable(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(503);
  const text = res.body;
  expect(text).not.toContain('hand_to_human');
  expect(text).not.toContain('say');
  expect(text).not.toMatch(/nicht angelegt/i);
}

async function ordersWithKey(tenantId: string, quoteId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from orders where lower(idempotency_key) = $1`,
      [`quote:${quoteId.toLowerCase()}`],
    );
    return res.rows[0]?.n ?? -1;
  });
}

async function quotesOfCall(tenantId: string, callId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from order_quotes q
         join voice_calls c on c.id = q.conversation_ref and c.tenant_id = q.tenant_id
        where c.provider_call_id = $1`,
      [callId],
    );
    return res.rows[0]?.n ?? -1;
  });
}

// Haelt die Zeile des Anrufs gesperrt, wie es ein anderer laufender Aufruf taete, bis `release`.
async function hold(
  tenantId: string,
  callId: string,
): Promise<{ readonly release: () => Promise<void> }> {
  const holder = await connectMigrator();
  await holder.query('begin');
  await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
  await holder.query(`select id from voice_calls where provider_call_id = $1 for update`, [callId]);
  return {
    release: async () => {
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
    },
  };
}

async function seedShop(label: string): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name: `Test-Pizzeria Frist ${label} (erfunden)` }))
    .id;
  await seedAlwaysOpen(migrator, tenantId);
  const item = await seedOrderableItem(
    migrator,
    tenantId,
    (await seedMenuTree(migrator, tenantId)).categoryId,
    { name: `Pizza Frist ${label} (erfunden)`, priceCents: 990 },
  );
  return { tenantId, agentId: (await seedVoiceAgent(migrator, tenantId)).providerAgentId, item };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  shopA = await seedShop('A');
  shopB = await seedShop('B');
  shopTest = await seedShop('Test');
  await runAsTenant(migrator, shopTest.tenantId, () =>
    migrator.query('update tenants set is_test = true where id = $1', [shopTest.tenantId]),
  );
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — the deadline of create_order is 6 s', () => {
  it('a deadline that would end every wait under 6 s does not stop create_order', async () => {
    const setup = buildVoiceApp();
    const app = buildVoiceApp({}, { sleep: endingAtMost(CREATE_DEADLINE_MS - 1) });
    try {
      const callId = fakeProviderId('call_deadline_six');
      const quoteId = await quoted(setup, callId);

      expectOrdered(await order(app, callId, quoteId));
      expect(await ordersWithKey(shopA.tenantId, quoteId)).toBe(1);
    } finally {
      await setup.close();
      await app.close();
    }
  });

  it('after 6 s create_order answers 503, never a hand-over', async () => {
    const setup = buildVoiceApp();
    const app = buildVoiceApp({}, { sleep: endingAtMost(CREATE_DEADLINE_MS) });
    try {
      const callId = fakeProviderId('call_deadline_over');
      const quoteId = await quoted(setup, callId);

      expectUnavailable(await order(app, callId, quoteId));
    } finally {
      await setup.close();
      await app.close();
    }
  });

  it('a create_order that misses its deadline during the work answers 503; the retry finds the one order', async () => {
    const setup = buildVoiceApp();
    const deadline = manualDeadline();
    const app = buildVoiceApp(
      {},
      {
        sleep: deadline.sleep,
        resolveAgent: async (provider, agentId) => {
          deadline.expire();
          await settle();
          return resolveVoiceAgent(provider, agentId);
        },
      },
    );
    try {
      const callId = fakeProviderId('call_deadline_retry');
      const quoteId = await quoted(setup, callId);

      expectUnavailable(await order(app, callId, quoteId));

      const retry = await order(setup, callId, quoteId);
      expectOrdered(retry);
      expect(await ordersWithKey(shopA.tenantId, quoteId)).toBe(1);
    } finally {
      await setup.close();
      await app.close();
    }
  });
});

// Wie beim Start: Frist aus der Umgebung (`FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`) ueber `voiceInputsOf` an die Route.
// Sie gilt nur fuer ein Test-Restaurant (`tenants.is_test`), gelesen in der Transaktion des Anlegens; jedes andere
// Restaurant behaelt die Frist von 6 s, auch wenn die Variable versehentlich im Betrieb gesetzt ist.
describe('POST /api/voice/retell/functions — the deadline of create_order from the environment', () => {
  const SHORT_MS = 1;

  function appWithEnv(
    env: NodeJS.ProcessEnv,
    overrides: Partial<BuildAppOptions> = {},
    voice: Partial<VoiceOptions> = {},
  ): FastifyInstance {
    const inputs = voiceInputsOf(
      { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
      parseServerEnv(env),
    );
    return buildVoiceApp(overrides, { ...inputs, sleep: endingAtMost(SHORT_MS), ...voice });
  }

  function unavailableLines(lines: readonly string[], callId: string) {
    return logEntries(lines).filter(
      (entry) => entry['event'] === 'voice.order_unavailable' && entry['call_id'] === callId,
    );
  }

  it('a short deadline set in the environment answers 503 for a test restaurant; a real one orders normally', async () => {
    const setup = buildVoiceApp();
    const lines: string[] = [];
    // Das Anlegen laeuft nach dem 503 im Hintergrund zu Ende und haelt bis dahin die Zeile des Anrufs gesperrt. Die
    // Wiederholung wartet darauf, sonst liefe sie womoeglich in die Sperrfrist statt auf die Bestellung.
    const finished: Promise<unknown>[] = [];
    const app = appWithEnv(
      { FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS: String(SHORT_MS) },
      { log: collectingLog(lines) },
      {
        checkPortFor: (tenantId, hooks): OrderCheckPort => {
          const real = tenantCheckPort(tenantId, hooks);
          return {
            ...real,
            createOrder: (...args: Parameters<OrderCheckPort['createOrder']>) => {
              const running = real.createOrder(...args);
              finished.push(running.catch(() => undefined));
              return running;
            },
          };
        },
      },
    );
    try {
      const testCall = fakeProviderId('call_deadline_env_test');
      const testQuote = await quoted(setup, testCall, shopTest);
      const realCall = fakeProviderId('call_deadline_env_real');
      const realQuote = await quoted(setup, realCall, shopA);

      expectUnavailable(await order(app, testCall, testQuote, shopTest));
      expectOrdered(await order(app, realCall, realQuote, shopA));

      expect(await ordersWithKey(shopA.tenantId, realQuote)).toBe(1);
      expect(unavailableLines(lines, realCall)).toEqual([]);
      const [line] = unavailableLines(lines, testCall);
      expect(line).toMatchObject({
        tenant_id: shopTest.tenantId,
        reason: 'deadline',
        deadline_ms: SHORT_MS,
      });

      // Die Wiederholung ohne kurze Frist findet die eine Bestellung oder legt sie an.
      expect(finished).toHaveLength(2);
      await Promise.all(finished);
      expectOrdered(await order(setup, testCall, testQuote, shopTest));
      expect(await ordersWithKey(shopTest.tenantId, testQuote)).toBe(1);
    } finally {
      await setup.close();
      await app.close();
    }
  });

  it('without the variable a test restaurant keeps the deadline of 6 s', async () => {
    const setup = buildVoiceApp();
    const app = appWithEnv({});
    try {
      const callId = fakeProviderId('call_deadline_env_default');
      const quoteId = await quoted(setup, callId, shopTest);

      expectOrdered(await order(app, callId, quoteId, shopTest));
    } finally {
      await setup.close();
      await app.close();
    }
  });

  // Ohne gelesene Marke gilt die Frist von 6 s, nie die kurze: Scheitert das Anlegen, bevor die Marke gelesen ist,
  // endet der Aufruf als Fehler (`failed`), nicht als abgelaufene Frist.
  it('a test restaurant whose mark was not read keeps the deadline of 6 s', async () => {
    const setup = buildVoiceApp();
    const lines: string[] = [];
    const app = appWithEnv(
      { FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS: String(SHORT_MS) },
      { log: collectingLog(lines) },
      {
        checkPortFor: (tenantId): OrderCheckPort => ({
          ...tenantCheckPort(tenantId),
          createOrder: async () => {
            await settle();
            throw new Error('Testfall: Anlegen scheitert vor der Marke');
          },
        }),
      },
    );
    try {
      const callId = fakeProviderId('call_deadline_env_unread');
      const quoteId = await quoted(setup, callId, shopTest);

      expectUnavailable(await order(app, callId, quoteId, shopTest));
      expect(unavailableLines(lines, callId).map((entry) => entry['reason'])).toEqual(['failed']);
    } finally {
      await setup.close();
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — the checks and quote_order keep 2 s', () => {
  it.each([
    ['check_menu_item', { query: 'Pizza Frist A (erfunden)' }],
    ['get_opening_state', {}],
    ['quote_order', null],
  ] as const)('%s is handed over once 2 s have passed', async (name, args) => {
    const app = buildVoiceApp({}, { sleep: endingAtMost(CHECK_DEADLINE_MS) });
    try {
      const res = await fn(app, name, fakeProviderId('call_two_s'), args ?? pickupArgs(shopA.item));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: false, tool: name, next_step: 'hand_to_human' });
    } finally {
      await app.close();
    }
  });

  it.each([
    ['check_menu_item', { query: 'Pizza Frist A (erfunden)' }],
    ['get_opening_state', {}],
    ['quote_order', null],
  ] as const)('%s answers normally while less than 2 s have passed', async (name, args) => {
    const app = buildVoiceApp({}, { sleep: endingAtMost(CHECK_DEADLINE_MS - 1) });
    try {
      const res = await fn(app, name, fakeProviderId('call_two_s'), args ?? pickupArgs(shopA.item));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true, tool: name });
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — quote_order after its deadline', () => {
  it('saves no quote once the deadline has passed, even though its work goes on', async () => {
    const deadline = manualDeadline();
    let workDone: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      workDone = resolve;
    });
    const app = buildVoiceApp(
      {},
      {
        sleep: deadline.sleep,
        checkPortFor: (tenantId): OrderCheckPort => {
          const real = tenantCheckPort(tenantId);
          return {
            ...real,
            saveQuote: async (...args: Parameters<OrderCheckPort['saveQuote']>) => {
              deadline.expire();
              await settle();
              try {
                return await real.saveQuote(...args);
              } finally {
                workDone();
              }
            },
          };
        },
      },
    );
    try {
      const callId = fakeProviderId('call_quote_late');
      await started(app, callId);

      const res = await fn(app, 'quote_order', callId, pickupArgs(shopA.item));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ next_step: 'hand_to_human' });
      await done;

      expect(await quotesOfCall(shopA.tenantId, callId)).toBe(0);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — create_order on a locked call row', () => {
  // Die Frist von `create_order` laeuft hier echt (6 s ab Eingang). Kommt das 503 als belegter Anruf und nicht als
  // Fristablauf, endete das Warten an der eigenen Sperrfrist des Anlegens: Die allgemeine liegt ueber der Frist.
  it('answers 503 with its own short lock wait, never a hand-over; once free, the retry creates one order', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) }, { sleep: sleepUntilAborted });
    const callId = fakeProviderId('call_order_locked');
    const quoteId = await quoted(app, callId);
    const held = await hold(shopA.tenantId, callId);
    try {
      const res = await order(app, callId, quoteId);

      expectUnavailable(res);
      const unavailable = logEntries(lines).filter(
        (entry) => entry['event'] === 'voice.order_unavailable' && entry['call_id'] === callId,
      );
      expect(unavailable.map((entry) => entry['reason'])).toEqual(['call_busy']);
      expect(await ordersWithKey(shopA.tenantId, quoteId)).toBe(0);
    } finally {
      await held.release();
    }
    try {
      const first = await order(app, callId, quoteId);
      expectOrdered(first);
      const again = await order(app, callId, quoteId);
      expect(again.json()).toEqual(first.json());
      expect(await ordersWithKey(shopA.tenantId, quoteId)).toBe(1);
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe('POST /api/voice/retell/functions — a 503 of create_order reaches the report path', () => {
  const WINDOW_MS = 60_000;

  it('once per window and restaurant, with ids and a fixed reason only; the log line counts the suppressed', async () => {
    const clock = movableClock(T0);
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp(
      {
        deps: clock.deps,
        log: collectingLog(lines),
        errorReporter: () => ({ report: (report) => void reports.push(report) }),
      },
      { sleep: neverEnding },
    );
    const steps: ReadonlyArray<{ readonly shop: Shop; readonly later?: true }> = [
      { shop: shopA },
      { shop: shopB },
      { shop: shopA },
      { shop: shopA, later: true },
    ];
    try {
      for (const step of steps) {
        if (step.later) clock.advance(WINDOW_MS);
        const ts = step.later ? TS + WINDOW_MS : TS;
        const callId = fakeProviderId('call_order_report');
        const quoteId = await quoted(app, callId, step.shop, ts);
        const held = await hold(step.shop.tenantId, callId);
        try {
          expectUnavailable(await order(app, callId, quoteId, step.shop, ts));
        } finally {
          await held.release();
        }
      }
    } finally {
      await app.close();
    }
    const unavailable = reports.filter((report) => report.kind === UNAVAILABLE);
    expect(unavailable.map((report) => report.tenant_id)).toEqual([
      shopA.tenantId,
      shopB.tenantId,
      shopA.tenantId,
    ]);
    expect(unavailable.map((report) => report.route)).toEqual([
      RETELL_FUNCTIONS_URL,
      RETELL_FUNCTIONS_URL,
      RETELL_FUNCTIONS_URL,
    ]);
    for (const report of unavailable) expect(report.error_type).toMatch(/^[a-z_]+$/);
    const text = JSON.stringify(reports);
    expect(searchableFor(text, '23125')).not.toContain('23125');
    expect(text).not.toContain(NAME);

    const counted = logEntries(lines)
      .filter((entry) => entry['tenant_id'] === shopA.tenantId && 'suppressed' in entry)
      .map((entry) => entry['suppressed']);
    expect(counted.at(-1)).toBe(1);
    const log = lines.join('\n');
    expect(log).not.toContain(NAME);
    expect(searchableFor(log, '23125')).not.toContain('23125');
  }, 60_000);
});
