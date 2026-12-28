import { closeBusinessDay, readOrderDetail, readTodayOrders, updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedDeliveryZone,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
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
  postRetell,
  retellCall,
} from './helpers/retell.js';

// `create_order` ueber die Route der Funktionsaufrufe (ADR 0070 Punkt 3): Nach dem Ja nennt die KI nur die Nummer des
// Angebots. Der Server legt genau das Vorgelesene an — Kanal `voice`, nicht quittiert, in der Annahme mit „· KI" — und
// haelt die Bestellung am Anruf fest (`voice_calls.order_id`, `outcome = 'ordered'`). Eine Wiederholung liefert dieselbe
// Bestellung; ein Anruf legt hoechstens eine an. Ein abgeloestes, abgelaufenes oder unbekanntes Angebot, ein
// abgeschlossener Tag, ein fremder oder beendeter Anruf uebergeben an einen Menschen, ohne Bestellung. Hat sich der
// Preis seit dem Vorlesen geaendert, legt der Server sofort ein neues Angebot an und laesst neu bestaetigen. Der
// Abschlusssatz nennt keine Bestellnummer und keine Personendaten, das Log weder Name, Strasse noch Rufnummer. Das
// Restaurant kommt nur aus der Zuordnung des Agenten. Selbst signierte Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const QUOTE_VALIDITY_MS = 600_000;

const NAME = 'Testkund';
const STREET = 'Erfundene Gasse';
const HOUSE_NUMBER = '12';
const POSTAL = '99951';
const CALLER = '+493023125441';
const CALLER_SPOKEN = '+49 30 23125 441';
const OWNER = `user:${randomUUID()}`;

// Pizza 990, zwei Stueck; Lieferung in die Zone mit Gebuehr 250 und 35 Minuten.
const PICKUP_TOTAL = 1980;
const DELIVERY_TOTAL = 2230;
const DELIVERY_MINUTES = 35;

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const euro = (cents: number): string => EURO.format(cents / 100);

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
let agentA: string;
let agentB: string;
let itemA: OrderableItem;
let itemB: OrderableItem;
let categoryA: string;

interface Shop {
  readonly tenantId: string;
  readonly agentId: string;
  readonly item: OrderableItem;
}

const shopA = (): Shop => ({ tenantId: tenantA, agentId: agentA, item: itemA });
const shopB = (): Shop => ({ tenantId: tenantB, agentId: agentB, item: itemB });

interface OrderRow {
  readonly id: string;
  readonly order_number: string;
  readonly channel: string;
  readonly acknowledged: boolean;
  readonly total_cents: number;
}

interface CallRow {
  readonly id: string;
  readonly order_id: string | null;
  readonly outcome: string | null;
}

interface QuoteRow {
  readonly id: string;
  readonly total_cents: number;
  readonly superseded_at: Date | null;
}

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

function pickupArgs(item: OrderableItem, quantity = 2): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity }],
    contact_name: NAME,
  };
}

function deliveryArgs(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'delivery',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
    contact_name: NAME,
    delivery_address: { street: STREET, house_number: HOUSE_NUMBER, postal_code: POSTAL },
  };
}

interface CallOpts {
  readonly shop?: Shop;
  readonly ts?: number;
}

async function fn(
  app: FastifyInstance,
  name: string,
  callId: string,
  args: unknown,
  opts: CallOpts = {},
): Promise<LightMyRequestResponse> {
  const shop = opts.shop ?? shopA();
  const raw = JSON.stringify({
    name,
    args,
    call: retellCall(callId, shop.agentId, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
    }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: opts.ts ?? TS });
}

function bodyOf(res: LightMyRequestResponse): Record<string, unknown> {
  expect(res.statusCode).toBe(200);
  const body: unknown = res.json();
  if (typeof body !== 'object' || body === null) throw new Error('Antwort ist kein Objekt');
  return Object.fromEntries(Object.entries(body));
}

function resultOf(res: LightMyRequestResponse): Record<string, unknown> {
  const result = bodyOf(res)['result'];
  if (typeof result !== 'object' || result === null) throw new Error('Antwort ohne Ergebnis');
  return Object.fromEntries(Object.entries(result));
}

// Ein Angebot ablegen; scheitert laut, wenn keins entsteht.
async function quoted(
  app: FastifyInstance,
  callId: string,
  args: Record<string, unknown>,
  opts: CallOpts = {},
): Promise<string> {
  const res = await fn(app, 'quote_order', callId, args, opts);
  const id = resultOf(res)['quote_id'];
  if (typeof id !== 'string') throw new Error('Antwort ohne Angebotsnummer');
  return id;
}

function order(
  app: FastifyInstance,
  callId: string,
  quoteId: string,
  opts: CallOpts = {},
): Promise<LightMyRequestResponse> {
  return fn(app, 'create_order', callId, { quote_id: quoteId }, opts);
}

async function ended(
  app: FastifyInstance,
  callId: string,
  shop: Shop = shopA(),
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    event: 'call_ended',
    call: retellCall(callId, shop.agentId, {
      end_timestamp: START_MS + 60_000,
      duration_ms: 60_000,
      disconnection_reason: 'user_hangup',
    }),
  });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
}

async function started(
  app: FastifyInstance,
  callId: string,
  shop: Shop = shopA(),
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({ event: 'call_started', call: retellCall(callId, shop.agentId) });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
}

function expectOrdered(res: LightMyRequestResponse): void {
  expect(res.json()).toMatchObject({
    ok: true,
    tool: 'create_order',
    result: { outcome: 'ordered', next_step: 'proceed' },
  });
  expect(bodyOf(res)).not.toHaveProperty('summary');
  expect(bodyOf(res)).not.toHaveProperty('next_step');
}

// Eine Uebergabe mit eigenem Ergebnis: `next_step` steht im Ergebnis und oben, wie bei `quote_order`.
function expectHandOverWith(res: LightMyRequestResponse, outcome: string): void {
  expect(res.json()).toMatchObject({
    ok: true,
    tool: 'create_order',
    result: { outcome, next_step: 'hand_to_human' },
    next_step: 'hand_to_human',
  });
  expect(bodyOf(res)).not.toHaveProperty('summary');
}

// Eine Uebergabe ohne Angabe, warum (fremder oder beendeter Anruf), aber mit der Funktion, die sie gab.
function expectHandOver(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ tool: 'create_order', next_step: 'hand_to_human' });
  expect(JSON.stringify(res.json())).not.toContain('"ordered"');
}

async function ordersWithKey(tenantId: string, quoteId: string): Promise<readonly OrderRow[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<OrderRow>(
      `select id::text as id, order_number, channel, acknowledged, total_cents::int as total_cents
         from orders where lower(idempotency_key) = $1`,
      [`quote:${quoteId.toLowerCase()}`],
    );
    return res.rows;
  });
}

async function orderCount(tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(`select count(*)::int as n from orders`);
    return res.rows[0]?.n ?? -1;
  });
}

async function callRow(tenantId: string, callId: string): Promise<CallRow | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<CallRow>(
      `select id::text as id, order_id::text as order_id, outcome
         from voice_calls where provider_call_id = $1`,
      [callId],
    );
    return res.rows[0];
  });
}

async function quoteRow(tenantId: string, quoteId: string): Promise<QuoteRow | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<QuoteRow>(
      `select id::text as id, total_cents::int as total_cents, superseded_at
         from order_quotes where id = $1`,
      [quoteId],
    );
    return res.rows[0];
  });
}

async function changePrice(item: OrderableItem, priceCents: number): Promise<void> {
  const result = await withTenant(tenantA, (tx) =>
    updateMenuItem(
      tx,
      {
        role: 'owner',
        actor: OWNER,
        item_id: item.itemId,
        variant_prices: [{ variant_id: item.variantId, price_cents: priceCents }],
      },
      { now: () => T0 },
    ),
  );
  expect(result).toEqual({ ok: true, changed: true });
}

// Ein eigener Artikel von A je Fall, dessen Preis der Fall aendern darf.
async function freshItem(name: string, priceCents = 990): Promise<OrderableItem> {
  return seedOrderableItem(migrator, tenantA, categoryA, { name, priceCents });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Anlegen A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Anlegen B (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  await seedIntakeTablet(migrator, tenantA);
  await seedAlwaysOpen(migrator, tenantB);
  await seedIntakeTablet(migrator, tenantB);
  categoryA = (await seedMenuTree(migrator, tenantA)).categoryId;
  itemA = await seedOrderableItem(migrator, tenantA, categoryA, {
    name: 'Pizza Anlegen A (erfunden)',
    priceCents: 990,
  });
  await seedDeliveryZone(migrator, tenantA, {
    name: 'Testviertel Anlegen (erfunden)',
    postalCode: POSTAL,
    deliveryTimeMinutes: DELIVERY_MINUTES,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  itemB = await seedOrderableItem(
    migrator,
    tenantB,
    (await seedMenuTree(migrator, tenantB)).categoryId,
    { name: 'Pizza Anlegen B (erfunden)', priceCents: 990 },
  );
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — create_order after the yes', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates exactly one order from the quote: channel voice, not acknowledged, with the total of the quote', async () => {
    const callId = fakeProviderId('call_order');
    const quoteId = await quoted(app, callId, pickupArgs(itemA));

    expectOrdered(await order(app, callId, quoteId));

    const orders = await ordersWithKey(tenantA, quoteId);
    expect(orders).toEqual([
      expect.objectContaining({ channel: 'voice', acknowledged: false, total_cents: PICKUP_TOTAL }),
    ]);
  });

  it('the order shows in the open list of the counter as voice and not acknowledged, with the time read out', async () => {
    const callId = fakeProviderId('call_order_list');
    const quoteId = await quoted(app, callId, deliveryArgs(itemA));
    expectOrdered(await order(app, callId, quoteId));
    const [created] = await ordersWithKey(tenantA, quoteId);
    if (created === undefined) throw new Error('Bestellung fehlt');

    const page = await withTenant(tenantA, (tx) => readTodayOrders(tx, 'open', T0));
    expect(page.orders.find((listed) => listed.id === created.id)).toMatchObject({
      channel: 'voice',
      acknowledged: false,
      total_cents: DELIVERY_TOTAL,
    });
    const detail = await withTenant(tenantA, (tx) => readOrderDetail(tx, created.id));
    expect(detail).toMatchObject({
      ok: true,
      detail: { channel: 'voice', acknowledged: false, quoted_minutes: DELIVERY_MINUTES },
    });
  });

  it('notes the order at the call: order_id and outcome ordered', async () => {
    const callId = fakeProviderId('call_order_link');
    const quoteId = await quoted(app, callId, pickupArgs(itemA));
    expectOrdered(await order(app, callId, quoteId));
    const [created] = await ordersWithKey(tenantA, quoteId);

    expect(await callRow(tenantA, callId)).toMatchObject({
      order_id: created?.id,
      outcome: 'ordered',
    });
  });

  it.each([
    ['the same spelling', (id: string) => id],
    ['upper case', (id: string) => id.toUpperCase()],
  ])(
    'the same number again in %s answers the same and creates no second order',
    async (_label, spell) => {
      const callId = fakeProviderId('call_order_again');
      const quoteId = await quoted(app, callId, pickupArgs(itemA));
      const first = await order(app, callId, quoteId);
      expectOrdered(first);
      const before = await orderCount(tenantA);

      const again = await order(app, callId, spell(quoteId));

      expectOrdered(again);
      expect(again.json()).toEqual(first.json());
      expect(await orderCount(tenantA)).toBe(before);
      expect(await ordersWithKey(tenantA, quoteId)).toHaveLength(1);
      const [created] = await ordersWithKey(tenantA, quoteId);
      expect(await callRow(tenantA, callId)).toMatchObject({
        order_id: created?.id,
        outcome: 'ordered',
      });
    },
  );

  it('two create_order with the same number at once leave exactly one order', async () => {
    const callId = fakeProviderId('call_order_race');
    const quoteId = await quoted(app, callId, pickupArgs(itemA));

    const answers = await Promise.all([order(app, callId, quoteId), order(app, callId, quoteId)]);

    for (const res of answers) expectOrdered(res);
    expect(await ordersWithKey(tenantA, quoteId)).toHaveLength(1);
  });

  it('a second quote in the same call after an order answers already_ordered, hands over and keeps the first order at the call', async () => {
    const callId = fakeProviderId('call_order_second');
    const first = await quoted(app, callId, pickupArgs(itemA, 1));
    expectOrdered(await order(app, callId, first));
    const [created] = await ordersWithKey(tenantA, first);
    const second = await quoted(app, callId, pickupArgs(itemA, 3));
    const before = await orderCount(tenantA);

    expectHandOverWith(await order(app, callId, second), 'already_ordered');

    expect(await orderCount(tenantA)).toBe(before);
    expect(await ordersWithKey(tenantA, second)).toEqual([]);
    expect(await callRow(tenantA, callId)).toMatchObject({
      order_id: created?.id,
      outcome: 'ordered',
    });
  });

  it('after already_ordered the first number still answers ordered with the same order', async () => {
    const callId = fakeProviderId('call_order_second_retry');
    const first = await quoted(app, callId, pickupArgs(itemA, 1));
    const answer = await order(app, callId, first);
    expectOrdered(answer);
    const second = await quoted(app, callId, pickupArgs(itemA, 2));
    expectHandOverWith(await order(app, callId, second), 'already_ordered');

    const retry = await order(app, callId, first);

    expect(retry.json()).toEqual(answer.json());
    expect(await ordersWithKey(tenantA, first)).toHaveLength(1);
  });
});

describe('POST /api/voice/retell/functions — create_order from a quote that no longer counts', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('a superseded quote answers quote_superseded, hands over and creates nothing', async () => {
    const callId = fakeProviderId('call_superseded');
    const first = await quoted(app, callId, pickupArgs(itemA, 1));
    await quoted(app, callId, pickupArgs(itemA, 2));
    const before = await orderCount(tenantA);

    expectHandOverWith(await order(app, callId, first), 'quote_superseded');

    expect(await orderCount(tenantA)).toBe(before);
    expect(await callRow(tenantA, callId)).toMatchObject({ order_id: null });
  });

  it('an unknown number answers quote_unknown, hands over and creates nothing', async () => {
    const callId = fakeProviderId('call_unknown');
    await quoted(app, callId, pickupArgs(itemA));
    const before = await orderCount(tenantA);

    expectHandOverWith(await order(app, callId, randomUUID()), 'quote_unknown');

    expect(await orderCount(tenantA)).toBe(before);
  });

  it('a number of another call of the same restaurant answers quote_unknown and creates nothing', async () => {
    const otherCall = fakeProviderId('call_other_owner');
    const quoteId = await quoted(app, otherCall, pickupArgs(itemA));
    const callId = fakeProviderId('call_other_asker');
    await quoted(app, callId, pickupArgs(itemA));
    const before = await orderCount(tenantA);

    expectHandOverWith(await order(app, callId, quoteId), 'quote_unknown');

    expect(await orderCount(tenantA)).toBe(before);
    expect((await quoteRow(tenantA, quoteId))?.superseded_at).toBeNull();
  });

  it('an expired quote answers quote_expired, hands over and creates nothing', async () => {
    const clock = movableClock(T0);
    const timed = buildVoiceApp({ deps: clock.deps });
    try {
      const callId = fakeProviderId('call_expired');
      const quoteId = await quoted(timed, callId, pickupArgs(itemA));
      const before = await orderCount(tenantA);
      clock.advance(QUOTE_VALIDITY_MS + 1_000);

      expectHandOverWith(
        await order(timed, callId, quoteId, { ts: TS + QUOTE_VALIDITY_MS + 1_000 }),
        'quote_expired',
      );

      expect(await orderCount(tenantA)).toBe(before);
    } finally {
      await timed.close();
    }
  });
});

describe('POST /api/voice/retell/functions — create_order after the business day is closed', () => {
  const TODAY = '2026-12-01';
  let shopD: Shop;

  beforeAll(async () => {
    const tenantId = (
      await seedTenant(migrator, { name: 'Test-Pizzeria Anlegen Abschluss (erfunden)' })
    ).id;
    await seedAlwaysOpen(migrator, tenantId);
    await seedIntakeTablet(migrator, tenantId);
    const item = await seedOrderableItem(
      migrator,
      tenantId,
      (await seedMenuTree(migrator, tenantId)).categoryId,
      { name: 'Pizza Anlegen Abschluss (erfunden)', priceCents: 990 },
    );
    shopD = { tenantId, agentId: (await seedVoiceAgent(migrator, tenantId)).providerAgentId, item };
  });

  it('answers day_closed, hands over and creates nothing', async () => {
    const app = buildVoiceApp();
    try {
      const callId = fakeProviderId('call_order_day_closed');
      const quoteId = await quoted(app, callId, pickupArgs(shopD.item), { shop: shopD });
      const owner = randomUUID();
      const closed = await withTenant(shopD.tenantId, (tx) =>
        closeBusinessDay(
          tx,
          { business_date: TODAY, role: 'owner', actor: `user:${owner}`, closed_by: owner },
          { now: () => T0, newId: () => randomUUID() },
        ),
      );
      expect(closed).toMatchObject({ ok: true });

      expectHandOverWith(await order(app, callId, quoteId, { shop: shopD }), 'day_closed');

      expect(await ordersWithKey(shopD.tenantId, quoteId)).toEqual([]);
      expect(await callRow(shopD.tenantId, callId)).toMatchObject({ order_id: null });
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — create_order and two restaurants', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('the agent of B with its own call and the number of a quote of A answers quote_unknown; nothing is created at A or B', async () => {
    const callOfA = fakeProviderId('call_two_a');
    const quoteOfA = await quoted(app, callOfA, pickupArgs(itemA));
    const callOfB = fakeProviderId('call_two_b');
    await quoted(app, callOfB, pickupArgs(itemB), { shop: shopB() });
    const [beforeA, beforeB] = [await orderCount(tenantA), await orderCount(tenantB)];

    expectHandOverWith(await order(app, callOfB, quoteOfA, { shop: shopB() }), 'quote_unknown');

    expect(await orderCount(tenantA)).toBe(beforeA);
    expect(await orderCount(tenantB)).toBe(beforeB);
    expect((await quoteRow(tenantA, quoteOfA))?.superseded_at).toBeNull();
    expect(await callRow(tenantB, callOfB)).toMatchObject({ order_id: null });
  });

  it('after A ordered from its quote, the agent of B with that number still gets quote_unknown, not the order of A', async () => {
    const callOfA = fakeProviderId('call_two_ordered_a');
    const quoteOfA = await quoted(app, callOfA, pickupArgs(itemA));
    const answerOfA = await order(app, callOfA, quoteOfA);
    expectOrdered(answerOfA);
    const callOfB = fakeProviderId('call_two_ordered_b');
    await quoted(app, callOfB, pickupArgs(itemB), { shop: shopB() });
    const beforeB = await orderCount(tenantB);

    const res = await order(app, callOfB, quoteOfA, { shop: shopB() });

    expectHandOverWith(res, 'quote_unknown');
    expect(await orderCount(tenantB)).toBe(beforeB);
    expect(await ordersWithKey(tenantA, quoteOfA)).toHaveLength(1);
    expect(await callRow(tenantB, callOfB)).toMatchObject({ order_id: null });
    const [orderOfA] = await ordersWithKey(tenantA, quoteOfA);
    expect(JSON.stringify(res.json())).not.toContain(orderOfA?.id ?? 'fehlt');
  });

  it('the agent of A on a call id of B hands over; nothing is created and the quote of B stays valid', async () => {
    const callOfB = fakeProviderId('call_two_foreign');
    expect((await started(app, callOfB, shopB())).statusCode).toBe(204);
    const quoteOfB = await quoted(app, callOfB, pickupArgs(itemB), { shop: shopB() });
    const [beforeA, beforeB] = [await orderCount(tenantA), await orderCount(tenantB)];

    expectHandOver(await order(app, callOfB, quoteOfB, { shop: shopA() }));

    expect(await orderCount(tenantA)).toBe(beforeA);
    expect(await orderCount(tenantB)).toBe(beforeB);
    expect(await callRow(tenantA, callOfB)).toBeUndefined();
    expect(await callRow(tenantB, callOfB)).toMatchObject({ order_id: null });
    expect((await quoteRow(tenantB, quoteOfB))?.superseded_at).toBeNull();
  });
});

describe('POST /api/voice/retell/functions — create_order after the call has ended', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('without an order hands over and creates nothing', async () => {
    const callId = fakeProviderId('call_ended_then_order');
    const quoteId = await quoted(app, callId, pickupArgs(itemA));
    expect((await ended(app, callId)).statusCode).toBe(204);
    const before = await orderCount(tenantA);

    expectHandOver(await order(app, callId, quoteId));

    expect(await orderCount(tenantA)).toBe(before);
    expect(await ordersWithKey(tenantA, quoteId)).toEqual([]);
  });

  it('with an order delivers that order again and creates no second one', async () => {
    const callId = fakeProviderId('call_ordered_then_ended');
    const quoteId = await quoted(app, callId, pickupArgs(itemA));
    const answer = await order(app, callId, quoteId);
    expectOrdered(answer);
    expect((await ended(app, callId)).statusCode).toBe(204);

    const retry = await order(app, callId, quoteId);

    expect(retry.json()).toEqual(answer.json());
    expect(await ordersWithKey(tenantA, quoteId)).toHaveLength(1);
  });
});

describe('POST /api/voice/retell/functions — create_order when the price changed since the summary', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers with a new quote and a new summary with the new total, asks to confirm again and creates nothing', async () => {
    const item = await freshItem('Pizza teurer geworden (erfunden)');
    const callId = fakeProviderId('call_price_changed');
    const oldQuote = await quoted(app, callId, pickupArgs(item));
    await changePrice(item, 1090);
    const before = await orderCount(tenantA);

    const res = await order(app, callId, oldQuote);

    expect(res.json()).toMatchObject({
      ok: true,
      tool: 'create_order',
      result: { outcome: 'total_changed', next_step: 'requote', total_cents: 2180 },
    });
    const newQuote = resultOf(res)['quote_id'];
    expect(typeof newQuote).toBe('string');
    expect(newQuote).not.toBe(oldQuote);
    const summary = bodyOf(res)['summary'];
    expect(typeof summary).toBe('string');
    expect(String(summary)).toContain(euro(2180));
    expect(String(summary)).not.toContain(euro(PICKUP_TOTAL));

    expect(await orderCount(tenantA)).toBe(before);
    expect(await ordersWithKey(tenantA, oldQuote)).toEqual([]);
    expect(await quoteRow(tenantA, String(newQuote))).toMatchObject({
      total_cents: 2180,
      superseded_at: null,
    });
    expect((await quoteRow(tenantA, oldQuote))?.superseded_at).not.toBeNull();
    expect(await callRow(tenantA, callId)).toMatchObject({ order_id: null });
  });

  it('the yes to the new quote creates the order with the new total', async () => {
    const item = await freshItem('Pizza neu bestaetigt (erfunden)');
    const callId = fakeProviderId('call_price_confirmed');
    const oldQuote = await quoted(app, callId, pickupArgs(item));
    await changePrice(item, 1090);
    const newQuote = resultOf(await order(app, callId, oldQuote))['quote_id'];
    if (typeof newQuote !== 'string') throw new Error('kein neues Angebot');

    expectOrdered(await order(app, callId, newQuote));

    expect(await ordersWithKey(tenantA, newQuote)).toEqual([
      expect.objectContaining({ total_cents: 2180 }),
    ]);
    expect(await ordersWithKey(tenantA, oldQuote)).toEqual([]);
  });

  it('a repeat of an order already created delivers it, even when the price changed afterwards', async () => {
    const item = await freshItem('Pizza danach teurer (erfunden)');
    const callId = fakeProviderId('call_price_after');
    const quoteId = await quoted(app, callId, pickupArgs(item));
    const answer = await order(app, callId, quoteId);
    expectOrdered(answer);
    await changePrice(item, 1190);

    const retry = await order(app, callId, quoteId);

    expect(retry.json()).toEqual(answer.json());
    expect(await ordersWithKey(tenantA, quoteId)).toEqual([
      expect.objectContaining({ total_cents: PICKUP_TOTAL }),
    ]);
  });
});

describe('POST /api/voice/retell/functions — the closing sentence of create_order', () => {
  it('says the order is taken and names the time, but no order number and no personal data', async () => {
    const app = buildVoiceApp();
    try {
      const callId = fakeProviderId('call_closing');
      const quoteId = await quoted(app, callId, deliveryArgs(itemA));
      const res = await order(app, callId, quoteId);
      expectOrdered(res);
      const [created] = await ordersWithKey(tenantA, quoteId);
      if (created === undefined) throw new Error('Bestellung fehlt');

      const say = bodyOf(res)['say'];
      if (typeof say !== 'string') throw new Error('Antwort ohne Satz');
      expect(say).toContain('aufgenommen');
      expect(say.match(/\d+/g)).toEqual([String(DELIVERY_MINUTES)]);
      expect(say).not.toMatch(/nummer/i);
      for (const secret of [NAME, STREET, ...phoneForms(CALLER_SPOKEN), CALLER.slice(3)]) {
        expect(say, secret).not.toContain(secret);
      }
      const answer = JSON.stringify(res.json());
      expect(answer).not.toContain(created.id);
      expect(answer).not.toContain('order_number');
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — create_order leaves no personal data in the log', () => {
  it('neither name, street, number nor a summary reaches the log', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const summaries: string[] = [];
    try {
      const pickupCall = fakeProviderId('call_order_log');
      expectOrdered(await order(app, pickupCall, await quoted(app, pickupCall, pickupArgs(itemA))));
      const deliveryCall = fakeProviderId('call_order_log');
      expectOrdered(
        await order(app, deliveryCall, await quoted(app, deliveryCall, deliveryArgs(itemA))),
      );
      const item = await freshItem('Pizza Log teurer (erfunden)');
      const changedCall = fakeProviderId('call_order_log');
      const quoteId = await quoted(app, changedCall, deliveryArgs(item));
      await changePrice(item, 1090);
      const changed = await order(app, changedCall, quoteId);
      const summary = bodyOf(changed)['summary'];
      if (typeof summary === 'string') summaries.push(summary);
      await order(app, changedCall, randomUUID());
    } finally {
      await app.close();
    }
    expect(summaries).toHaveLength(1);
    const log = withoutClock(lines.join('\n'));
    expect(log).toContain('create_order');
    for (const secret of [
      NAME,
      STREET,
      ...phoneForms(CALLER_SPOKEN),
      CALLER.slice(3),
      ...summaries,
    ]) {
      expect(log, secret).not.toContain(secret);
    }
  });
});
