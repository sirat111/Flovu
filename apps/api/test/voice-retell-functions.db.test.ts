import type { OrderCheckPort } from '@fluvo/module-voice';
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
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { VoiceOptions } from '../src/routes/voice-retell.js';
import { movableClock } from './helpers/clock.js';
import {
  FAKE_PHONE,
  FAKE_PHONE_OTHER,
  KEY_CURRENT,
  KEY_FOREIGN,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  TRANSCRIPT_MARKER,
  collectingLog,
  fingerprint,
  logEntries,
  phoneSpellings,
  postRetell,
  retellCall,
  retellSignature,
  type SignedPost,
} from './helpers/retell.js';
import { searchableFor } from './helpers/control-values.js';

// Funktionsaufrufe der KI von Retell (`POST /api/voice/retell/functions`), ohne Retell-Konto mit selbst signierten
// Bodies. Gleiche Reihenfolge wie die Ereignisse, dazu eine Drossel je Restaurant; danach die Pruef-Funktionen aus
// V1 unter dem Tenant des Agenten. Die Rufnummer kommt aus dem signierten Anruf, nie aus den Argumenten. Eine harte
// Frist fuehrt zu „an einen Menschen uebergeben“. Antwort ist ein JSON-Objekt. Erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
// Ein gemerkter Kunde von A; die Nummer im Format E.164, wie Retell sie schickt.
const CUSTOMER_PHONE = '+493023125061';
const CUSTOMER_STREET = 'Telefonweg (erfunden)';
const MAX_ANSWER_CHARS = 15_000;

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
let agentA: string;
let agentB: string;
let revokedAgentA: string;
let itemA: OrderableItem;
let customerA: string;

function buildVoiceApp(
  overrides: Partial<BuildAppOptions> = {},
  voice: Partial<VoiceOptions> = {},
): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS, ...voice },
    ...overrides,
  });
}

function functionBody(
  name: string,
  args: unknown,
  agentId: string,
  opts: { readonly callId?: string; readonly call?: Record<string, unknown> } = {},
): string {
  return JSON.stringify({
    name,
    args,
    call: retellCall(opts.callId ?? fakeProviderId('call_fn'), agentId, opts.call ?? {}),
  });
}

// Ein Anruf ganz ohne Nummer (Web-Call): weder `from_number` noch `user_number`.
function webCall(): Record<string, unknown> {
  return {
    call_type: 'web_call',
    from_number: undefined,
    to_number: undefined,
    retell_llm_dynamic_variables: undefined,
  };
}

// Eine Frist, die der Test ablaufen laesst, sobald die Arbeit an der Stelle angekommen ist, die er pruefen will: ohne
// Uhr und ohne Wartezeit.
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

async function ask(
  app: FastifyInstance,
  name: string,
  args: unknown,
  agentId: string,
  opts: { readonly callId?: string; readonly call?: Record<string, unknown> } = {},
): Promise<LightMyRequestResponse> {
  return postRetell(app, RETELL_FUNCTIONS_URL, {
    raw: functionBody(name, args, agentId, opts),
    ts: TS,
  });
}

function resultOf(res: LightMyRequestResponse): Record<string, unknown> {
  const body: unknown = res.json();
  const result =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'result') : undefined;
  if (typeof result !== 'object' || result === null) throw new Error('Antwort ohne Ergebnis');
  return Object.fromEntries(Object.entries(result));
}

function countFor(tenantId: string, query: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(query, [tenantId]);
    return res.rows[0]?.n ?? 0;
  });
}

const QUOTE_COUNT = 'select count(*)::int as n from order_quotes where tenant_id = $1';
const ORDER_COUNT = 'select count(*)::int as n from orders where tenant_id = $1';

function pickupArgs(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
    contact_name: 'Testkunde Notfall (erfunden)',
  };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Funktionen A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Funktionen B (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  await seedAlwaysOpen(migrator, tenantB);
  const treeA = await seedMenuTree(migrator, tenantA);
  itemA = await seedOrderableItem(migrator, tenantA, treeA.categoryId, {
    name: 'Pizza Telefon A',
    priceCents: 990,
  });
  const treeB = await seedMenuTree(migrator, tenantB);
  await seedOrderableItem(migrator, tenantB, treeB.categoryId, { name: 'Lasagne Gegenstück' });
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
  revokedAgentA = (
    await seedVoiceAgent(migrator, tenantA, { revokedAt: new Date('2026-11-20T08:00:00.000Z') })
  ).providerAgentId;
  customerA = randomUUID();
  await runAsTenant(migrator, tenantA, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, '+49 30 23125 061', '493023125061', 'Testkunde Telefon (erfunden)', $3,
               '61Z', '99Z61', null, null, now(), now())`,
      [customerA, tenantA, CUSTOMER_STREET],
    );
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — checks of the right restaurant', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers a menu check of A with the answer of the check, as a JSON object', async () => {
    const res = await ask(app, 'check_menu_item', { query: 'Pizza Telefon A' }, agentA);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.json()).toMatchObject({
      ok: true,
      tool: 'check_menu_item',
      result: { outcome: 'found', item_id: itemA.itemId, price_cents: 990 },
    });
    expect(res.body.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
  });

  it('the agent of B asking for an item of A finds nothing', async () => {
    const res = await ask(app, 'check_menu_item', { query: 'Pizza Telefon A' }, agentB);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'not_found' } });
    expect(res.body).not.toContain(itemA.itemId);
  });

  it('finds the remembered customer of A by the number in the signed call', async () => {
    const res = await ask(app, 'get_customer_by_phone', { order_type: 'delivery' }, agentA, {
      call: { from_number: CUSTOMER_PHONE, retell_llm_dynamic_variables: undefined },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: true,
      result: { outcome: 'found', next_step: 'proceed' },
    });
    expect(res.body).not.toContain(customerA);
  });

  it('falls back to the user_number variable of the signed call', async () => {
    const res = await ask(app, 'get_customer_by_phone', { order_type: 'delivery' }, agentA, {
      call: {
        from_number: undefined,
        retell_llm_dynamic_variables: { user_number: CUSTOMER_PHONE },
      },
    });
    expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'found' } });
  });

  it('the agent of B with the number of a customer of A finds nobody', async () => {
    const res = await ask(app, 'get_customer_by_phone', { order_type: 'delivery' }, agentB, {
      call: { from_number: CUSTOMER_PHONE },
    });
    expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'not_found' } });
    expect(res.body).not.toContain(customerA);
    expect(res.body).not.toContain(CUSTOMER_STREET);
  });

  it('a number in the arguments does not count', async () => {
    const withoutNumber = await ask(
      app,
      'get_customer_by_phone',
      { order_type: 'delivery' },
      agentA,
      { call: webCall() },
    );
    expect(withoutNumber.json()).toMatchObject({ ok: true, result: { outcome: 'no_number' } });
    const numberInArgs = await ask(
      app,
      'get_customer_by_phone',
      { phone: CUSTOMER_PHONE },
      agentA,
      {
        call: webCall(),
      },
    );
    expect(numberInArgs.statusCode).toBe(200);
    expect(numberInArgs.json()).toMatchObject({
      ok: false,
      error: 'invalid_arguments',
      next_step: 'retry_call',
    });
    expect(numberInArgs.body).not.toContain(customerA);
  });

  it('an unknown function is handed to a human without echoing its name', async () => {
    const res = await ask(app, 'rabatt_geben_unecht', {}, agentA);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: false,
      error: 'unknown_tool',
      next_step: 'hand_to_human',
    });
    expect(res.body).not.toContain('rabatt_geben_unecht');
  });
});

describe('POST /api/voice/retell/functions — rejections', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('every rejected signature gets the same 401', async () => {
    const raw = functionBody('check_menu_item', { query: 'Pizza Telefon A' }, agentA);
    const changed = raw.replace('Pizza Telefon A', 'Pizza Telefon B');
    const valid = retellSignature(raw, KEY_CURRENT, TS);
    const cases: ReadonlyArray<readonly [string, SignedPost]> = [
      ['no header', { raw, ts: TS, header: null }],
      ['a malformed header', { raw, ts: TS, header: valid.replace('d=', 'h=') }],
      ['a foreign key', { raw, ts: TS, key: KEY_FOREIGN }],
      ['an expired timestamp', { raw, ts: TS - 300_001 }],
      ['a body changed by one byte after signing', { raw: changed, signedRaw: raw, ts: TS }],
      ['an unsigned body that is no JSON', { raw: '{kein json', ts: TS, header: null }],
    ];
    const prints = new Set<string>();
    for (const [label, post] of cases) {
      const res = await postRetell(app, RETELL_FUNCTIONS_URL, post);
      expect(res.statusCode, label).toBe(401);
      expect(res.json(), label).toEqual({ error: 'unauthorized' });
      prints.add(fingerprint(res));
    }
    expect(prints.size).toBe(1);
  });

  // Signiert heisst: Retell wartet mitten im Gespraech auf eine Antwort. Ein Body, den der Server nicht lesen kann,
  // endet darum in der Uebergabe an einen Menschen statt in einem 400, der die KI ohne Satz liesse.
  it('a signed body that is no JSON or has the wrong shape is handed to a human', async () => {
    const prints = new Set<string>();
    for (const raw of [
      '{kein json',
      '"check_menu_item"',
      JSON.stringify({ name: 'check_menu_item', args: {} }),
      JSON.stringify({
        name: 'check_menu_item',
        args: {},
        call: { call_id: 'x', agent_id: 'a b' },
      }),
    ]) {
      const res = await postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
      expect(res.statusCode, raw.slice(0, 30)).toBe(200);
      expect(res.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
      prints.add(fingerprint(res));
    }
    expect(prints.size).toBe(1);
  });

  // Ueber der Grenze laesst sich die Signatur nicht pruefen, ohne den Body zu lesen. Die Antwort ist dieselbe feste
  // Uebergabe wie oben, ohne jeden Wert: Ein Absender ohne Schluessel erfaehrt daraus nichts, und ein echter, sehr
  // langer Anruf bleibt nicht ohne Satz.
  it('a body above the size limit is handed to a human as well', async () => {
    const raw = functionBody('get_opening_state', {}, agentA, {
      call: { transcript: 'x'.repeat(2 * 1024 * 1024) },
    });
    const res = await postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
  });

  // Ein gueltig signierter Aufruf kommt von Retell mitten im Gespraech: Jede Antwort ausser 200 liesse die KI ohne
  // Satz dastehen. Darum uebergibt sie auch bei unbekanntem oder widerrufenem Agenten an das Restaurant.
  it('an unknown and a revoked agent get the same hand-over to a human', async () => {
    const unknown = await ask(app, 'get_opening_state', {}, fakeProviderId('agent_unbekannt'));
    const revoked = await ask(app, 'get_opening_state', {}, revokedAgentA);
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
    expect(fingerprint(revoked)).toBe(fingerprint(unknown));
  });

  // Der Notfall-Agent darf keine Funktionen fuers Restaurant ausloesen: Mit seiner Agent-ID antwortet die Route genau
  // wie bei einem unbekannten Agenten, und es entsteht weder ein Angebot noch eine Bestellung.
  it('an active fallback agent is refused like an unknown agent, with no quote and no order', async () => {
    const tenantF = (
      await seedTenant(migrator, { name: 'Test-Pizzeria Funktionen Notfall (erfunden)' })
    ).id;
    await seedAlwaysOpen(migrator, tenantF);
    const treeF = await seedMenuTree(migrator, tenantF);
    const itemF = await seedOrderableItem(migrator, tenantF, treeF.categoryId, {
      name: 'Pizza Notfall',
      priceCents: 990,
    });
    const orderAgentF = (await seedVoiceAgent(migrator, tenantF)).providerAgentId;
    const fallbackAgentF = (await seedVoiceAgent(migrator, tenantF, { role: 'fallback' }))
      .providerAgentId;
    const app = buildVoiceApp();
    const callId = fakeProviderId('call_fn_fallback');
    try {
      // Ein gueltiges Angebot ueber den Bestell-Agenten, das ein Angreifer ueber den Notfall-Agenten bestaetigen wollte.
      const quote = await ask(app, 'quote_order', pickupArgs(itemF), orderAgentF, { callId });
      const quoteId = resultOf(quote)['quote_id'];

      // Gleiche Antwort wie bei einem unbekannten Agenten, fuer eine Pruefung, ein Angebot und eine Bestellung.
      for (const [name, args] of [
        ['get_opening_state', {}],
        ['quote_order', pickupArgs(itemF)],
        ['create_order', { quote_id: quoteId }],
      ] as const) {
        const viaFallback = await ask(app, name, args, fallbackAgentF, { callId });
        const viaUnknown = await ask(app, name, args, fakeProviderId('agent_unbekannt'), {
          callId,
        });
        expect(viaFallback.statusCode, name).toBe(viaUnknown.statusCode);
        expect(fingerprint(viaFallback), name).toBe(fingerprint(viaUnknown));
      }
    } finally {
      await app.close();
    }
    // Nur das eine Angebot des Bestell-Agenten, keine Bestellung.
    expect(await countFor(tenantF, QUOTE_COUNT)).toBe(1);
    expect(await countFor(tenantF, ORDER_COUNT)).toBe(0);
  });
});

describe('POST /api/voice/retell/functions — a conversation that goes round in circles', () => {
  const invalid = { note: 'ohne Gericht' };

  it('makes the AI talk to the caller after one silent retry, per call and restaurant', async () => {
    const app = buildVoiceApp();
    await app.ready();
    const callId = fakeProviderId('call_loop');
    const askInvalid = async (agentId: string, id: string): Promise<unknown> =>
      (await ask(app, 'check_menu_item', invalid, agentId, { callId: id })).json();

    expect(await askInvalid(agentA, callId)).toMatchObject({ next_step: 'retry_call', say: '' });
    expect(await askInvalid(agentA, callId)).toMatchObject({
      error: 'invalid_arguments',
      next_step: 'ask_which_item',
      say: expect.stringMatching(/\?$/),
    });
    // Weder ein anderes Gespräch noch dieselbe Kennung bei einem anderen Restaurant zählt mit.
    expect(await askInvalid(agentA, fakeProviderId('call_loop'))).toMatchObject({
      next_step: 'retry_call',
    });
    expect(await askInvalid(agentB, callId)).toMatchObject({ next_step: 'retry_call' });
    await app.close();
  });
});

describe('POST /api/voice/retell/functions — deadline, latency and throttle', () => {
  it('a check that misses the hard deadline is handed to a human', async () => {
    const deadline = manualDeadline();
    const never = new Promise<never>(() => undefined);
    const hanging: OrderCheckPort = {
      checkMenuItem: () => {
        deadline.expire();
        return never;
      },
      expectsContactName: () => never,
      isRestaurantPhone: () => never,
      checkDeliveryAddress: () => never,
      checkOpeningState: () => never,
      findKnownCustomer: () => never,
      saveQuote: () => never,
      supersedeQuotes: () => never,
      openCallbackTicket: () => never,
      createOrder: () => never,
    };
    const app = buildVoiceApp({}, { checkPortFor: () => hanging, sleep: deadline.sleep });
    try {
      const res = await ask(app, 'check_menu_item', { query: 'Pizza Telefon A' }, agentA);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        ok: false,
        tool: 'check_menu_item',
        error: 'check_failed',
        next_step: 'hand_to_human',
      });
    } finally {
      await app.close();
    }
  });

  it('a deadline that has passed before the work begins starts no work at all', async () => {
    let lookups = 0;
    const app = buildVoiceApp(
      {},
      {
        resolveAgent: async () => {
          lookups += 1;
          return null;
        },
        sleep: async () => undefined,
      },
    );
    try {
      const res = await ask(app, 'check_menu_item', { query: 'Pizza Telefon A' }, agentA);
      expect(res.json()).toMatchObject({
        ok: false,
        tool: 'check_menu_item',
        next_step: 'hand_to_human',
      });
      expect(lookups).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('a missed deadline goes to the report path once per window, without personal data', async () => {
    const reports: ErrorReport[] = [];
    const deadline = manualDeadline();
    const app = buildVoiceApp(
      { errorReporter: () => ({ report: (report) => void reports.push(report) }) },
      {
        resolveAgent: () => {
          deadline.expire();
          return new Promise<never>(() => undefined);
        },
        sleep: deadline.sleep,
      },
    );
    try {
      for (let i = 0; i < 3; i += 1) {
        await ask(app, 'get_customer_by_phone', { order_type: 'delivery' }, agentA);
      }
    } finally {
      await app.close();
    }
    const missed = reports.filter((report) => report.kind === 'server.voice_check_deadline');
    expect(missed).toEqual([
      expect.objectContaining({ route: RETELL_FUNCTIONS_URL, error_type: 'deadline' }),
    ]);
    expect(searchableFor(JSON.stringify(reports), '23125')).not.toContain('23125');
  });

  it('a check slower than 150 ms gets one log line with tool, duration and call id only', async () => {
    const lines: string[] = [];
    let first = true;
    const app = buildVoiceApp(
      { log: collectingLog(lines) },
      {
        elapsedMs: () => {
          const value = first ? 0 : 200;
          first = false;
          return value;
        },
      },
    );
    const callId = fakeProviderId('call_slow');
    try {
      const res = await ask(app, 'get_opening_state', {}, agentA, { callId });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    const slow = logEntries(lines).filter((entry) => entry['event'] === 'voice.check_slow');
    expect(slow).toEqual([
      expect.objectContaining({ tool: 'get_opening_state', ms: 200, call_id: callId }),
    ]);
  });

  it('a check within 150 ms gets no slow line', async () => {
    const lines: string[] = [];
    let first = true;
    const app = buildVoiceApp(
      { log: collectingLog(lines) },
      {
        elapsedMs: () => {
          const value = first ? 0 : 100;
          first = false;
          return value;
        },
      },
    );
    const callId = fakeProviderId('call_fast');
    try {
      expect((await ask(app, 'get_opening_state', {}, agentA, { callId })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
    expect(lines.join('\n')).toContain(callId);
    expect(lines.join('\n')).not.toContain('voice.check_slow');
  });

  // Gebremst wird mit der Uebergabe an einen Menschen statt mit 429: Der Anrufer bleibt nie ohne Antwort.
  it('throttles per restaurant with a hand-over: a busy A does not slow down B', async () => {
    const app = buildVoiceApp({
      voiceTenantThrottle: {
        limit: 100,
        tenantLimit: 2,
        windowMs: 60_000,
        maxKeys: 100,
        globalLimit: 1_000,
      },
    });
    try {
      const answers: LightMyRequestResponse[] = [];
      for (let i = 0; i < 3; i += 1) {
        answers.push(await ask(app, 'get_opening_state', {}, agentA));
      }
      expect(answers.map((res) => res.statusCode)).toEqual([200, 200, 200]);
      expect(answers[1]?.json()).toMatchObject({ ok: true });
      expect(answers[2]?.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
      expect((await ask(app, 'get_opening_state', {}, agentB)).json()).toMatchObject({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('a lookup of the agent that hangs is cut off by the same deadline', async () => {
    const deadline = manualDeadline();
    const app = buildVoiceApp(
      {},
      {
        resolveAgent: () => {
          deadline.expire();
          return new Promise<never>(() => undefined);
        },
        sleep: deadline.sleep,
      },
    );
    try {
      const res = await ask(app, 'check_menu_item', { query: 'Pizza Telefon A' }, agentA);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        ok: false,
        tool: 'check_menu_item',
        error: 'check_failed',
        next_step: 'hand_to_human',
      });
    } finally {
      await app.close();
    }
  });

  it('a lookup that fails hands over to a human and logs only the class of the error', async () => {
    const lines: string[] = [];
    const callId = fakeProviderId('call_fail');
    const app = buildVoiceApp(
      { log: collectingLog(lines) },
      {
        resolveAgent: async () => {
          throw new TypeError(`Verbindung weg bei ${FAKE_PHONE} (erfunden)`);
        },
      },
    );
    try {
      const res = await ask(app, 'get_opening_state', {}, agentA, { callId });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
    } finally {
      await app.close();
    }
    const failed = logEntries(lines).filter((entry) => entry['event'] === 'voice.function_failed');
    expect(failed).toEqual([
      expect.objectContaining({ call_id: callId, error_class: 'TypeError' }),
    ]);
    expect(lines.join('\n')).not.toContain('Verbindung weg');
  });

  it('a call that fails only after the deadline still leaves a log line with its class', async () => {
    const lines: string[] = [];
    const callId = fakeProviderId('call_late');
    let fail: (error: Error) => void = () => undefined;
    const deadline = manualDeadline();
    const app = buildVoiceApp(
      { log: collectingLog(lines) },
      {
        resolveAgent: () => {
          deadline.expire();
          return new Promise<never>((_resolve, reject) => {
            fail = reject;
          });
        },
        sleep: deadline.sleep,
      },
    );
    try {
      const res = await ask(app, 'get_opening_state', {}, agentA, { callId });
      expect(res.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
      fail(new RangeError('spaet (erfunden)'));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      await app.close();
    }
    const late = logEntries(lines).filter(
      (entry) => entry['event'] === 'voice.function_failed_late',
    );
    expect(late).toEqual([expect.objectContaining({ call_id: callId, error_class: 'RangeError' })]);
  });

  it('a fast answer stops the deadline timer', async () => {
    const signals: AbortSignal[] = [];
    const app = buildVoiceApp(
      {},
      {
        sleep: (_ms, signal) => {
          signals.push(signal);
          return new Promise<void>(() => undefined);
        },
      },
    );
    try {
      const res = await ask(app, 'get_opening_state', {}, agentA);
      expect(res.json()).toMatchObject({ ok: true });
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — the report path', () => {
  it('reports a failed check with its class, an unknown agent and an unreadable call', async () => {
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const failing: OrderCheckPort = {
      checkMenuItem: async () => {
        throw new TypeError(`Zeile mit ${FAKE_PHONE} (erfunden)`);
      },
      isRestaurantPhone: async () => false,
      expectsContactName: async () => {
        throw new TypeError('nicht gebraucht');
      },
      checkDeliveryAddress: async () => {
        throw new TypeError('nicht gebraucht');
      },
      checkOpeningState: async () => {
        throw new TypeError('nicht gebraucht');
      },
      findKnownCustomer: async () => {
        throw new TypeError('nicht gebraucht');
      },
      saveQuote: async () => {
        throw new TypeError('nicht gebraucht');
      },
      openCallbackTicket: async () => {
        throw new Error('not expected here');
      },
      supersedeQuotes: async () => {
        throw new TypeError('nicht gebraucht');
      },
      createOrder: async () => {
        throw new TypeError('nicht gebraucht');
      },
    };
    const app = buildVoiceApp(
      {
        log: collectingLog(lines),
        errorReporter: () => ({ report: (report) => void reports.push(report) }),
      },
      { checkPortFor: () => failing },
    );
    try {
      const failed = await ask(app, 'check_menu_item', { query: 'Pizza Telefon A' }, agentA);
      expect(failed.json()).toMatchObject({ ok: false, error: 'check_failed' });
      await ask(app, 'get_opening_state', {}, fakeProviderId('agent_unbekannt'));
      await postRetell(app, RETELL_FUNCTIONS_URL, { raw: '{kein json', ts: TS });
      await postRetell(app, RETELL_FUNCTIONS_URL, { raw: '{kein json', ts: TS });
    } finally {
      await app.close();
    }
    expect(reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'server.voice_check_failed',
          error_type: 'TypeError',
          route: RETELL_FUNCTIONS_URL,
          tenant_id: tenantA,
        }),
        expect.objectContaining({
          kind: 'server.voice_agent_unknown',
          route: RETELL_FUNCTIONS_URL,
        }),
      ]),
    );
    expect(reports.filter((r) => r.kind === 'server.voice_check_failed')).toHaveLength(1);
    expect(
      logEntries(lines).filter((e) => e['event'] === 'voice.function_unreadable'),
    ).toHaveLength(1);
    expect(searchableFor(JSON.stringify(reports), '23125')).not.toContain('23125');
    expect(lines.join('\n')).not.toContain('Zeile mit');
  });
});

describe('POST /api/voice/retell/functions — no personal data in log or answer', () => {
  it('phone numbers and transcript in every field never reach the log or the answer', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const callId = fakeProviderId('call_pii');
    const answers: string[] = [];
    try {
      const call = {
        metadata: { phone: FAKE_PHONE, note: TRANSCRIPT_MARKER },
        retell_llm_dynamic_variables: { user_number: FAKE_PHONE, note: TRANSCRIPT_MARKER },
      };
      const calls: ReadonlyArray<readonly [string, unknown]> = [
        ['get_customer_by_phone', {}],
        ['get_customer_by_phone', { phone: FAKE_PHONE_OTHER }],
        ['check_menu_item', { query: TRANSCRIPT_MARKER }],
        ['validate_address', { street: TRANSCRIPT_MARKER, postal_code: '99Z42' }],
        ['quote_order', { order_type: 'pickup', items: [], note: FAKE_PHONE_OTHER }],
        // Name und Adresse sind Argumente von `quote_order` (ADR 0070); die Rufnummer bleibt eins zu viel.
        [
          'quote_order',
          {
            order_type: 'delivery',
            items: [],
            contact_name: TRANSCRIPT_MARKER,
            contact_phone: FAKE_PHONE_OTHER,
            delivery_address: {
              street: TRANSCRIPT_MARKER,
              house_number: '12',
              postal_code: '99Z42',
            },
          },
        ],
        [TRANSCRIPT_MARKER, { phone: FAKE_PHONE }],
      ];
      for (const [name, args] of calls) {
        const res = await ask(app, name, args, agentA, { callId, call });
        answers.push(res.body);
      }
      const unknownAgent = await ask(app, 'get_customer_by_phone', {}, fakeProviderId('agent_x'), {
        call,
      });
      answers.push(unknownAgent.body);
    } finally {
      await app.close();
    }
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
      .join('\n');
    expect(log).toContain(callId);
    for (const haystack of [log, answers.join('\n')]) {
      expect(haystack).not.toContain(TRANSCRIPT_MARKER);
      for (const spelling of [...phoneSpellings(FAKE_PHONE), ...phoneSpellings(FAKE_PHONE_OTHER)]) {
        expect(haystack).not.toContain(spelling);
      }
      expect(haystack).not.toContain(KEY_CURRENT);
    }
  });
});
