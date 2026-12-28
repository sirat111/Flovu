import { closeBusinessDay, setMenuItemAvailability, updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { tenantCheckPort } from '@fluvo/module-voice';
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
import { OrderCheckAnswerSchema, type NextStep } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { VoiceOptions } from '../src/routes/voice-retell.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  RETELL_EVENTS_URL,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Die HTTP-Antworten von `create_order`, wie die Vorlage bei Retell sie liest. Retell wiederholt einen Aufruf bei
// jedem Fehler — Netz, Zeitueberschreitung, 4xx, 5xx —, sobald das Werkzeug eine Wiederholung hat (ADR 0070 Punkt 4).
// Darum ist jede fachliche Antwort 200 mit einem JSON-Objekt, das die Vorlage lesen kann: `ok`, der naechste Schritt
// (bei `ok: true` in `result.next_step`, sonst oben) und `say`, nach einer Preisaenderung dazu `result.quote_id` und
// `summary`. Eine Antwort ausser 200 hiesse fuer Retell „noch einmal“, und die KI stuende bis dahin ohne Satz da.
// Nur ein unklarer Ausgang ist 503 — Frist abgelaufen, Anruf-Zeile gesperrt, unerwarteter Fehler, Agent nicht
// nachschlagbar, Drossel; das zeigen `voice-retell-create-order-deadline.db.test.ts` und
// `voice-retell-create-order-failure.db.test.ts`. Was ein Ausgang in der Datenbank bewirkt (angelegt oder nicht, am
// Anruf festgehalten), zeigen `voice-retell-create-order.db.test.ts` und
// `packages/modules/voice/test/create-order-rejected.db.test.ts`; hier geht es nur um die Form der Antwort.
//
// Eine Wiederholung von Retell traegt dieselbe Nummer des Angebots, aber womoeglich ein laengeres Transkript, einen
// neuen Zeitstempel und damit eine neue Signatur. Sie legt trotzdem keine zweite Bestellung an. Selbst signierte
// Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const QUOTE_VALIDITY_MS = 600_000;
const TODAY = '2026-12-01';
const NAME = 'Testkund';
const CALLER = '+493023125471';
const OWNER = `user:${randomUUID()}`;
const STAFF = `user:${randomUUID()}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPOKEN = /\S/;

interface Shop {
  readonly tenantId: string;
  readonly agentId: string;
  readonly categoryId: string;
  readonly item: OrderableItem;
}

let migrator: DbClient;
let shop: Shop;

async function seedShop(label: string): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name: `Test-Pizzeria HTTP ${label} (erfunden)` }))
    .id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  const categoryId = (await seedMenuTree(migrator, tenantId)).categoryId;
  const item = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: `Pizza HTTP ${label} (erfunden)`,
    priceCents: 990,
  });
  const agentId = (await seedVoiceAgent(migrator, tenantId)).providerAgentId;
  return { tenantId, agentId, categoryId, item };
}

interface Session {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly shop: Shop;
  readonly callId: string;
}

function openSession(target: Shop, voice: Partial<VoiceOptions> = {}): Session {
  const clock = movableClock(T0);
  const app = buildApp({
    deps: clock.deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS, ...voice },
  });
  return { app, clock, shop: target, callId: fakeProviderId('call_http') };
}

interface Attempt {
  readonly ts?: number;
  readonly transcript?: string;
}

function call(
  session: Session,
  name: string,
  args: unknown,
  attempt: Attempt = {},
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name,
    args,
    call: retellCall(session.callId, session.shop.agentId, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
      ...(attempt.transcript === undefined ? {} : { transcript: attempt.transcript }),
    }),
  });
  return postRetell(session.app, RETELL_FUNCTIONS_URL, { raw, ts: attempt.ts ?? TS });
}

function pickupArgs(item: OrderableItem, quantity = 1): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity }],
    contact_name: NAME,
  };
}

// Ein Angebot ablegen; scheitert laut, wenn keins entsteht.
async function quoted(session: Session, item: OrderableItem = session.shop.item, quantity = 1) {
  const res = await call(session, 'quote_order', pickupArgs(item, quantity));
  expect(res.statusCode).toBe(200);
  const answer = OrderCheckAnswerSchema.parse(res.json());
  if (!answer.ok || answer.tool !== 'quote_order' || !('quote_id' in answer.result)) {
    throw new Error('Antwort ohne Angebotsnummer');
  }
  return answer.result.quote_id;
}

function order(session: Session, quoteId: string, attempt: Attempt = {}) {
  return call(session, 'create_order', { quote_id: quoteId }, attempt);
}

async function ordered(session: Session, quoteId: string): Promise<void> {
  const res = await order(session, quoteId);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
}

async function freshItem(label: string): Promise<OrderableItem> {
  return seedOrderableItem(migrator, shop.tenantId, shop.categoryId, {
    name: `Pizza HTTP ${label} (erfunden)`,
    priceCents: 990,
  });
}

// Alle Bestellungen des Restaurants und die eine, die der Anruf angelegt hat. Die Fälle mit Wiederholung haben je ein
// eigenes Restaurant: Jede Bestellung dort stammt aus diesem einen Anruf.
async function ordersOf(tenantId: string): Promise<readonly string[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>(`select id::text as id from orders`);
    return res.rows.map((row) => row.id);
  });
}

async function orderOfCall(tenantId: string, callId: string): Promise<string | null | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ order_id: string | null }>(
      `select order_id::text as order_id from voice_calls where provider_call_id = $1`,
      [callId],
    );
    return res.rows[0]?.order_id;
  });
}

async function expectOneOrderOfTheCall(target: Shop, callId: string): Promise<void> {
  const orders = await ordersOf(target.tenantId);
  expect(orders).toHaveLength(1);
  expect(await orderOfCall(target.tenantId, callId)).toBe(orders[0]);
}

// Was die Vorlage aus einer Antwort liest. `outcome` ist bei `ok: true` das Ergebnis, sonst der Fehler-Code: Er
// belegt, dass der Fall wirklich den Ausgang erreicht hat, den er pruefen soll.
type Readable =
  | { readonly ok: true; readonly outcome: string; readonly next_step: NextStep }
  | { readonly ok: false; readonly error: string; readonly next_step: NextStep };

function expectReadable(res: LightMyRequestResponse, expected: Readable): void {
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  const body: unknown = res.json();
  expect(typeof body === 'object' && body !== null && !Array.isArray(body)).toBe(true);
  expect(OrderCheckAnswerSchema.safeParse(body).success).toBe(true);
  if (expected.ok) {
    expect(body).toMatchObject({
      ok: true,
      result: { outcome: expected.outcome, next_step: expected.next_step },
      say: expect.stringMatching(SPOKEN),
    });
    if (expected.next_step === 'requote') {
      expect(body).toMatchObject({
        result: { quote_id: expect.stringMatching(UUID) },
        summary: expect.stringMatching(SPOKEN),
      });
    }
    return;
  }
  expect(body).toMatchObject({
    ok: false,
    error: expected.error,
    next_step: expected.next_step,
    say: expect.any(String),
  });
}

const handOver = (outcome: string): Readable => ({
  ok: true,
  outcome,
  next_step: 'hand_to_human',
});

let dayClosedShop: Shop;

beforeAll(async () => {
  migrator = await connectMigrator();
  shop = await seedShop('A');
  dayClosedShop = await seedShop('Abschluss');
});

afterAll(async () => {
  await closeQuietly(migrator);
});

// Je Ausgang: wie der Fall entsteht und was die Vorlage lesen koennen muss.
const OUTCOMES: ReadonlyArray<
  readonly [string, () => Session, (s: Session) => Promise<LightMyRequestResponse>, Readable]
> = [
  [
    'ordered',
    () => openSession(shop),
    async (s) => order(s, await quoted(s)),
    { ok: true, outcome: 'ordered', next_step: 'proceed' },
  ],
  [
    'total_changed',
    () => openSession(shop),
    async (s) => {
      const item = await freshItem('teurer');
      const quoteId = await quoted(s, item);
      const changed = await withTenant(shop.tenantId, (tx) =>
        updateMenuItem(
          tx,
          {
            role: 'owner',
            actor: OWNER,
            item_id: item.itemId,
            variant_prices: [{ variant_id: item.variantId, price_cents: 1090 }],
          },
          { now: () => T0 },
        ),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      return order(s, quoteId);
    },
    { ok: true, outcome: 'total_changed', next_step: 'requote' },
  ],
  [
    'already_ordered',
    () => openSession(shop),
    async (s) => {
      await ordered(s, await quoted(s, shop.item, 1));
      return order(s, await quoted(s, shop.item, 2));
    },
    handOver('already_ordered'),
  ],
  [
    'quote_superseded',
    () => openSession(shop),
    async (s) => {
      const first = await quoted(s, shop.item, 1);
      await quoted(s, shop.item, 2);
      return order(s, first);
    },
    handOver('quote_superseded'),
  ],
  [
    'quote_unknown',
    () => openSession(shop),
    async (s) => {
      await quoted(s);
      return order(s, randomUUID());
    },
    handOver('quote_unknown'),
  ],
  [
    'quote_expired',
    () => openSession(shop),
    async (s) => {
      const quoteId = await quoted(s);
      s.clock.advance(QUOTE_VALIDITY_MS + 1_000);
      return order(s, quoteId, { ts: TS + QUOTE_VALIDITY_MS + 1_000 });
    },
    handOver('quote_expired'),
  ],
  [
    'day_closed',
    () => openSession(dayClosedShop),
    async (s) => {
      const quoteId = await quoted(s);
      const owner = randomUUID();
      const closed = await withTenant(dayClosedShop.tenantId, (tx) =>
        closeBusinessDay(
          tx,
          { business_date: TODAY, role: 'owner', actor: `user:${owner}`, closed_by: owner },
          { now: () => T0, newId: () => randomUUID() },
        ),
      );
      expect(closed).toMatchObject({ ok: true });
      return order(s, quoteId);
    },
    handOver('day_closed'),
  ],
  [
    'order_rejected',
    () => openSession(shop),
    async (s) => {
      const item = await freshItem('aus');
      const quoteId = await quoted(s, item);
      const switched = await withTenant(shop.tenantId, (tx) =>
        setMenuItemAvailability(
          tx,
          { item_id: item.itemId, available: false, role: 'annahme', actor: STAFF },
          { now: () => T0 },
        ),
      );
      expect(switched).toEqual({ ok: true, changed: true });
      return order(s, quoteId);
    },
    handOver('order_rejected'),
  ],
  [
    'a call that has ended without an order',
    () => openSession(shop),
    async (s) => {
      const quoteId = await quoted(s);
      const raw = JSON.stringify({
        event: 'call_ended',
        call: retellCall(s.callId, s.shop.agentId, {
          end_timestamp: START_MS + 60_000,
          duration_ms: 60_000,
          disconnection_reason: 'user_hangup',
        }),
      });
      expect((await postRetell(s.app, RETELL_EVENTS_URL, { raw, ts: TS })).statusCode).toBe(204);
      return order(s, quoteId);
    },
    { ok: false, error: 'check_failed', next_step: 'hand_to_human' },
  ],
  [
    'invalid_arguments: a number that is no uuid',
    () => openSession(shop),
    async (s) => call(s, 'create_order', { quote_id: 'Angebot-eins' }),
    { ok: false, error: 'invalid_arguments', next_step: 'retry_call' },
  ],
  [
    'invalid_arguments: without a number',
    () => openSession(shop),
    async (s) => call(s, 'create_order', {}),
    { ok: false, error: 'invalid_arguments', next_step: 'retry_call' },
  ],
  [
    'a signed body that is no JSON',
    () => openSession(shop),
    async (s) =>
      postRetell(s.app, RETELL_FUNCTIONS_URL, { raw: '{"name":"create_order", kein json', ts: TS }),
    { ok: false, error: 'unknown_tool', next_step: 'hand_to_human' },
  ],
  [
    'a signed create_order without the call',
    () => openSession(shop),
    async (s) =>
      postRetell(s.app, RETELL_FUNCTIONS_URL, {
        raw: JSON.stringify({ name: 'create_order', args: { quote_id: randomUUID() } }),
        ts: TS,
      }),
    { ok: false, error: 'unknown_tool', next_step: 'hand_to_human' },
  ],
  [
    'a create_order above the size limit',
    () => openSession(shop),
    async (s) => order(s, randomUUID(), { transcript: `Anrufer: ${'x'.repeat(2 * 1024 * 1024)}` }),
    { ok: false, error: 'unknown_tool', next_step: 'hand_to_human' },
  ],
];

describe('POST /api/voice/retell/functions — every answer of create_order the template reads is 200', () => {
  it.each(OUTCOMES)('%s', async (_label, open, run, expected) => {
    const session = open();
    try {
      expectReadable(await run(session), expected);
    } finally {
      await session.app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — a retry of create_order with a longer transcript', () => {
  const FIRST = 'Anrufer: zweimal Pizza HTTP A, zum Abholen.';
  const GROWN = `${FIRST} KI: Einen Moment bitte. Anrufer: Hallo?`;

  it('after an answered first attempt delivers the same order and creates no second one', async () => {
    const session = openSession(await seedShop('Wiederholung beantwortet'));
    try {
      const quoteId = await quoted(session);
      const first = await order(session, quoteId, { transcript: FIRST, ts: TS });
      expectReadable(first, { ok: true, outcome: 'ordered', next_step: 'proceed' });

      const retry = await order(session, quoteId, { transcript: GROWN, ts: TS + 8_000 });

      expectReadable(retry, { ok: true, outcome: 'ordered', next_step: 'proceed' });
      expect(retry.json()).toEqual(first.json());
      await expectOneOrderOfTheCall(session.shop, session.callId);
    } finally {
      await session.app.close();
    }
  });

  it('after a first attempt that answered 503 behind a commit creates exactly one order', async () => {
    const target = await seedShop('Wiederholung nach 503');
    const setup = openSession(target);
    const failing = {
      ...openSession(target, {
        checkPortFor: (tenant) => {
          const real = tenantCheckPort(tenant);
          return {
            ...real,
            createOrder: async (...args) => {
              await real.createOrder(...args);
              throw new Error('connection lost after COMMIT');
            },
          };
        },
      }),
      callId: setup.callId,
    };
    try {
      const quoteId = await quoted(setup);
      const first = await order(failing, quoteId, { transcript: FIRST, ts: TS });
      expect(first.statusCode).toBe(503);

      const retry = await order(setup, quoteId, { transcript: GROWN, ts: TS + 8_000 });

      expectReadable(retry, { ok: true, outcome: 'ordered', next_step: 'proceed' });
      await expectOneOrderOfTheCall(target, setup.callId);
    } finally {
      await setup.app.close();
      await failing.app.close();
    }
  });
});
