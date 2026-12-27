import { expectsContactName } from '@fluvo/core';
import {
  createCallRepeats,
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
import { draftOfCall } from './helpers/quote-draft.js';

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
  option_names: [],
  removed_names: [],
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
    isRestaurantPhone: async () => false,
    expectsContactName: async (orderType) => expectsContactName(orderType, false),
    checkDeliveryAddress: async () => unused(),
    checkOpeningState: async () => unused(),
    findKnownCustomer: async () => unused(),
    saveQuote: async (...args) => {
      calls.push({ fn: 'saveQuote', args });
      const [quoted, , seal] = args;
      if (
        sealing &&
        (saved.outcome === 'ok' || saved.outcome === 'combo_hint') &&
        !seal(saved, draftOfCall(quoted))
      ) {
        return { unavailable: 'not_sealed' };
      }
      return saved;
    },
    openCallbackTicket: async () => unused(),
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
      repeats: createCallRepeats().of('tenant', 'call'),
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
    ...(outcome === 'invalid_arguments' ? { invalid_fields: expect.any(Array) } : {}),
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

// Die KI kennt die gemerkte Adresse nicht (ADR 0074 B5): Sie schickt nur das Merkmal, nachgeschlagen wird am Port.
describe('quote_order with the remembered address', () => {
  const { delivery_address: _address, ...WITHOUT_ADDRESS } = DELIVERY;

  it('hands the mark to the port instead of asking for the address', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...WITHOUT_ADDRESS, use_remembered_address: 'ja' }, rec);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok' } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toEqual({
      ...WITHOUT_ADDRESS,
      use_remembered_address: 'ja',
    });
  });

  it('a named address counts, the mark beside it does not', async () => {
    const rec = recorder(SAVED_DELIVERY);
    await quote({ ...DELIVERY, use_remembered_address: 'ja' }, rec);
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toEqual(DELIVERY);
  });

  it.each([null, {}, { postal_code: '', street: ' ' }])(
    'an empty address (%j) beside the mark is none, the mark counts',
    async (address) => {
      const rec = recorder(SAVED_DELIVERY);
      const args = { ...WITHOUT_ADDRESS, delivery_address: address, use_remembered_address: 'ja' };
      await quote(args, rec);
      expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toEqual({
        ...WITHOUT_ADDRESS,
        use_remembered_address: 'ja',
      });
    },
  );

  it('a named street without a postal code never goes to the remembered address', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(
      { ...WITHOUT_ADDRESS, delivery_address: { street: STREET }, use_remembered_address: 'ja' },
      rec,
    );
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'address_missing' } });
    expectSupersededOnly(rec);
  });

  it.each(['nein', '', ' ', null])('without a yes (%j) it asks for the address', async (mark) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...WITHOUT_ADDRESS, use_remembered_address: mark }, rec);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'address_missing' } });
    expectSupersededOnly(rec);
  });

  it('a pickup ignores the mark, like an address', async () => {
    const rec = recorder();
    const answer = await quote({ ...PICKUP, use_remembered_address: 'ja' }, rec);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok' } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toEqual(PICKUP);
  });

  it('any other value is an error of the AI', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...WITHOUT_ADDRESS, use_remembered_address: 'vielleicht' }, rec);
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
    expectSupersededOnly(rec);
  });
});

// Sprachmodelle füllen ein optionales Feld gern leer, statt es wegzulassen. Ein leeres oder nur aus Leerraum bestehendes
// optionales Feld der Adresse zählt deshalb wie ein fehlendes: Fehlt damit Straße oder Hausnummer, fragt der Server
// danach, statt den Aufruf abzulehnen.
describe('quote_order treats an empty optional address field as missing', () => {
  const FULL = DELIVERY.delivery_address;

  it.each([
    ['city_district', ''],
    ['city_district', '   '],
    ['floor', ''],
    ['floor', ' \t '],
  ] as const)('a delivery with %s %j saves the quote without that field', async (field, value) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: { ...FULL, [field]: value } }, rec);

    expectValidAnswer(answer, field);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok', next_step: 'proceed' } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toHaveProperty('delivery_address', FULL);
    expectOneReport(rec, 'ok');
  });

  it('a delivery with every optional field empty saves the full address only', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(
      { ...DELIVERY, delivery_address: { ...FULL, city_district: '', floor: ' ' } },
      rec,
    );
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok' } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toHaveProperty('delivery_address', FULL);
  });

  it.each([
    ['street', ''],
    ['street', '  '],
    ['house_number', ''],
    ['house_number', ' '],
  ] as const)('a delivery with %s %j asks for the street', async (field, value) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: { ...FULL, [field]: value } }, rec);

    expectValidAnswer(answer, field);
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'street_missing', next_step: 'ask_street' },
    });
    expect(answer).not.toHaveProperty('summary');
    expectSupersededOnly(rec);
    expectOneReport(rec, 'street_missing');
  });

  it.each([
    ['street with an invisible character', { ...FULL, street: '​' }],
    ['postal code with an invisible character', { ...FULL, postal_code: '​' }],
    ['postal code as a number', { ...FULL, postal_code: 99901 }],
    ['floor as a number', { ...FULL, floor: 3 }],
    ['an unknown field', { ...FULL, door: '' }],
    ['an unknown field set to null', { ...FULL, door: null }],
    ['an address that is no object', ''],
  ])('a delivery with %s stays invalid_arguments', async (label, address) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: address }, rec);

    expectValidAnswer(answer, label);
    expect(answer).toMatchObject({
      ok: false,
      error: 'invalid_arguments',
      next_step: 'retry_call',
    });
    expectSupersededOnly(rec);
  });
});

// `null` ist, wie ein Sprachmodell „nicht genannt“ schreibt: In den optionalen Feldern der Adresse und beim Namen zählt
// es wie ein fehlendes Feld, nicht als ungültiger Aufruf.
describe('quote_order treats null in an optional field as missing', () => {
  const FULL = DELIVERY.delivery_address;

  it.each(['city_district', 'floor'] as const)(
    'a delivery with %s null saves the quote without that field',
    async (field) => {
      const rec = recorder(SAVED_DELIVERY);
      const answer = await quote(
        { ...DELIVERY, delivery_address: { ...FULL, [field]: null } },
        rec,
      );

      expectValidAnswer(answer, field);
      expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok', next_step: 'proceed' } });
      expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toHaveProperty('delivery_address', FULL);
      expectOneReport(rec, 'ok');
    },
  );

  it.each(['street', 'house_number'] as const)(
    'a delivery with %s null asks for the street',
    async (field) => {
      const rec = recorder(SAVED_DELIVERY);
      const answer = await quote(
        { ...DELIVERY, delivery_address: { ...FULL, [field]: null } },
        rec,
      );

      expectValidAnswer(answer, field);
      expect(answer).toMatchObject({
        ok: true,
        tool: 'quote_order',
        result: { outcome: 'street_missing', next_step: 'ask_street' },
      });
      expect(answer).not.toHaveProperty('summary');
      expectSupersededOnly(rec);
      expectOneReport(rec, 'street_missing');
    },
  );

  it.each([PICKUP, DELIVERY])(
    'a $order_type with the name null asks for the name',
    async (base) => {
      const rec = recorder(SAVED_DELIVERY);
      const answer = await quote({ ...base, contact_name: null }, rec);

      expectValidAnswer(answer, base.order_type);
      expect(answer).toMatchObject({
        ok: true,
        tool: 'quote_order',
        result: { outcome: 'name_missing', next_step: 'ask_name' },
      });
      expectSupersededOnly(rec);
      expectOneReport(rec, 'name_missing');
    },
  );

  it('a takeaway with the name null saves the quote without a name', async () => {
    const rec = recorder({ ...SAVED_PICKUP, order_type: 'takeaway' });
    const answer = await quote({ ...PICKUP, order_type: 'takeaway', contact_name: null }, rec);

    expectValidAnswer(answer, 'takeaway');
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok', next_step: 'proceed' } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).not.toHaveProperty('contact_name');
  });
});

// Ohne Postleitzahl ist keine Lieferadresse zu prüfen: Ist sie leer, nur Leerraum oder `null`, zählt die ganze Adresse
// als nicht genannt, und der Server fragt nach der Postleitzahl, statt den Aufruf abzulehnen.
describe('quote_order asks for the postal code when it is empty', () => {
  const FULL = DELIVERY.delivery_address;

  it.each([
    ['empty', { ...FULL, postal_code: '' }],
    ['blank', { ...FULL, postal_code: ' \t ' }],
    ['null', { ...FULL, postal_code: null }],
    ['empty, with the rest of the address empty too', { street: '', postal_code: '' }],
    ['null, with an empty optional field', { ...FULL, postal_code: null, floor: '' }],
  ])('a delivery with the postal code %s asks for the postal code', async (label, address) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: address }, rec);

    expectValidAnswer(answer, label);
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'address_missing', next_step: 'ask_postal_code' },
    });
    expect(answer).not.toHaveProperty('summary');
    if (answer.ok) expect(answer.say).toMatch(/Postleitzahl/);
    expectSupersededOnly(rec);
    expectOneReport(rec, 'address_missing');
  });

  it.each([
    ['missing', { street: STREET, house_number: HOUSE_NUMBER }],
    ['missing from an empty address', {}],
    ['only a byte order mark', { ...FULL, postal_code: '﻿' }],
  ])('a delivery with the postal code %s asks for the postal code', async (label, address) => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: address }, rec);

    expectValidAnswer(answer, label);
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'address_missing', next_step: 'ask_postal_code' },
    });
    expectSupersededOnly(rec);
    expectOneReport(rec, 'address_missing');
  });

  it('a delivery with the address null asks for the postal code', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote({ ...DELIVERY, delivery_address: null }, rec);

    expectValidAnswer(answer, 'null');
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'address_missing', next_step: 'ask_postal_code' },
    });
    expectSupersededOnly(rec);
    expectOneReport(rec, 'address_missing');
  });

  // Fällt die Adresse wegen der Postleitzahl ganz weg, prüft das Schema ihre übrigen Felder nicht mehr: Auch ein
  // unsichtbares Zeichen oder ein unbekanntes Feld darin ergibt die Rückfrage, keinen ungültigen Aufruf.
  it('an empty postal code drops invalid fields of the address with it', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(
      { ...DELIVERY, delivery_address: { postal_code: '', street: '​', door: 'x' } },
      rec,
    );
    expect(answer).toMatchObject({
      ok: true,
      result: { outcome: 'address_missing', next_step: 'ask_postal_code' },
    });
    expectSupersededOnly(rec);
  });

  it('an optional field of only a byte order mark counts as missing', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(
      { ...DELIVERY, delivery_address: { ...FULL, city_district: '﻿' } },
      rec,
    );
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok' } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toHaveProperty('delivery_address', FULL);
  });

  it('asks for the name first when the name is missing as well', async () => {
    const rec = recorder(SAVED_DELIVERY);
    const answer = await quote(
      { ...DELIVERY, contact_name: null, delivery_address: { ...FULL, postal_code: '' } },
      rec,
    );
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'name_missing' } });
    expectSupersededOnly(rec);
  });
});

// Wechselt der Gast von Lieferung auf Abholen, steht die Adresse oft noch in den Argumenten. Bei Abholung braucht das
// Angebot keine Adresse; der Server wirft sie weg, statt den Aufruf abzulehnen, und gibt sie nicht weiter.
describe('quote_order drops an address sent with a pickup', () => {
  it.each([
    ['pickup', DELIVERY.delivery_address],
    ['pickup', { street: '', postal_code: '' }],
    ['pickup', 'Erfundene Gasse 12'],
    ['takeaway', DELIVERY.delivery_address],
  ] as const)('a %s with the address %j saves the quote without it', async (orderType, address) => {
    const rec = recorder();
    const answer = await quote(
      { ...PICKUP, order_type: orderType, delivery_address: address },
      rec,
    );

    expectValidAnswer(answer, orderType);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok', next_step: 'proceed' } });
    const [save] = callsTo(rec, 'saveQuote');
    expect(save?.args[0]).toMatchObject({ order_type: orderType });
    expect(save?.args[0]).not.toHaveProperty('delivery_address');
    expect(summaryOf(answer)).not.toContain(STREET);
    expectOneReport(rec, 'ok');
  });

  it('an address without a known order type stays invalid_arguments', async () => {
    const rec = recorder();
    const answer = await quote(
      { items: [POSITION], contact_name: NAME, delivery_address: DELIVERY.delivery_address },
      rec,
    );
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
    expectSupersededOnly(rec);
  });

  // Nur eigene Felder zählen: Eine Bestellart aus der Prototyp-Kette wirft die Adresse nicht weg, das strikte Schema
  // lehnt den Aufruf dann wegen der Adresse ab.
  it('an order type inherited from the prototype does not drop the address', async () => {
    const rec = recorder();
    const args: unknown = Object.assign(Object.create({ order_type: 'pickup' }), {
      items: [POSITION],
      contact_name: NAME,
      delivery_address: DELIVERY.delivery_address,
    });
    const answer = await quote(args, rec);

    expect(answer).toMatchObject({
      ok: false,
      error: 'invalid_arguments',
      issues: [{ path: '', code: 'unrecognized_keys' }],
    });
    expectSupersededOnly(rec);
  });

  it('a pickup keeps every other rejection', async () => {
    const rec = recorder();
    const answer = await quote(
      { ...PICKUP, delivery_address: DELIVERY.delivery_address, total_cents: 2400 },
      rec,
    );
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
    expectSupersededOnly(rec);
  });
});

describe('quote_order rejects what the server sets', () => {
  it.each([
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

describe('quote_order with extras and removed ingredients', () => {
  const EXTRA = '55555555-5555-4555-8555-555555555555';
  const INGREDIENT = '66666666-6666-4666-8666-666666666666';
  const WITH_PARTS = {
    ...PICKUP,
    items: [{ ...POSITION, option_ids: [EXTRA], removed_ingredient_ids: [INGREDIENT] }],
  } as const;

  it('hands the IDs of extras and removed ingredients to the port and reads them in the summary', async () => {
    const rec = recorder({
      ...SAVED_PICKUP,
      lines: [
        { ...LINE, option_names: ['Käse (erfunden)'], removed_names: ['Zwiebeln (erfunden)'] },
      ],
    });
    const answer = await quote(WITH_PARTS, rec);

    expectValidAnswer(answer, 'with parts');
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok', total_cents: 2400 } });
    expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toMatchObject({
      items: [{ option_ids: [EXTRA], removed_ingredient_ids: [INGREDIENT] }],
    });
    const summary = summaryOf(answer);
    expect(summary).toContain('extra Käse (erfunden)');
    expect(summary).toContain('ohne Zwiebeln (erfunden)');
  });

  it.each([
    ['line_total_cents', 2400],
    ['surcharge_cents', 150],
    ['unit_price_cents', 1200],
    ['extras', ['Käse']],
  ] as const)(
    'a position with %s is invalid_arguments: amounts come only from the server',
    async (field, value) => {
      const rec = recorder();
      const answer = await quote(
        { ...WITH_PARTS, items: [{ ...WITH_PARTS.items[0], [field]: value }] },
        rec,
      );
      expectValidAnswer(answer, field);
      expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
      expectSupersededOnly(rec);
    },
  );
});

describe('quote_order at the limit of the conversation', () => {
  describe('combos', () => {
    const HINT: SavedOrderQuoteCheck = {
      outcome: 'combo_hint',
      next_step: 'offer_combo',
      name: 'Abendrunde (erfunden)',
      saving_cents: 250,
    };

    it('says the hint of the server with name and saving, without a summary or a number', async () => {
      const answer = await quote(PICKUP, recorder(HINT));
      expectValidAnswer(answer, 'combo_hint');
      expect(answer).toEqual({
        ok: true,
        tool: 'quote_order',
        result: HINT,
        say: `Als Angebot Abendrunde (erfunden) kostet das zusammen ${euro(250)} weniger.`,
      });
    });

    it('hands over when a hint comes without the seal', async () => {
      const answer = await quote(PICKUP, recorder(HINT, false));
      expect(answer).toMatchObject({ ok: false, error: 'check_failed' });
    });

    it('hands the wished combos and the answer to the port', async () => {
      const rec = recorder();
      const combos = [{ offer_id: OTHER_ID }];
      await quote({ ...PICKUP, combos, combo_answer: 'nein' }, rec);
      expect(callsTo(rec, 'saveQuote')[0]?.args[0]).toMatchObject({
        combos,
        combo_answer: 'nein',
      });
    });

    // Die Vorlage setzt die Antwort als Variable ein; ohne Hinweis ist sie leer.
    it.each([
      { label: 'an empty answer', extra: { combo_answer: '' } },
      { label: 'an answer of blanks', extra: { combo_answer: '  ' } },
      { label: 'an answer that is null', extra: { combo_answer: null } },
      { label: 'combos that are null', extra: { combos: null } },
    ])('$label counts as not said', async ({ extra }) => {
      const rec = recorder();
      const answer = await quote({ ...PICKUP, ...extra }, rec);
      expect(answer).toMatchObject({ ok: true, result: { outcome: 'ok' } });
      const [args] = callsTo(rec, 'saveQuote')[0]?.args ?? [];
      expect(args).not.toHaveProperty('combos');
      expect(args).not.toHaveProperty('combo_answer');
    });

    it('any other answer is an invalid argument, named by its path only', async () => {
      const rec = recorder();
      const answer = await quote({ ...PICKUP, combo_answer: 'vielleicht später' }, rec);
      expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
      expect(JSON.stringify(answer)).toContain('combo_answer');
      expect(JSON.stringify(answer)).not.toContain('vielleicht');
      expectSupersededOnly(rec);
    });
  });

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

// Schliesst das Restaurant waehrend des Gespraechs, liest die Vorlage diesen Satz vor und beendet den Anruf.
describe('quote_order while closed', () => {
  it.each([
    ['2026-12-01T16:00:00.000Z', 'heute um 17:00 Uhr'],
    ['2026-12-02T10:00:00.000Z', 'morgen um 11:00 Uhr'],
    ['2026-12-03T10:00:00.000Z', 'am Donnerstag um 11:00 Uhr'],
  ])('opening %s is said as %s', async (reopens_at, expected) => {
    const rec = recorder({
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at,
      timezone: 'Europe/Berlin',
    });
    const answer = await quote(PICKUP, rec);

    expectValidAnswer(answer, 'closed');
    expect(answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'closed', next_step: 'inform_closed' },
      say: `Wir haben gerade geschlossen und öffnen wieder ${expected}.`,
    });
    expectOneReport(rec, 'closed');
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
