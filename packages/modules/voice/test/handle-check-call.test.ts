import { expectsContactName, type OrderCheckContext } from '@fluvo/core';
import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type CheckCall,
  type CheckCallContext,
  type CheckCallDeps,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  ORDER_CHECK_NAMES,
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  type OrderCheckAnswer,
  type OrderCheckName,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { draftOfCall } from './helpers/quote-draft.js';

// Der Weg eines Funktionsaufrufs der KI: Name und rohe Argumente → Zod → Kern → Sprechtext. Gemeldet wird je Aufruf nur
// Funktion, Ergebnis-Code, Dauer und Anruf-ID. Weder Meldung noch Antwort noch die Liste der abgelehnten Argumente
// enthalten je Rufnummer, Name oder Adresse (Regel 8). Der Kern ist hier durch ein Testdoppel ersetzt; seine eigenen
// Tests laufen gegen die Datenbank. Erfundene, erkennbar unechte Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const ZONE = '44444444-4444-4444-8444-444444444444';

const PHONE = '+49 30 23125 042';
const PHONE_DIGITS = '23125';
const STREET = 'Teststraße (erfunden)';
const NAME = 'Testkunde Geheim (erfunden)';
const SECRETS = [PHONE, PHONE_DIGITS, STREET, 'Teststraße', NAME, 'Geheim'];

const CALL_ID = 'call_test_0042';
const NOW = new Date('2026-10-06T10:00:00.000Z');
const CTX: CheckCallContext = { callId: CALL_ID, now: NOW, callerPhone: PHONE };

// Erfolgreiche Argumente je Funktion; Personendaten nur dort, wo die Funktion sie tragen darf.
const VALID_ARGS: Record<OrderCheckName, unknown> = {
  check_menu_item: { query: 'Pizza Margherita', size: 'groß' },
  quote_order: {
    order_type: 'delivery',
    items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 1 }],
    contact_name: 'Testkund',
    delivery_address: { street: 'Erfundene Gasse', house_number: '12', postal_code: '99901' },
  },
  validate_address: { street: STREET, house_number: '42Z' },
  get_opening_state: {},
  get_customer_by_phone: { order_type: 'delivery' },
};

// Ungueltige Argumente je Funktion, jeweils mit Personendaten in einem Feld, das nicht hingehoert.
const INVALID_ARGS: Record<OrderCheckName, unknown> = {
  check_menu_item: { query: 'Pizza', phone: PHONE, note: STREET },
  quote_order: {
    order_type: 'delivery',
    items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 1 }],
    contact_name: NAME,
    phone: PHONE,
    delivery_address: { postal_code: '99901', street: STREET, house_number: '42Z' },
  },
  validate_address: { street: STREET, house_number: 42, name: NAME },
  get_opening_state: { caller: PHONE },
  get_customer_by_phone: { order_type: 'delivery', phone: PHONE },
};

interface Recorder {
  readonly deps: CheckCallDeps;
  readonly reports: OrderCheckReport[];
  readonly calls: { readonly fn: keyof OrderCheckPort; readonly args: readonly unknown[] }[];
}

// Ein Testdoppel des Kerns: liefert feste Ergebnisse oder wirft mit Personendaten in der Meldung.
function recorder(mode: 'answer' | 'throw'): Recorder {
  const reports: OrderCheckReport[] = [];
  const calls: { fn: keyof OrderCheckPort; args: readonly unknown[] }[] = [];
  const boom = (): never => {
    throw new Error(`database said: ${PHONE} ${STREET} ${NAME}`);
  };
  const checks: OrderCheckPort = {
    checkMenuItem: async (...args) => {
      calls.push({ fn: 'checkMenuItem', args });
      if (mode === 'throw') boom();
      return {
        outcome: 'found',
        next_step: 'proceed',
        item_id: ITEM,
        variant_id: VARIANT,
        item_name: 'Pizza Margherita',
        variant_name: 'groß (32 cm)',
        price_cents: 950,
        option_ids: [],
        option_names: [],
        removed_ingredient_ids: [],
        removed_names: [],
      };
    },
    // Die Namensregel des Kerns mit einem Restaurant, das beim Mitnehmen keinen Namen erwartet.
    isRestaurantPhone: async () => false,
    expectsContactName: async (orderType) => expectsContactName(orderType, false),
    checkDeliveryAddress: async (...args) => {
      calls.push({ fn: 'checkDeliveryAddress', args });
      if (mode === 'throw') boom();
      return {
        outcome: 'in_area',
        next_step: 'proceed',
        zone_id: ZONE,
        zone_name: 'Testviertel-Mitte (erfunden)',
        delivery_fee_cents: 250,
        min_order_cents: 1500,
        delivery_time_minutes: 35,
        postal_code: '99901',
        city_district: 'Testviertel-Mitte (erfunden)',
      };
    },
    checkOpeningState: async (...args) => {
      calls.push({ fn: 'checkOpeningState', args });
      if (mode === 'throw') boom();
      return { outcome: 'open', next_step: 'proceed', open_until: '22:00' };
    },
    findKnownCustomer: async (...args) => {
      calls.push({ fn: 'findKnownCustomer', args });
      if (mode === 'throw') boom();
      return {
        outcome: 'found',
        next_step: 'proceed',
        street: STREET,
      };
    },
    saveQuote: async (...args) => {
      calls.push({ fn: 'saveQuote', args });
      if (mode === 'throw') boom();
      // Wie der echte Port: festgeschrieben wird erst, wenn das Siegel die Antwort angenommen hat.
      const [, , seal] = args;
      const saved = {
        outcome: 'ok',
        next_step: 'proceed',
        order_type: 'delivery',
        quote_id: '33333333-3333-4333-8333-333333333333',
        lines: [
          {
            item_index: 0,
            item_name: 'Pizza Margherita',
            variant_name: 'groß (32 cm)',
            quantity: 1,
            line_total_cents: 950,
            choice_names: [],
            option_names: [],
            removed_names: [],
          },
        ],
        subtotal_cents: 950,
        delivery_fee_cents: 250,
        total_cents: 1200,
        promised_minutes: 35,
      } as const;
      return seal(saved, draftOfCall(args[0])) ? saved : { unavailable: 'not_sealed' };
    },
    // Ungueltige Argumente von `quote_order` machen die aelteren Angebote des Gespraechs ungueltig (ADR 0070).
    openCallbackTicket: async () => {
      throw new Error('not expected here');
    },
    supersedeQuotes: async (...args) => {
      calls.push({ fn: 'supersedeQuotes', args });
    },
    createOrder: async (...args) => {
      calls.push({ fn: 'createOrder', args });
      throw new Error('createOrder not expected here');
    },
  };
  // Monotone Uhr: jeder Aufruf 7 ms spaeter.
  let clock = 1000;
  return {
    deps: {
      checks,
      report: (entry) => reports.push(entry),
      elapsedMs: () => (clock += 7),
      startedMs: 1000,
      checkAnswer: checkAnswerBySchema,
      expired: () => false,
      repeats: createCallRepeats().of('tenant', CALL_ID),
    },
    reports,
    calls,
  };
}

// Die Pruef-Funktionen und `quote_order` antworten immer; nur `create_order` kann ohne Antwort enden.
async function handleCheckCall(
  call: CheckCall,
  ctx: CheckCallContext,
  deps: CheckCallDeps,
): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall(call, ctx, deps);
  if ('unavailable' in answer) throw new Error('a check always answers');
  return answer;
}

function expectNoSecrets(value: unknown, label: string): void {
  const text = JSON.stringify(value);
  for (const secret of SECRETS) expect(text, `${label}: ${secret}`).not.toContain(secret);
}

function expectValidAnswer(answer: OrderCheckAnswer, label: string): void {
  expect(OrderCheckAnswerSchema.safeParse(answer).success, label).toBe(true);
}

// Ein gescheiterter Aufruf nennt dazu die Klasse des Fehlers, nie seine Meldung.
function expectOneReport(
  rec: Recorder,
  tool: OrderCheckName | 'unknown',
  outcome: string,
  extra: Partial<Pick<OrderCheckReport, 'error_class' | 'invalid_fields'>> = {},
): void {
  expect(rec.reports).toHaveLength(1);
  const [report] = rec.reports;
  expect(OrderCheckReportSchema.safeParse(report).success).toBe(true);
  expect(report).toEqual({ tool, outcome, ms: expect.any(Number), call_id: CALL_ID, ...extra });
  expect(report?.ms).toBeGreaterThanOrEqual(0);
}

describe('handleCheckCall: success', () => {
  it.each(ORDER_CHECK_NAMES)('%s answers with the result and a sentence', async (tool) => {
    const rec = recorder('answer');
    const answer = await handleCheckCall({ name: tool, args: VALID_ARGS[tool] }, CTX, rec.deps);
    expectValidAnswer(answer, tool);
    expect(answer).toMatchObject({ ok: true, tool });
    expect(rec.calls).toHaveLength(1);
    const outcome = answer.ok ? answer.result.outcome : 'none';
    expectOneReport(rec, tool, outcome);
    expectNoSecrets(rec.reports, `${tool} report`);
    expect(JSON.stringify(answer), `${tool} answer`).not.toContain(PHONE);
    expect(JSON.stringify(answer), `${tool} answer`).not.toContain(PHONE_DIGITS);
  });

  it('measures the duration with the clock it is given', async () => {
    const rec = recorder('answer');
    await handleCheckCall({ name: 'get_opening_state', args: {} }, CTX, rec.deps);
    expect(rec.reports[0]?.ms).toBe(7);
  });

  it('hands the clock and the number of the server to the core, never values from the arguments', async () => {
    const rec = recorder('answer');
    await handleCheckCall(
      { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
      CTX,
      rec.deps,
    );
    await handleCheckCall(
      { name: 'check_menu_item', args: VALID_ARGS.check_menu_item },
      CTX,
      rec.deps,
    );
    const expected: OrderCheckContext = { now: NOW, callerPhone: PHONE };
    expect(rec.calls[0]).toEqual({ fn: 'findKnownCustomer', args: [expected] });
    expect(rec.calls[1]).toEqual({
      fn: 'checkMenuItem',
      args: [{ query: 'Pizza Margherita', size: 'groß' }, expected],
    });
  });

  it('says nothing to the caller without a number or a remembered customer', async () => {
    for (const outcome of ['no_number', 'not_found'] as const) {
      const rec = recorder('answer');
      const deps: CheckCallDeps = {
        ...rec.deps,
        checks: {
          ...rec.deps.checks,
          findKnownCustomer: async () => ({ outcome, next_step: 'proceed' }),
        },
      };
      const answer = await handleCheckCall(
        { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
        CTX,
        deps,
      );
      expectValidAnswer(answer, outcome);
      expect(answer, outcome).toMatchObject({ ok: true, say: '' });
    }
  });

  it('treats a call without a number as a normal case', async () => {
    const rec = recorder('answer');
    const answer = await handleCheckCall(
      { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
      { ...CTX, callerPhone: null },
      rec.deps,
    );
    expect(answer.ok).toBe(true);
    expect(rec.calls[0]).toEqual({
      fn: 'findKnownCustomer',
      args: [{ now: NOW, callerPhone: null }],
    });
  });
});

describe('handleCheckCall: asking for the size', () => {
  // Der Kern findet zu „Pizza Probe“ zwei Groessen und keine passende; der Satz haengt nur davon ab, ob der Gast eine
  // Groesse genannt hatte.
  function withTwoSizes(): CheckCallDeps {
    const rec = recorder('answer');
    return {
      ...rec.deps,
      checks: {
        ...rec.deps.checks,
        checkMenuItem: async (args) => ({
          outcome: 'size_unknown',
          next_step: 'ask_size',
          item_id: ITEM,
          item_name: `${args.query ?? 'Pizza Probe'} (erfunden)`,
          sizes: [
            { variant_id: VARIANT, name: 'klein (26 cm)' },
            { variant_id: ZONE, name: 'groß (32 cm)' },
          ],
        }),
      },
    };
  }

  it('asks only for the size of the dish when the caller named no size', async () => {
    const answer = await handleCheckCall(
      { name: 'check_menu_item', args: { query: 'Pizza Probe' } },
      CTX,
      withTwoSizes(),
    );
    expectValidAnswer(answer, 'no size');
    expect(answer).toMatchObject({ ok: true, say: 'Pizza Probe (erfunden), welche Größe?' });
  });

  // Nennt der Gast zwei Gerichte in einem Satz, kommen zwei Fragen nach der Groesse; jede sagt, welches Gericht sie meint.
  it('tells two dishes apart when both need a size', async () => {
    const deps = withTwoSizes();
    const says: string[] = [];
    for (const query of ['Pizza Probe', 'Pasta Probe']) {
      const answer = await handleCheckCall({ name: 'check_menu_item', args: { query } }, CTX, deps);
      says.push(answer.ok ? answer.say : '');
    }
    expect(says).toEqual([
      'Pizza Probe (erfunden), welche Größe?',
      'Pasta Probe (erfunden), welche Größe?',
    ]);
  });

  // Fragt der Gast zurueck, welche Groessen es gibt, ruft die KI mit der Kennung des Gerichts erneut auf; derselbe kurze
  // Satz kaeme sonst in einer Schleife.
  it.each([
    [{ query: 'Pizza Probe' }, false],
    [{ item_id: ITEM }, true],
    [{ item_id: ITEM, size: 'unpassend' }, true],
    [{ query: 'Pizza Probe', size: 'unpassend' }, true],
  ])('asks briefly only on the first mention without a size: %j', async (args, namesSizes) => {
    const answer = await handleCheckCall({ name: 'check_menu_item', args }, CTX, withTwoSizes());
    expectValidAnswer(answer, JSON.stringify(args));
    const say = answer.ok ? answer.say : '';
    expect(say.includes('klein (26 cm)') && say.includes('groß (32 cm)')).toBe(namesSizes);
    if (!namesSizes) expect(say).toBe('Pizza Probe (erfunden), welche Größe?');
  });

  it('names the sizes when the size the caller named fits none', async () => {
    const answer = await handleCheckCall(
      { name: 'check_menu_item', args: { query: 'Pizza Probe', size: 'riesig' } },
      CTX,
      withTwoSizes(),
    );
    expectValidAnswer(answer, 'unknown size');
    const say = answer.ok ? answer.say : '';
    expect(say).toContain('klein (26 cm)');
    expect(say).toContain('groß (32 cm)');
  });
});

// Ohne Bestellart rechnet der Kern mit Lieferung, und der Preis kann je Bestellart verschieden sein. Den Betrag nennt der
// Satz deshalb erst, wenn der Aufruf die Bestellart traegt.
describe('handleCheckCall: price only with a known order type', () => {
  it('confirms the dish without an amount when the call carries no order type', async () => {
    const rec = recorder('answer');
    const answer = await handleCheckCall(
      { name: 'check_menu_item', args: { query: 'Pizza Margherita', size: 'groß' } },
      CTX,
      rec.deps,
    );
    expectValidAnswer(answer, 'no order type');
    expect(answer).toMatchObject({ ok: true, say: 'Pizza Margherita, groß (32 cm), notiert.' });
  });

  it.each(['pickup', 'delivery'] as const)(
    'names the amount when the call carries the order type %s',
    async (orderType) => {
      const rec = recorder('answer');
      const answer = await handleCheckCall(
        {
          name: 'check_menu_item',
          args: { query: 'Pizza Margherita', size: 'groß', order_type: orderType },
        },
        CTX,
        rec.deps,
      );
      expectValidAnswer(answer, orderType);
      const say = answer.ok ? answer.say : '';
      expect(say).toContain('kostet');
      expect(say).toMatch(/9,50\s?€/);
    },
  );
});

describe('handleCheckCall: remembered customer', () => {
  it.each([{}, { order_type: 'pickup' }, { order_type: 'unclear' }, { order_type: '' }])(
    'keeps quiet about a remembered customer before a delivery is certain: %j',
    async (args) => {
      const rec = recorder('answer');
      const answer = await handleCheckCall({ name: 'get_customer_by_phone', args }, CTX, rec.deps);
      expect(answer).toEqual({
        ok: true,
        tool: 'get_customer_by_phone',
        result: { outcome: 'not_available_yet', next_step: 'proceed' },
        say: '',
      });
      expect(rec.calls).toEqual([]);
      expectOneReport(rec, 'get_customer_by_phone', 'not_available_yet');
    },
  );

  it('gives the AI only a sentence with the street to confirm', async () => {
    const rec = recorder('answer');
    const answer = await handleCheckCall(
      { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
      CTX,
      rec.deps,
    );
    expectValidAnswer(answer, 'customer');
    expect(JSON.stringify(answer)).not.toContain(NAME);
    expect(JSON.stringify(answer)).not.toContain('"name"');
    expect(answer).toMatchObject({
      ok: true,
      tool: 'get_customer_by_phone',
      result: { outcome: 'found', next_step: 'proceed' },
    });
    if (!answer.ok) return;
    expect(answer.say).toContain(STREET);
    expect(JSON.stringify(answer.result)).not.toContain(STREET);
    expect(answer.say).not.toContain('Geheim');
  });
});

describe('handleCheckCall: invalid arguments', () => {
  it.each(ORDER_CHECK_NAMES)('%s rejects them without asking the core to check', async (tool) => {
    const rec = recorder('answer');
    const answer = await handleCheckCall({ name: tool, args: INVALID_ARGS[tool] }, CTX, rec.deps);
    expectValidAnswer(answer, tool);
    expect(answer).toMatchObject({ ok: false, tool, error: 'invalid_arguments' });
    // Die KI korrigiert ihren Aufruf; dem Anrufer ist dazu nichts zu sagen.
    expect(answer).toMatchObject({ next_step: 'retry_call', say: '' });
    // Nur `quote_order` macht dabei die aelteren Angebote des Gespraechs ungueltig; gerechnet wird nichts.
    expect(rec.calls.map((call) => call.fn)).toEqual(
      tool === 'quote_order' ? ['supersedeQuotes'] : [],
    );
    if (answer.ok || answer.error !== 'invalid_arguments') throw new Error('expected rejection');
    // Die Meldung nennt Feld und Art des Fehlers, wie die Antwort an die KI, nie einen Wert.
    const fields = answer.issues.map((issue) => `${issue.path}:${issue.code}`);
    expect(fields.length).toBeGreaterThan(0);
    expectOneReport(rec, tool, 'invalid_arguments', { invalid_fields: fields });
    expectNoSecrets(answer, `${tool} answer`);
    expectNoSecrets(rec.reports, `${tool} report`);
  });

  // Ein erfundener Feldname kann selbst eine Rufnummer sein; gemeldet wird nur, dass es ein unbekanntes Feld gab.
  it('never reports the name of a field the AI made up', async () => {
    const rec = recorder('answer');
    const args = {
      order_type: 'delivery',
      items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 1 }],
      delivery_address: { postal_code: '99901', [PHONE]: 'x' },
      [PHONE]: 'x',
    };
    await handleCheckCall({ name: 'quote_order', args }, CTX, rec.deps);
    expect(rec.reports[0]?.invalid_fields).toEqual(
      expect.arrayContaining([':unrecognized_keys', 'delivery_address:unrecognized_keys']),
    );
    expect(JSON.stringify(rec.reports)).not.toContain(PHONE);
  });

  // Derselbe Name zweimal fiele sonst still auf ein Extra zusammen.
  it('lets the AI correct an extra said twice instead of checking it', async () => {
    const rec = recorder('answer');
    const answer = await handleCheckCall(
      { name: 'check_menu_item', args: { query: 'Pizza Probe', extras: ['Käse', 'Käse'] } },
      CTX,
      rec.deps,
    );
    expect(answer).toMatchObject({
      ok: false,
      error: 'invalid_arguments',
      next_step: 'retry_call',
    });
    expect(rec.calls).toEqual([]);
  });

  it('names a rejected argument only by path and code', async () => {
    const rec = recorder('answer');
    const answer = await handleCheckCall(
      { name: 'validate_address', args: INVALID_ARGS.validate_address },
      CTX,
      rec.deps,
    );
    if (answer.ok || answer.error !== 'invalid_arguments') throw new Error('expected rejection');
    expect(answer.issues.length).toBeGreaterThan(0);
    for (const issue of answer.issues) expect(Object.keys(issue).sort()).toEqual(['code', 'path']);
    expect(answer.issues).toContainEqual({ path: 'house_number', code: 'invalid_type' });
  });

  // Ohne Pfad wuesste die KI nicht, welches Feld sie berichtigen soll.
  it('names the field that is missing', async () => {
    const rec = recorder('answer');
    const call = { name: 'check_menu_item', args: { size: 'groß' } };
    const answer = await handleCheckCall(call, CTX, rec.deps);
    if (answer.ok || answer.error !== 'invalid_arguments') throw new Error('expected rejection');
    expect(answer.issues).toEqual([{ path: 'query', code: 'custom' }]);
    expect(rec.calls).toEqual([]);
  });

  // Was der Gast nicht gesagt hat, schickt das Sprachmodell gern leer mit; die Menge gehoert erst ans Angebot.
  it.each([
    [{ query: 'Vesuvio', item_id: null, size: '', variant_id: null, order_type: '' }],
    [{ query: 'Vesuvio', extras: null, without: [], choice_ids: null, option_ids: null }],
    [{ query: 'Vesuvio', extras: ['', ' '], without: [null], removed_ingredient_ids: [''] }],
    [{ query: ' Vesuvio ', quantity: 2 }],
  ])('drops what was not said: %j', async (args) => {
    const rec = recorder('answer');
    const answer = await handleCheckCall({ name: 'check_menu_item', args }, CTX, rec.deps);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'found' } });
    const [passed] = rec.calls[0]?.args ?? [];
    expect(passed).toMatchObject({ query: 'Vesuvio' });
    expect(Object.keys(passed ?? {}).sort()).not.toEqual(
      expect.arrayContaining(['item_id', 'size', 'variant_id', 'order_type', 'quantity']),
    );
  });

  // Ein Wunsch in einem unbekannten Feld ginge sonst still verloren.
  it.each([{ note: 'schön scharf' }, { choice: 'Penne' }, { extras: [7] }, { size: 32 }])(
    'still rejects what it cannot read: %j',
    async (more) => {
      const rec = recorder('answer');
      const args = { query: 'Vesuvio', ...more };
      const answer = await handleCheckCall({ name: 'check_menu_item', args }, CTX, rec.deps);
      expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
      expect(rec.calls).toEqual([]);
    },
  );

  it('rejects arguments that are no object at all', async () => {
    for (const args of [null, 'Pizza', 42, [PHONE]]) {
      const rec = recorder('answer');
      const answer = await handleCheckCall({ name: 'check_menu_item', args }, CTX, rec.deps);
      expect(answer, JSON.stringify(args)).toMatchObject({ ok: false, error: 'invalid_arguments' });
      expectNoSecrets(answer, JSON.stringify(args));
    }
  });
});

describe('handleCheckCall: failure in the core', () => {
  it.each(ORDER_CHECK_NAMES)(
    '%s hands over to a person and keeps the message to itself',
    async (tool) => {
      const rec = recorder('throw');
      const answer = await handleCheckCall({ name: tool, args: VALID_ARGS[tool] }, CTX, rec.deps);
      expectValidAnswer(answer, tool);
      expect(answer).toMatchObject({
        ok: false,
        tool,
        error: 'check_failed',
        next_step: 'hand_to_human',
      });
      expectOneReport(rec, tool, 'check_failed', { error_class: 'Error' });
      expectNoSecrets(answer, `${tool} answer`);
      expectNoSecrets(rec.reports, `${tool} report`);
    },
  );
});

describe('handleCheckCall: get_opening_state while closed', () => {
  it('names the next opening as seen from the time of the call', async () => {
    const rec = recorder('answer');
    const deps: CheckCallDeps = {
      ...rec.deps,
      checks: {
        ...rec.deps.checks,
        checkOpeningState: async () => ({
          outcome: 'closed',
          next_step: 'inform_closed',
          reopens_at: '2026-10-06T15:00:00.000Z',
          timezone: 'Europe/Berlin',
        }),
      },
    };
    const sayAt = async (now: string): Promise<unknown> => {
      const ctx = { ...CTX, now: new Date(now) };
      return Reflect.get(
        await handleCheckCall({ name: 'get_opening_state', args: {} }, ctx, deps),
        'say',
      );
    };
    expect(await sayAt('2026-10-06T10:00:00.000Z')).toContain('heute um 17:00 Uhr');
    expect(await sayAt('2026-10-05T10:00:00.000Z')).toContain('morgen um 17:00 Uhr');
    expect(await sayAt('2026-10-04T10:00:00.000Z')).toContain('am Dienstag um 17:00 Uhr');
  });
});

describe('handleCheckCall: answer checked before it leaves', () => {
  it('lets no field through that the answer does not know', async () => {
    const rec = recorder('answer');
    const leaky = {
      outcome: 'open',
      next_step: 'proceed',
      open_until: '22:00',
      phone_display: PHONE,
    } as const;
    const deps: CheckCallDeps = {
      ...rec.deps,
      checks: { ...rec.deps.checks, checkOpeningState: async () => leaky },
    };
    const answer = await handleCheckCall({ name: 'get_opening_state', args: {} }, CTX, deps);
    expectValidAnswer(answer, 'leaky');
    expect(answer).toMatchObject({ ok: false, error: 'check_failed', next_step: 'hand_to_human' });
    expect(JSON.stringify(answer)).not.toContain(PHONE);
    expectOneReport(rec, 'get_opening_state', 'check_failed', {
      error_class: 'invalid_answer',
    });
  });
});

describe('handleCheckCall: report', () => {
  it('passes an error of the report on to the caller once, without reporting a second time', async () => {
    const rec = recorder('answer');
    let reported = 0;
    const deps: CheckCallDeps = {
      ...rec.deps,
      report: () => {
        reported += 1;
        throw new Error('report sink down');
      },
    };
    await expect(
      handleCheckCall({ name: 'get_opening_state', args: {} }, CTX, deps),
    ).rejects.toThrow();
    expect(reported).toBe(1);
  });

  it('names a thrown value that is no error as such', async () => {
    const rec = recorder('answer');
    const deps: CheckCallDeps = {
      ...rec.deps,
      checks: {
        ...rec.deps.checks,
        checkOpeningState: async () => {
          throw `${PHONE} ${STREET}`;
        },
      },
    };
    const answer = await handleCheckCall({ name: 'get_opening_state', args: {} }, CTX, deps);
    expect(answer).toMatchObject({ ok: false, error: 'check_failed' });
    expectOneReport(rec, 'get_opening_state', 'check_failed', { error_class: 'non_error' });
    expectNoSecrets(rec.reports, 'non-error report');
  });
});

describe('handleCheckCall: unknown function', () => {
  it('answers typed and never repeats the name it was given', async () => {
    const rec = recorder('answer');
    const answer = await handleCheckCall(
      { name: `lookup ${PHONE} ${STREET}`, args: { phone: PHONE } },
      CTX,
      rec.deps,
    );
    expectValidAnswer(answer, 'unknown');
    expect(answer).toMatchObject({ ok: false, error: 'unknown_tool', next_step: 'hand_to_human' });
    expect(rec.calls).toHaveLength(0);
    expectOneReport(rec, 'unknown', 'unknown_tool');
    expectNoSecrets(answer, 'unknown answer');
    expectNoSecrets(rec.reports, 'unknown report');
  });

  it('does not take a name of an object property for a function', async () => {
    for (const name of ['toString', 'constructor', '__proto__']) {
      const rec = recorder('answer');
      const answer = await handleCheckCall({ name, args: {} }, CTX, rec.deps);
      expect(answer, name).toMatchObject({ ok: false, error: 'unknown_tool' });
    }
  });
});
