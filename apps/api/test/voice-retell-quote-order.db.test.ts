import { checkOrderQuote, closeBusinessDay, createOrderFromQuote } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedClosure,
  seedDeliveryZone,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedVoiceAgent,
  setRequireNameTakeaway,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import {
  QuoteOrderArgsSchema,
  type CreateOrderFromQuoteResult,
  type ErrorReport,
  type QuoteOrderArgs,
} from '@fluvo/schemas';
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
  logEntries,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// `quote_order` ueber die Route der Funktionsaufrufe (ADR 0070): Der Server legt das Angebot unter dem Gespraech ab,
// das er selbst kennt — der Zeile des Anrufs in `voice_calls`, nie der Anruf-ID von Retell und nie einem Argument der
// KI. Fehlt die Zeile, legt er sie an; ein spaeteres `call_started` traegt den Beginn nach. Die Rufnummer kommt nur aus
// dem signierten Anruf. Ein beendeter, fremder oder gerade gesperrter Anruf endet in der Uebergabe an einen Menschen,
// mit 200 und ohne Angebot. Nur das juengste Angebot eines Gespraechs gilt, hoechstens zehn je Gespraech. Im Log stehen
// weder Name, Strasse, Rufnummer noch die Zusammenfassung. Selbst signierte Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');

const NAME = 'Testkund';
const STREET = 'Erfundene Gasse';
const HOUSE_NUMBER = '12';
const POSTAL = '99941';
// Die Nummer, wie Retell sie im Anruf schickt (E.164), und wie sie im Log nie stehen darf.
const CALLER = '+493023125402';
const CALLER_SPOKEN = '+49 30 23125 402';
const NOTE = 'bitte leise klopfen (erfunden)';

// Pizza 990, zwei Stueck; Lieferung in die Zone mit Gebuehr 250 und 35 Minuten.
const PICKUP_TOTAL = 1980;
const DELIVERY_TOTAL = 2230;
const QUOTE_LIMIT = 10;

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

interface QuoteRow {
  readonly id: string;
  readonly conversation_ref: string;
  readonly total_cents: number;
  readonly superseded_at: Date | null;
  readonly draft: Record<string, unknown>;
}

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

function positions(quantity = 2) {
  return [{ item_id: itemA.itemId, variant_id: itemA.variantId, quantity }];
}

function pickupArgs(quantity = 2): Record<string, unknown> {
  return { order_type: 'pickup', items: positions(quantity), contact_name: NAME };
}

function pickupArgsOf(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
    contact_name: NAME,
  };
}

function deliveryArgs(): Record<string, unknown> {
  return {
    order_type: 'delivery',
    items: positions(),
    contact_name: NAME,
    delivery_address: { street: STREET, house_number: HOUSE_NUMBER, postal_code: POSTAL },
  };
}

// Ein Anruf mit der Nummer des Anrufers nur in `from_number`; `null` ist ein Web-Call ohne Nummer.
function callWith(phone: string | null): Record<string, unknown> {
  return {
    from_number: phone ?? undefined,
    to_number: undefined,
    call_type: phone === null ? 'web_call' : 'phone_call',
    retell_llm_dynamic_variables: undefined,
  };
}

async function ask(
  app: FastifyInstance,
  callId: string,
  args: unknown,
  opts: {
    readonly agentId?: string;
    readonly phone?: string | null;
    readonly ts?: number;
  } = {},
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name: 'quote_order',
    args,
    call: retellCall(
      callId,
      opts.agentId ?? agentA,
      callWith(opts.phone === undefined ? CALLER : opts.phone),
    ),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: opts.ts ?? TS });
}

async function event(
  app: FastifyInstance,
  name: 'call_started' | 'call_ended',
  callId: string,
  agentId: string = agentA,
): Promise<LightMyRequestResponse> {
  const extra =
    name === 'call_ended'
      ? {
          end_timestamp: START_MS + 60_000,
          duration_ms: 60_000,
          disconnection_reason: 'user_hangup',
        }
      : {};
  const raw = JSON.stringify({ event: name, call: retellCall(callId, agentId, extra) });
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

async function quotesOf(tenantId: string): Promise<readonly QuoteRow[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<QuoteRow>(
      `select id::text as id, conversation_ref::text as conversation_ref, total_cents::int as total_cents,
              superseded_at, draft
         from order_quotes order by created_at, id`,
    );
    return res.rows;
  });
}

async function quotesOfCall(tenantId: string, callId: string): Promise<readonly QuoteRow[]> {
  const call = await callRow(tenantId, callId);
  if (call === undefined) return [];
  return (await quotesOf(tenantId)).filter((quote) => quote.conversation_ref === call.id);
}

function bodyOf(res: LightMyRequestResponse): Record<string, unknown> {
  expect(res.statusCode).toBe(200);
  const body: unknown = res.json();
  if (typeof body !== 'object' || body === null) throw new Error('Antwort ist kein Objekt');
  return Object.fromEntries(Object.entries(body));
}

function quoteIdOf(res: LightMyRequestResponse): string {
  const result = bodyOf(res)['result'];
  const id: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'quote_id') : undefined;
  if (typeof id !== 'string') throw new Error('Antwort ohne Angebotsnummer');
  return id;
}

function summaryOf(res: LightMyRequestResponse): string {
  const summary = bodyOf(res)['summary'];
  if (typeof summary !== 'string') throw new Error('Antwort ohne Zusammenfassung');
  return summary;
}

function expectHandOver(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ next_step: 'hand_to_human' });
  expect(bodyOf(res)).not.toHaveProperty('summary');
}

function fromQuote(
  tenantId: string,
  quoteId: string,
  conversationRef: string,
): Promise<CreateOrderFromQuoteResult> {
  return withTenant<CreateOrderFromQuoteResult>(tenantId, (tx) =>
    createOrderFromQuote(
      tx,
      { quote_id: quoteId, conversation_ref: conversationRef, actor: 'voice', channel: 'voice' },
      { now: () => T0, newId: () => randomUUID() },
    ),
  );
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Angebot A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Angebot B (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  await seedIntakeTablet(migrator, tenantA);
  await seedAlwaysOpen(migrator, tenantB);
  await seedIntakeTablet(migrator, tenantB);
  const treeA = await seedMenuTree(migrator, tenantA);
  itemA = await seedOrderableItem(migrator, tenantA, treeA.categoryId, {
    name: 'Pizza Angebot A (erfunden)',
    priceCents: 990,
  });
  await seedDeliveryZone(migrator, tenantA, {
    name: 'Testviertel Angebot (erfunden)',
    postalCode: POSTAL,
    deliveryTimeMinutes: 35,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  itemB = await seedOrderableItem(
    migrator,
    tenantB,
    (await seedMenuTree(migrator, tenantB)).categoryId,
    {
      name: 'Pizza Angebot B (erfunden)',
      priceCents: 990,
    },
  );
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — quote_order saves the quote', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('a pickup answers 200 with the number of the quote, the total of the core and the name in the summary', async () => {
    const callId = fakeProviderId('call_quote');
    const res = await ask(app, callId, pickupArgs());

    expect(res.json()).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'ok', order_type: 'pickup', total_cents: PICKUP_TOTAL },
    });
    const quoteId = quoteIdOf(res);
    const stored = (await quotesOf(tenantA)).find((quote) => quote.id === quoteId);
    expect(stored).toMatchObject({ total_cents: PICKUP_TOTAL, superseded_at: null });
    expect(summaryOf(res)).toContain(NAME);
  });

  it('a delivery names street and house number in the summary', async () => {
    const res = await ask(app, fakeProviderId('call_quote'), deliveryArgs());
    expect(res.json()).toMatchObject({
      ok: true,
      result: { outcome: 'ok', order_type: 'delivery', total_cents: DELIVERY_TOTAL },
    });
    expect(summaryOf(res)).toContain(`${STREET} ${HOUSE_NUMBER}`);
  });

  it('a pickup at a requested time answers 200 with the date the server worked out', async () => {
    const app = buildVoiceApp();
    try {
      const callId = fakeProviderId('call_requested');
      const res = await ask(app, callId, {
        ...pickupArgs(),
        requested_day: 'freitag',
        requested_time: '19 Uhr',
      });
      expect(summaryOf(res)).toContain('am Freitag, dem vierten Dezember, um 19:00 Uhr');
      const [stored] = await quotesOfCall(tenantA, callId);
      expect(stored?.draft).toMatchObject({
        requested_time: { date: '2026-12-04', time: '19:00' },
      });

      const far = await ask(app, callId, { ...pickupArgs(), requested_day: 'later' });
      expectHandOver(far);
      expect(far.json()).toMatchObject({ result: { outcome: 'preorder_too_far' } });
    } finally {
      await app.close();
    }
  });

  it('files the quote under the id of the call row, never under the call id of Retell', async () => {
    const callId = fakeProviderId('call_quote');
    const quoteId = quoteIdOf(await ask(app, callId, pickupArgs()));

    const call = await callRow(tenantA, callId);
    expect(call).toBeDefined();
    const stored = (await quotesOf(tenantA)).find((quote) => quote.id === quoteId);
    expect(stored?.conversation_ref).toBe(call?.id);
    expect(stored?.conversation_ref).not.toBe(callId);
  });

  it('a call before call_started creates the call row; call_started later answers 204 and sets the start', async () => {
    const callId = fakeProviderId('call_early');
    quoteIdOf(await ask(app, callId, pickupArgs()));
    expect(await callRow(tenantA, callId)).toMatchObject({ started_at: null, ended_at: null });

    const started = await event(app, 'call_started', callId);
    expect(started.statusCode).toBe(204);
    expect(await callRow(tenantA, callId)).toMatchObject({ started_at: new Date(START_MS) });
    expect(await quotesOfCall(tenantA, callId)).toHaveLength(1);
  });

  it('takes the transmitted number into the draft, and none without one', async () => {
    const withNumber = fakeProviderId('call_number');
    quoteIdOf(await ask(app, withNumber, pickupArgs(), { phone: CALLER }));
    const [numbered] = await quotesOfCall(tenantA, withNumber);
    expect(String(numbered?.draft['contact_phone']).replace(/\D/g, '')).toBe(
      CALLER.replace(/\D/g, ''),
    );

    const webCall = fakeProviderId('call_web');
    quoteIdOf(await ask(app, webCall, pickupArgs(), { phone: null }));
    const [anonymous] = await quotesOfCall(tenantA, webCall);
    expect(anonymous).toBeDefined();
    expect(anonymous?.draft).not.toHaveProperty('contact_phone');
  });
});

describe('POST /api/voice/retell/functions — only the latest quote of a call counts', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('a second quote_order makes the first number quote_superseded', async () => {
    const callId = fakeProviderId('call_twice');
    const first = quoteIdOf(await ask(app, callId, pickupArgs(1)));
    quoteIdOf(await ask(app, callId, pickupArgs(2)));

    const call = await callRow(tenantA, callId);
    if (call === undefined) throw new Error('Anruf fehlt');
    expect(await fromQuote(tenantA, first, call.id)).toEqual({
      ok: false,
      error: 'quote_superseded',
    });
  });

  it.each([
    ['a missing name', { contact_name: '.' }],
    ['invalid arguments', { phone: CALLER_SPOKEN }],
  ])('%s after a valid quote makes it invalid', async (_label, change) => {
    const callId = fakeProviderId('call_after');
    const first = quoteIdOf(await ask(app, callId, pickupArgs()));

    const res = await ask(app, callId, { ...pickupArgs(), ...change });
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).not.toHaveProperty('summary');

    const [stored] = (await quotesOfCall(tenantA, callId)).filter((quote) => quote.id === first);
    expect(stored?.superseded_at).not.toBeNull();
  });

  it('two quote_order at once leave exactly one valid quote', async () => {
    const callId = fakeProviderId('call_race');
    await event(app, 'call_started', callId);
    const answers = await Promise.all([
      ask(app, callId, pickupArgs(1)),
      ask(app, callId, pickupArgs(3)),
    ]);
    expect(answers.map((res) => res.statusCode)).toEqual([200, 200]);

    const valid = (await quotesOfCall(tenantA, callId)).filter(
      (quote) => quote.superseded_at === null,
    );
    expect(valid).toHaveLength(1);
    const answered = answers.flatMap((res) => {
      const id: unknown = Reflect.get(Object(bodyOf(res)['result']), 'quote_id');
      return typeof id === 'string' ? [id] : [];
    });
    expect(answered).toContain(valid[0]?.id);
  });

  it('the eleventh quote of a call hands over to a human', async () => {
    const callId = fakeProviderId('call_limit');
    for (let index = 0; index < QUOTE_LIMIT; index += 1) {
      quoteIdOf(await ask(app, callId, pickupArgs(index + 1)));
    }
    const eleventh = await ask(app, callId, pickupArgs(1));
    expect(eleventh.statusCode).toBe(200);
    expect(eleventh.json()).toMatchObject({
      ok: true,
      result: { outcome: 'quote_limit_reached', next_step: 'hand_to_human' },
    });
    expect(bodyOf(eleventh)).not.toHaveProperty('summary');
    const quotes = await quotesOfCall(tenantA, callId);
    expect(quotes).toHaveLength(QUOTE_LIMIT);
    expect(quotes.filter((quote) => quote.superseded_at === null)).toEqual([]);
  });
});

describe('POST /api/voice/retell/functions — quote_order on a call it may not use', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('two restaurants: a call id of B asked by the agent of A is handed over, with no row at A, and the quote of B stays valid', async () => {
    const callId = fakeProviderId('call_foreign');
    expect((await event(app, 'call_started', callId, agentB)).statusCode).toBe(204);
    const quoteOfB = quoteIdOf(await ask(app, callId, pickupArgsOf(itemB), { agentId: agentB }));
    const quotesOfA = (await quotesOf(tenantA)).length;
    const quotesOfB = await quotesOf(tenantB);

    expectHandOver(await ask(app, callId, pickupArgs(), { agentId: agentA }));

    expect(await callRow(tenantA, callId)).toBeUndefined();
    expect(await quotesOf(tenantA)).toHaveLength(quotesOfA);
    expect(await quotesOf(tenantB)).toEqual(quotesOfB);
    expect((await quotesOf(tenantB)).find((quote) => quote.id === quoteOfB)).toMatchObject({
      superseded_at: null,
    });
  });

  it.each([
    ['invalid arguments', { phone: CALLER_SPOKEN }],
    ['a missing name', { contact_name: '.' }],
  ])(
    'two restaurants: %s from the agent of A on a call of B is handed over and leaves the quote of B valid',
    async (_label, change) => {
      const callId = fakeProviderId('call_foreign_change');
      const quoteOfB = quoteIdOf(await ask(app, callId, pickupArgsOf(itemB), { agentId: agentB }));
      const quotesOfA = (await quotesOf(tenantA)).length;

      expectHandOver(await ask(app, callId, { ...pickupArgs(), ...change }, { agentId: agentA }));

      const stored = (await quotesOf(tenantB)).find((quote) => quote.id === quoteOfB);
      expect(stored).toBeDefined();
      expect(stored?.superseded_at).toBeNull();
      expect(await callRow(tenantA, callId)).toBeUndefined();
      expect(await quotesOf(tenantA)).toHaveLength(quotesOfA);
    },
  );

  it('a call that has ended is handed over, with no quote', async () => {
    const callId = fakeProviderId('call_over');
    await event(app, 'call_started', callId);
    expect((await event(app, 'call_ended', callId)).statusCode).toBe(204);

    expectHandOver(await ask(app, callId, pickupArgs()));
    expect(await quotesOfCall(tenantA, callId)).toEqual([]);
  });

  // Der Anruf ist gerade von einer anderen Transaktion gesperrt: Der Server wartet nur kurz und uebergibt dann, lange
  // vor der harten Frist des Funktionsaufrufs.
  it('a locked call row is handed over with 200 within the deadline, without a quote', async () => {
    const callId = fakeProviderId('call_locked');
    await event(app, 'call_started', callId);
    const lines: string[] = [];
    const logged = buildVoiceApp({ log: collectingLog(lines) });
    const holder = await connectMigrator();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantA]);
      await holder.query(`select id from voice_calls where provider_call_id = $1 for update`, [
        callId,
      ]);

      const res = await ask(logged, callId, pickupArgs());

      expectHandOver(res);
      expect(res.statusCode).not.toBe(500);
      const events = logEntries(lines).map((entry) => entry['event']);
      expect(events).not.toContain('voice.check_deadline');
      expect(await quotesOfCall(tenantA, callId)).toEqual([]);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
      await logged.close();
    }
    expect(await quotesOfCall(tenantA, callId)).toEqual([]);
  });
});

describe('POST /api/voice/retell/functions — quote_order leaves no personal data in the log', () => {
  it('neither name, street, number, note nor a summary reaches the log', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const summaries: string[] = [];
    try {
      const callId = fakeProviderId('call_log');
      for (const args of [
        pickupArgs(),
        deliveryArgs(),
        { ...pickupArgs(), contact_name: '.' },
        { ...pickupArgs(), phone: CALLER_SPOKEN },
      ]) {
        const res = await ask(app, callId, args);
        const summary = bodyOf(res)['summary'];
        if (typeof summary === 'string') summaries.push(summary);
      }
      const spoken = { ...deliveryArgs(), contact_phone: CALLER_SPOKEN, note: NOTE };
      const res = await ask(app, fakeProviderId('call_log_spoken'), spoken, { phone: null });
      expect(bodyOf(res)['summary']).toContain(NOTE);
      summaries.push(String(bodyOf(res)['summary']));
    } finally {
      await app.close();
    }
    expect(summaries).toHaveLength(3);
    const log = withoutClock(lines.join('\n'));
    expect(log).toContain('quote_order');
    for (const secret of [
      NAME,
      STREET,
      NOTE,
      ...phoneForms(CALLER_SPOKEN),
      CALLER.slice(3),
      ...summaries,
    ]) {
      expect(log, secret).not.toContain(secret);
    }
  });
});

describe('POST /api/voice/retell/functions — a rejection of the core is answered like the check', () => {
  const POSTAL_OUTSIDE = '99949';
  let app: FastifyInstance;
  let tenantC: string;
  let agentC: string;
  let itemC: OrderableItem;

  beforeAll(async () => {
    app = buildVoiceApp();
    tenantC = (await seedTenant(migrator, { name: 'Test-Pizzeria Angebot Urlaub (erfunden)' })).id;
    await seedAlwaysOpen(migrator, tenantC);
    await seedIntakeTablet(migrator, tenantC);
    itemC = await seedOrderableItem(
      migrator,
      tenantC,
      (await seedMenuTree(migrator, tenantC)).categoryId,
      { name: 'Pizza Angebot Urlaub (erfunden)', priceCents: 990 },
    );
    agentC = (await seedVoiceAgent(migrator, tenantC)).providerAgentId;
  });

  afterAll(async () => {
    await app.close();
  });

  interface RejectionCase {
    readonly tenantId: string;
    readonly agentId: string;
    readonly valid: Record<string, unknown>;
    readonly rejected: Record<string, unknown>;
    readonly expected: Record<string, unknown>;
    readonly between?: () => Promise<void>;
  }

  // Erst ein gueltiges Angebot, dann die Ablehnung im selben Anruf: Die Antwort ist genau die der Pruefung des Kerns, es
  // entsteht keine Zeile, und das aeltere Angebot gilt nicht mehr.
  async function expectRejectedLikeTheCheck(c: RejectionCase): Promise<void> {
    const callId = fakeProviderId('call_rejected');
    const first = quoteIdOf(await ask(app, callId, c.valid, { agentId: c.agentId }));
    await c.between?.();

    const res = await ask(app, callId, c.rejected, { agentId: c.agentId });

    const args: QuoteOrderArgs = QuoteOrderArgsSchema.parse(c.rejected);
    const check = await withTenant(c.tenantId, (tx) => checkOrderQuote(tx, args, { now: T0 }));
    expect(check).toMatchObject(c.expected);
    expect(res.json()).toMatchObject({ ok: true, tool: 'quote_order' });
    expect(bodyOf(res)['result']).toEqual(check);
    expect(bodyOf(res)).not.toHaveProperty('summary');

    const quotes = await quotesOfCall(c.tenantId, callId);
    expect(quotes.map((quote) => quote.id)).toEqual([first]);
    expect(quotes[0]?.superseded_at).not.toBeNull();
  }

  it('an unknown item answers item_rejected not_found and makes the earlier quote invalid', async () => {
    await expectRejectedLikeTheCheck({
      tenantId: tenantA,
      agentId: agentA,
      valid: pickupArgs(),
      rejected: {
        order_type: 'pickup',
        items: [{ item_id: randomUUID(), variant_id: randomUUID(), quantity: 1 }],
        contact_name: NAME,
      },
      expected: {
        outcome: 'item_rejected',
        next_step: 'offer_alternative',
        error: 'not_found',
        item_index: 0,
      },
    });
  });

  it('an address outside the delivery area answers outside_area and makes the earlier quote invalid', async () => {
    await expectRejectedLikeTheCheck({
      tenantId: tenantA,
      agentId: agentA,
      valid: deliveryArgs(),
      rejected: {
        ...deliveryArgs(),
        delivery_address: {
          street: STREET,
          house_number: HOUSE_NUMBER,
          postal_code: POSTAL_OUTSIDE,
        },
      },
      expected: { outcome: 'outside_area', next_step: 'offer_alternative' },
    });
  });

  it('a restaurant closed in the meantime answers closed and makes the earlier quote invalid', async () => {
    await expectRejectedLikeTheCheck({
      tenantId: tenantC,
      agentId: agentC,
      valid: pickupArgsOf(itemC),
      rejected: pickupArgsOf(itemC),
      expected: { outcome: 'closed', next_step: 'inform_closed' },
      between: () =>
        seedClosure(migrator, tenantC, {
          kind: 'urlaub',
          dateFrom: '2026-12-01',
          dateTo: '2026-12-01',
        }),
    });
  });
});

describe('POST /api/voice/retell/functions — quote_order asks for the name as the restaurant has set it', () => {
  const POSTAL_N = '99943';
  let app: FastifyInstance;
  let tenantN: string;
  let agentN: string;
  let itemN: OrderableItem;

  beforeAll(async () => {
    app = buildVoiceApp();
    tenantN = (await seedTenant(migrator, { name: 'Test-Pizzeria Angebot Name (erfunden)' })).id;
    await setRequireNameTakeaway(migrator, tenantN, true);
    await seedAlwaysOpen(migrator, tenantN);
    await seedIntakeTablet(migrator, tenantN);
    itemN = await seedOrderableItem(
      migrator,
      tenantN,
      (await seedMenuTree(migrator, tenantN)).categoryId,
      { name: 'Pizza Angebot Name (erfunden)', priceCents: 990 },
    );
    await seedDeliveryZone(migrator, tenantN, {
      name: 'Testviertel Angebot Name (erfunden)',
      postalCode: POSTAL_N,
      deliveryTimeMinutes: 35,
      deliveryFeeCents: 250,
      minOrderCents: 0,
    });
    agentN = (await seedVoiceAgent(migrator, tenantN)).providerAgentId;
  });

  afterAll(async () => {
    await app.close();
  });

  function withoutName(
    orderType: 'pickup' | 'takeaway' | 'delivery',
    item: OrderableItem,
    postal: string,
  ): Record<string, unknown> {
    const base = {
      order_type: orderType,
      items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
    };
    return orderType === 'delivery'
      ? {
          ...base,
          delivery_address: { street: STREET, house_number: HOUSE_NUMBER, postal_code: postal },
        }
      : base;
  }

  async function expectAskName(tenantId: string, res: LightMyRequestResponse, callId: string) {
    expect(res.json()).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'name_missing', next_step: 'ask_name' },
    });
    expect(bodyOf(res)).not.toHaveProperty('summary');
    expect(await quotesOfCall(tenantId, callId)).toEqual([]);
  }

  it('a takeaway without a name asks for it when the restaurant expects a name', async () => {
    const callId = fakeProviderId('call_name_takeaway');
    const res = await ask(app, callId, withoutName('takeaway', itemN, POSTAL_N), {
      agentId: agentN,
    });
    await expectAskName(tenantN, res, callId);
  });

  it('a takeaway without a name is saved when the restaurant expects none', async () => {
    const callId = fakeProviderId('call_name_takeaway');
    const res = await ask(app, callId, withoutName('takeaway', itemA, POSTAL));
    expect(res.json()).toMatchObject({
      ok: true,
      result: { outcome: 'ok', order_type: 'takeaway', total_cents: PICKUP_TOTAL },
    });
    expect(await quotesOfCall(tenantA, callId)).toHaveLength(1);
  });

  it.each([
    ['pickup', true],
    ['pickup', false],
    ['delivery', true],
    ['delivery', false],
  ] as const)(
    'a %s without a name always asks for it (restaurant expects a name at takeaway: %s)',
    async (orderType, expectsName) => {
      const callId = fakeProviderId('call_name_always');
      const tenantId = expectsName ? tenantN : tenantA;
      const res = await ask(
        app,
        callId,
        withoutName(orderType, expectsName ? itemN : itemA, expectsName ? POSTAL_N : POSTAL),
        { agentId: expectsName ? agentN : agentA },
      );
      await expectAskName(tenantId, res, callId);
    },
  );
});

describe('POST /api/voice/retell/functions — a held call on the way without a new quote', () => {
  // Der Weg ohne neues Angebot (ungueltige Argumente) macht die aelteren Angebote ungueltig und wartet dafuer auf die
  // Zeile des Anrufs. Haelt sie gerade jemand, ist das Gespraech belegt: dieselbe Klasse wie beim Ablegen, nicht die
  // des Datenbankfehlers.
  it('is handed over with the class conversation_busy', async () => {
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const callId = fakeProviderId('call_held_supersede');
    const holder = await connectMigrator();
    try {
      await event(app, 'call_started', callId);
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantA]);
      await holder.query(`select id from voice_calls where provider_call_id = $1 for update`, [
        callId,
      ]);

      const res = await ask(app, callId, { ...pickupArgs(), phone: CALLER_SPOKEN });

      expectHandOver(res);
      const checks = logEntries(lines).filter(
        (entry) =>
          entry['tool'] === 'quote_order' &&
          (entry['event'] === 'voice.check' || entry['event'] === 'voice.check_slow'),
      );
      expect(checks).toEqual([
        expect.objectContaining({ outcome: 'check_failed', error_class: 'conversation_busy' }),
      ]);
      const failed = reports.filter((report) => report.kind === 'server.voice_check_failed');
      expect(failed).toEqual([expect.objectContaining({ error_type: 'conversation_busy' })]);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — invalid arguments of quote_order', () => {
  it('leave the field and the kind of error in the log, never the value', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const callId = fakeProviderId('call_invalid_fields');
    const secret = 'Geheimer Name (erfunden)\u0007';
    try {
      await event(app, 'call_started', callId);
      await ask(app, callId, { ...pickupArgs(), contact_name: secret });
      const checks = logEntries(lines).filter((entry) => entry['event'] === 'voice.check');
      expect(checks).toEqual([
        expect.objectContaining({
          outcome: 'invalid_arguments',
          invalid_fields: ['contact_name:invalid_format'],
        }),
      ]);
      expect(lines.join('\n')).not.toContain('Geheimer Name');
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — expected hand-overs reach the report path at most once', () => {
  it('five quote_order after the end and five on a foreign call leave at most one report per class', async () => {
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const over = fakeProviderId('call_over_many');
    const foreign = fakeProviderId('call_foreign_many');
    try {
      await event(app, 'call_started', over);
      expect((await event(app, 'call_ended', over)).statusCode).toBe(204);
      expect((await event(app, 'call_started', foreign, agentB)).statusCode).toBe(204);

      for (let index = 0; index < 5; index += 1) {
        expectHandOver(await ask(app, over, pickupArgs()));
      }
      for (let index = 0; index < 5; index += 1) {
        expectHandOver(await ask(app, foreign, pickupArgs(), { agentId: agentA }));
      }
    } finally {
      await app.close();
    }
    const ofClass = (errorType: string): number =>
      reports.filter((report) => report.error_type === errorType).length;
    expect(ofClass('call_ended')).toBeLessThanOrEqual(1);
    expect(ofClass('foreign_call')).toBeLessThanOrEqual(1);
  });
});

describe('POST /api/voice/retell/functions — quote_order after the business day is closed', () => {
  // T0 ist 11 Uhr in Berlin, nach jeder Tagesgrenze: Der Geschaeftstag ist der 1. Dezember.
  const TODAY = '2026-12-01';
  let tenantD: string;
  let agentD: string;
  let itemD: OrderableItem;

  beforeAll(async () => {
    tenantD = (await seedTenant(migrator, { name: 'Test-Pizzeria Angebot Abschluss (erfunden)' }))
      .id;
    await seedAlwaysOpen(migrator, tenantD);
    await seedIntakeTablet(migrator, tenantD);
    itemD = await seedOrderableItem(
      migrator,
      tenantD,
      (await seedMenuTree(migrator, tenantD)).categoryId,
      { name: 'Pizza Angebot Abschluss (erfunden)', priceCents: 990 },
    );
    agentD = (await seedVoiceAgent(migrator, tenantD)).providerAgentId;
  });

  async function closeToday(): Promise<void> {
    const owner = randomUUID();
    const closed = await withTenant(tenantD, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: TODAY, role: 'owner', actor: `user:${owner}`, closed_by: owner },
        { now: () => T0, newId: () => randomUUID() },
      ),
    );
    expect(closed).toMatchObject({ ok: true, business_date: TODAY });
  }

  it('answers day_closed, hands over, saves nothing, makes the earlier quote invalid and reports no mismatch', async () => {
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const callId = fakeProviderId('call_day_closed');
    try {
      const first = quoteIdOf(await ask(app, callId, pickupArgsOf(itemD), { agentId: agentD }));
      await closeToday();

      const res = await ask(app, callId, pickupArgsOf(itemD), { agentId: agentD });

      expect(res.json()).toMatchObject({
        tool: 'quote_order',
        result: { outcome: 'day_closed', next_step: 'hand_to_human' },
      });
      expectHandOver(res);
      const quotes = await quotesOfCall(tenantD, callId);
      expect(quotes.map((quote) => quote.id)).toEqual([first]);
      expect(quotes[0]?.superseded_at).not.toBeNull();
      const call = await callRow(tenantD, callId);
      if (call === undefined) throw new Error('Anruf fehlt');
      expect(await fromQuote(tenantD, first, call.id)).toMatchObject({ ok: false });
    } finally {
      await app.close();
    }
    expect(reports.map((report) => report.error_type)).not.toContain('QuoteRejectionMismatchError');
  });
});

describe('POST /api/voice/retell/functions — a name that is no name after cleaning', () => {
  // Ein Name, der erst nach dem Bereinigen der Satzzeichen mit einem Kombinationszeichen beginnt: Die Argumente nehmen
  // ihn an, der Entwurf des Angebots nicht. Die KI fragt nach dem Namen, statt an einen Menschen zu uebergeben.
  const NAME_WITH_LEADING_MARK = `. \u0301${NAME}`;

  it('asks for the name, saves nothing and reports no QuoteRejectionMismatchError', async () => {
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const callId = fakeProviderId('call_name_leading_mark');
    try {
      const res = await ask(app, callId, { ...pickupArgs(), contact_name: NAME_WITH_LEADING_MARK });

      expect(res.json()).toMatchObject({
        ok: true,
        tool: 'quote_order',
        result: { outcome: 'name_missing', next_step: 'ask_name' },
      });
      expect(bodyOf(res)).not.toHaveProperty('summary');
      expect(bodyOf(res)).not.toHaveProperty('next_step');
      expect(await quotesOfCall(tenantA, callId)).toEqual([]);
    } finally {
      await app.close();
    }
    expect(reports.map((report) => report.error_type)).not.toContain('QuoteRejectionMismatchError');
    expect(reports.filter((report) => report.kind === 'server.voice_check_failed')).toEqual([]);
  });
});

describe('POST /api/voice/retell/functions — expected hand-overs are throttled per restaurant', () => {
  const WINDOW_MS = 60_000;

  it('a quote_order after the end at B is reported in the window of A; a second one at A is counted in the next line', async () => {
    const clock = movableClock(T0);
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      deps: clock.deps,
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const overA = fakeProviderId('call_over_tenant_a');
    const overB = fakeProviderId('call_over_tenant_b');
    try {
      await event(app, 'call_started', overA);
      expect((await event(app, 'call_ended', overA)).statusCode).toBe(204);
      await event(app, 'call_started', overB, agentB);
      expect((await event(app, 'call_ended', overB, agentB)).statusCode).toBe(204);

      expectHandOver(await ask(app, overA, pickupArgs()));
      expectHandOver(await ask(app, overB, pickupArgsOf(itemB), { agentId: agentB }));
      expectHandOver(await ask(app, overA, pickupArgs()));
      clock.advance(WINDOW_MS);
      expectHandOver(await ask(app, overA, pickupArgs(), { ts: TS + WINDOW_MS }));
    } finally {
      await app.close();
    }
    const ended = reports.filter(
      (report) => report.kind === 'server.voice_check_failed' && report.error_type === 'call_ended',
    );
    expect(ended.map((report) => report.tenant_id)).toEqual([tenantA, tenantB, tenantA]);

    const counted = (tenantId: string): readonly unknown[] =>
      logEntries(lines)
        .filter((entry) => entry['tenant_id'] === tenantId && 'suppressed' in entry)
        .map((entry) => entry['suppressed']);
    expect(counted(tenantA).at(-1)).toBe(1);
    expect(counted(tenantB).filter((suppressed) => suppressed !== 0)).toEqual([]);
  });
});
