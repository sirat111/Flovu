import { expectsContactName } from '@fluvo/core';
import {
  checkAnswerBySchema,
  handleFunctionCall,
  type CheckCallContext,
  type CheckCallDeps,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// `quote_order` legt ein Angebot ab (ADR 0070): Zod an der Grenze, Name bereinigt, bei Lieferung Strasse und Hausnummer
// verlangt, dann das Ablegen am Port und die Zusammenfassung zum Vorlesen. Fragt die KI nach Name oder Strasse oder ruft
// sie mit ungueltigen Argumenten auf, hat sich die Bestellung geaendert: Der Handler macht dann die aelteren Angebote des
// Gespraechs ungueltig. Die Obergrenze je Gespraech uebergibt an einen Menschen. Die Rufnummer kommt nur vom Server.
// Weder Meldung noch Liste der abgelehnten Argumente nennen einen Wert. Der Kern ist durch ein Testdoppel ersetzt.
// Erfundene, erkennbar unechte Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_ID = '44444444-4444-4444-8444-444444444444';

const PHONE = '+49 30 23125 401';
const NAME = 'Testkund';
const STREET = 'Erfundene Gasse';
const HOUSE_NUMBER = '12';

const CALL_ID = 'call_test_0401';
const NOW = new Date('2026-12-01T10:00:00.000Z');
const CTX: CheckCallContext = { callId: CALL_ID, now: NOW, callerPhone: PHONE };

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const euro = (cents: number): string => EURO.format(cents / 100);

const POSITION = { item_id: ITEM, variant_id: VARIANT, quantity: 2 } as const;

const PICKUP = { order_type: 'pickup', items: [POSITION], contact_name: NAME } as const;
const DELIVERY = {
  order_type: 'delivery',
  items: [POSITION],
  contact_name: NAME,
  delivery_address: { street: STREET, house_number: HOUSE_NUMBER, postal_code: '99901' },
} as const;

const LINE = {
  item_index: 0,
  item_name: 'Pizza Testfall (erfunden)',
  variant_name: 'groß',
  quantity: 2,
  line_total_cents: 2400,
  choice_names: [],
} as const;

const SAVED_PICKUP: SavedOrderQuoteCheck = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'pickup',
  quote_id: QUOTE_ID,
  lines: [LINE],
  subtotal_cents: 2400,
  delivery_fee_cents: null,
  total_cents: 2400,
  promised_minutes: 20,
};

const SAVED_DELIVERY: SavedOrderQuoteCheck = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'delivery',
  quote_id: QUOTE_ID,
  lines: [LINE],
  subtotal_cents: 2400,
  delivery_fee_cents: 250,
  total_cents: 2650,
  promised_minutes: 35,
};

type PortCall = { readonly fn: keyof OrderCheckPort; readonly args: readonly unknown[] };

interface Recorder {
  readonly deps: CheckCallDeps;
  readonly reports: OrderCheckReport[];
  readonly calls: PortCall[];
}

function unused(): never {
  throw new Error('not used here');
}

// Ein Testdoppel des Kerns: Ablegen liefert `saved` und ruft wie der echte Port das Siegel, bevor es ein Angebot
// festschreibt; Abloesen merkt sich nur den Aufruf. `sealing: false` legt ab, ohne das Siegel zu rufen.
function recorder(saved: SavedOrderQuoteCheck = SAVED_PICKUP, sealing = true): Recorder {
  const reports: OrderCheckReport[] = [];
  const calls: PortCall[] = [];
  const checks: OrderCheckPort = {
    checkMenuItem: async () => unused(),
    // Die Namensregel des Kerns mit einem Restaurant, das beim Mitnehmen keinen Namen erwartet.
    expectsContactName: async (orderType) => expectsContactName(orderType, false),
    checkDeliveryAddress: async () => unused(),
    checkOpeningState: async () => unused(),
    findKnownCustomer: async () => unused(),
    saveQuote: async (...args) => {
      calls.push({ fn: 'saveQuote', args });
      const [, , seal] = args;
      if (sealing && saved.outcome === 'ok' && !seal(saved)) return { unavailable: 'not_sealed' };
      return saved;
    },
    supersedeQuotes: async (...args) => {
      calls.push({ fn: 'supersedeQuotes', args });
    },
    createOrder: async () => unused(),
  };
  let clock = 1000;
  return {
    deps: {
      checks,
      report: (entry) => reports.push(entry),
      elapsedMs: () => (clock += 7),
      startedMs: 1000,
      checkAnswer: checkAnswerBySchema,
      expired: () => false,
    },
    reports,
    calls,
  };
}

async function quote(args: unknown, rec: Recorder): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall({ name: 'quote_order', args }, CTX, rec.deps);
  if ('unavailable' in answer) throw new Error('quote_order always answers');
  return answer;
}

function callsTo(rec: Recorder, fn: keyof OrderCheckPort): readonly PortCall[] {
  return rec.calls.filter((call) => call.fn === fn);
}

function expectValidAnswer(answer: OrderCheckAnswer, label: string): void {
  expect(OrderCheckAnswerSchema.safeParse(answer).success, label).toBe(true);
}

function expectOneReport(rec: Recorder, outcome: string): void {
  expect(rec.reports).toHaveLength(1);
  const [report] = rec.reports;
  expect(OrderCheckReportSchema.safeParse(report).success).toBe(true);
  expect(report).toEqual({
    tool: 'quote_order',
    outcome,
    ms: expect.any(Number),
    call_id: CALL_ID,
  });
}

// Die aelteren Angebote des Gespraechs werden genau einmal ungueltig gemacht, mit der Anruf-ID des Servers; abgelegt
// wird nichts.
function expectSupersededOnly(rec: Recorder): void {
  expect(callsTo(rec, 'saveQuote')).toEqual([]);
  const supersede = callsTo(rec, 'supersedeQuotes');
  expect(supersede).toHaveLength(1);
  expect(supersede[0]?.args[0]).toMatchObject({ callId: CALL_ID });
}

function summaryOf(answer: OrderCheckAnswer): string {
  const summary: unknown = Reflect.get(answer, 'summary');
  if (typeof summary !== 'string') throw new Error('Antwort ohne Zusammenfassung');
  return summary;
}

describe('quote_order saves the quote', () => {
  it('answers with the number of the quote, a sentence and the summary', async () => {
    const rec = recorder();
    const answer = await quote(PICKUP, rec);

    expectValidAnswer(answer, 'pickup');
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'ok', next_step: 'proceed', quote_id: QUOTE_ID, total_cents: 2400 },
    });
    const summary = summaryOf(answer);
    expect(summary).toContain(NAME);
    expect(summary).toContain(euro(2400));
    expectOneReport(rec, 'ok');
  });

  it('hands the server values to the port: call id, clock and the transmitted number', async () => {
    const rec = recorder();
    await quote(PICKUP, rec);

    const saves = callsTo(rec, 'saveQuote');
    expect(saves).toHaveLength(1);
    expect(saves[0]?.args[0]).toMatchObject({ order_type: 'pickup', contact_name: NAME });
    expect(saves[0]?.args[1]).toEqual({ callId: CALL_ID, now: NOW, callerPhone: PHONE });
  });

  it('never puts a number into the arguments it hands to the port', async () => {
    const rec = recorder();
    await quote(PICKUP, rec);
    const [save] = callsTo(rec, 'saveQuote');
    expect(save).toBeDefined();
    expect(JSON.stringify(save?.args[0] ?? null)).not.toContain('23125');
  });

  it('a delivery summary names street and house number', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(DELIVERY, rec);

    expectValidAnswer(answer, 'delivery');
    expect(summaryOf(answer)).toContain(`${STREET} ${HOUSE_NUMBER}`);
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toMatchObject({
      delivery_address: { street: STREET, house_number: HOUSE_NUMBER, postal_code: '99901' },
    });
  });

  it('the report names neither the name, the street nor the summary', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(DELIVERY, rec);
    const text = JSON.stringify(rec.reports);
    for (const secret of [NAME, STREET, PHONE, summaryOf(answer)]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});

describe('quote_order cleans up the name', () => {
  it.each([`${NAME}.`, ` ${NAME} `, ` ${NAME}. `])(
    'hands %j to the port as the plain name',
    async (spoken) => {
      const rec = recorder();
      const answer = await quote({ ...PICKUP, contact_name: spoken }, rec);
      expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok' } });
      expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toMatchObject({ contact_name: NAME });
    },
  );

  it.each([
    ['pickup', '.'],
    ['pickup', ''],
    ['delivery', '.'],
    ['delivery', ''],
    // Nach dem Bereinigen beginnt der Name mit einem Kombinationszeichen: kein gueltiger Name fuer den Entwurf.
    ['pickup', `. \u0301${NAME}`],
    ['delivery', `. \u0301${NAME}`],
  ] as const)('a %s with the name %j asks for the name', async (orderType, spoken) => {
    const rec = recorder();
    const base = orderType === 'pickup' ? PICKUP : DELIVERY;
    const answer = await quote({ ...base, contact_name: spoken }, rec);

    expectValidAnswer(answer, spoken);
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'name_missing', next_step: 'ask_name' },
    });
    expect(answer).not.toHaveProperty('summary');
    if (answer.ok) expect(answer.say.length).toBeGreaterThan(0);
    expectSupersededOnly(rec);
    expectOneReport(rec, 'name_missing');
  });
});

describe('quote_order needs the full address for a delivery', () => {
  it.each([
    ['without a street', { house_number: HOUSE_NUMBER, postal_code: '99901' }],
    ['without a house number', { street: STREET, postal_code: '99901' }],
    ['with only a postal code', { postal_code: '99901' }],
  ])('a delivery %s asks for the street', async (label, address) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: address }, rec);

    expectValidAnswer(answer, label);
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'street_missing', next_step: 'ask_street' },
    });
    expect(answer).not.toHaveProperty('summary');
    expectSupersededOnly(rec);
    expectOneReport(rec, 'street_missing');
  });

  it('a delivery without any address asks for the postal code', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(
      { order_type: 'delivery', items: [POSITION], contact_name: NAME },
      rec,
    );

    expectValidAnswer(answer, 'without address');
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'address_missing', next_step: 'ask_postal_code' },
    });
    expect(answer).not.toHaveProperty('summary');
    expectSupersededOnly(rec);
    expectOneReport(rec, 'address_missing');
  });
});

describe('quote_order rejects what the server sets', () => {
  it.each([
    ['contact_phone', '+49 30 23125 411'],
    ['total_cents', 2399],
    ['expected_total_cents', 2398],
    ['quote_id', OTHER_ID],
    ['conversation_ref', OTHER_ID],
  ] as const)(
    '%s is invalid_arguments without the value and makes older quotes invalid',
    async (field, value) => {
      const rec = recorder();
      const answer = await quote({ ...PICKUP, [field]: value }, rec);

      expectValidAnswer(answer, field);
      expect(answer).toMatchObject({
        ok: false,
        tool: 'quote_order',
        error: 'invalid_arguments',
        next_step: 'retry_call',
        say: '',
      });
      if (answer.ok || answer.error !== 'invalid_arguments') throw new Error('expected rejection');
      expect(JSON.stringify(answer.issues)).not.toContain(String(value));
      expect(JSON.stringify(answer)).not.toContain(String(value));
      expectSupersededOnly(rec);
      expectOneReport(rec, 'invalid_arguments');
    },
  );

  it('arguments that are no object make older quotes invalid as well', async () => {
    const rec = recorder();
    const answer = await quote(null, rec);
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
    expectSupersededOnly(rec);
  });
});

describe('quote_order at the limit of the conversation', () => {
  it('quote_limit_reached hands over to a human, without a summary', async () => {
    const rec = recorder({ outcome: 'quote_limit_reached', next_step: 'hand_to_human' });
    const answer = await quote(PICKUP, rec);

    expectValidAnswer(answer, 'limit');
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'quote_limit_reached', next_step: 'hand_to_human' },
    });
    expect(answer).not.toHaveProperty('summary');
    if (answer.ok) expect(answer.say.length).toBeGreaterThan(0);
    expectOneReport(rec, 'quote_limit_reached');
  });
});

// Ein Angebot entsteht nur ueber das Siegel: Der Port schreibt es erst fest, wenn die Antwort darauf gebaut ist und ihre
// Pruefung bestanden hat. Ein Angebot ohne Siegel ist ein Fehler im Port, keine Antwort.
describe('quote_order only answers with a quote that passed its seal', () => {
  it('a quote saved without the seal hands over instead of answering', async () => {
    const rec = recorder(SAVED_PICKUP, false);
    const answer = await quote(PICKUP, rec);

    expectValidAnswer(answer, 'unsealed');
    expect(answer).toMatchObject({
      ok: false,
      tool: 'quote_order',
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(rec.reports[0]).toMatchObject({ outcome: 'check_failed' });
  });
});
