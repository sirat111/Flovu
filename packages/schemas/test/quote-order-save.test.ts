import { describe, expect, it } from 'vitest';
import {
  MAX_SPOKEN_LENGTH,
  MAX_SUMMARY_LENGTH,
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  QuoteOrderArgsSchema,
} from '@fluvo/schemas';

// `quote_order` legt ein Angebot ab (ADR 0070): Die Argumente tragen den Namen und bei Lieferung die volle Adresse,
// nie die Rufnummer, eine Summe oder eine Kennung des Servers; sie bleiben strikt. Die Antwort nennt die Nummer des
// Angebots und, nur bei einem abgelegten Angebot, die Zusammenfassung zum Vorlesen. Fehlen Name oder Strasse, fragt die
// KI nach; die Obergrenze je Gespraech uebergibt an einen Menschen. Erfundene, erkennbar unechte Werte.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';
const ITEM = { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 } as const;

const FULL_ADDRESS = {
  street: 'Erfundene Gasse',
  house_number: '12',
  postal_code: '99901',
  city_district: 'Testviertel (erfunden)',
  floor: '3. OG',
} as const;

const SAVED_OK = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'pickup',
  quote_id: QUOTE_ID,
  lines: [
    {
      item_index: 0,
      item_name: 'Pizza Testfall (erfunden)',
      variant_name: 'groß',
      quantity: 2,
      line_total_cents: 2400,
      choice_names: ['Salami (erfunden)'],
      option_names: [],
      removed_names: [],
    },
  ],
  subtotal_cents: 2400,
  delivery_fee_cents: null,
  total_cents: 2400,
  promised_minutes: 20,
} as const;

const SAY = 'Das macht zusammen 24,00 €.';
const SUMMARY = '2 Pizza Testfall groß mit Salami, auf den Namen Testkund, zusammen 24,00 €.';

const ONE_PIECE = {
  start: 'summary',
  part_1: '',
  part_2: '',
  part_3: '',
  part_4: '',
  part_5: '',
  part_6: '',
};
const savedAnswer = (extra: Record<string, unknown>): Record<string, unknown> =>
  quoteAnswer({ summary_parts: ONE_PIECE, ...extra });

function quoteAnswer(extra: Record<string, unknown>): Record<string, unknown> {
  return { ok: true, tool: 'quote_order', result: SAVED_OK, say: SAY, ...extra };
}

describe('quote_order arguments with name and address', () => {
  it('accepts a pickup with a name and a takeaway without one', () => {
    expect(
      QuoteOrderArgsSchema.safeParse({
        order_type: 'pickup',
        items: [ITEM],
        contact_name: 'Testkund',
      }).success,
    ).toBe(true);
    expect(QuoteOrderArgsSchema.safeParse({ order_type: 'takeaway', items: [ITEM] }).success).toBe(
      true,
    );
  });

  it('accepts a delivery with the full address: street, house number, postal code, district, floor', () => {
    const parsed = QuoteOrderArgsSchema.safeParse({
      order_type: 'delivery',
      items: [ITEM],
      contact_name: 'Testkund',
      delivery_address: FULL_ADDRESS,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ delivery_address: FULL_ADDRESS });
  });

  // Fehlende Strasse oder Hausnummer ist kein Fehler der KI, sondern eine Rueckfrage an den Anrufer.
  it('accepts a delivery address without street or house number', () => {
    for (const address of [
      { postal_code: '99901' },
      { postal_code: '99901', street: 'Erfundene Gasse' },
      { postal_code: '99901', house_number: '12' },
    ]) {
      expect(
        QuoteOrderArgsSchema.safeParse({
          order_type: 'delivery',
          items: [ITEM],
          contact_name: 'Testkund',
          delivery_address: address,
        }).success,
        JSON.stringify(address),
      ).toBe(true);
    }
  });

  it('stays strict: an unknown field in the address or the arguments is rejected', () => {
    for (const args of [
      {
        order_type: 'delivery',
        items: [ITEM],
        delivery_address: { ...FULL_ADDRESS, note: 'Hinterhaus (erfunden)' },
      },
      { order_type: 'pickup', items: [ITEM], contact_name: 'Testkund', remark: 'bitte schnell' },
      {
        order_type: 'pickup',
        items: [ITEM],
        contact_name: 'Testkund',
        delivery_address: FULL_ADDRESS,
      },
    ]) {
      expect(QuoteOrderArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });

  // Für einen Gast mit unterdrückter Nummer; bei Abholung fragt niemand danach.
  it('takes a phone number only with a delivery, of limited length', () => {
    const withPhone = (contact_phone: string) =>
      QuoteOrderArgsSchema.safeParse({
        order_type: 'delivery',
        items: [ITEM],
        contact_name: 'Testkund',
        delivery_address: FULL_ADDRESS,
        contact_phone,
      }).success;
    expect(withPhone('030 23125 411')).toBe(true);
    expect(withPhone('1'.repeat(51))).toBe(false);
    expect(withPhone('030\u0000 23125 411')).toBe(false);
  });

  it('never takes an amount or an ID of the server', () => {
    for (const extra of [
      { total_cents: 2400 },
      { expected_total_cents: 2400 },
      { quote_id: QUOTE_ID },
      { conversation_ref: QUOTE_ID },
    ]) {
      expect(
        QuoteOrderArgsSchema.safeParse({
          order_type: 'pickup',
          items: [ITEM],
          contact_name: 'Testkund',
          ...extra,
        }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });
});

describe('answer of quote_order with a saved quote', () => {
  it('carries the number of the quote and the summary', () => {
    expect(OrderCheckAnswerSchema.safeParse(savedAnswer({ summary: SUMMARY })).success).toBe(true);
  });

  it('always says where reading aloud begins', () => {
    expect(OrderCheckAnswerSchema.safeParse(quoteAnswer({ summary: SUMMARY })).success).toBe(false);
  });

  it('a saved quote without a summary is no valid answer', () => {
    expect(OrderCheckAnswerSchema.safeParse(savedAnswer({})).success).toBe(false);
  });

  // Name, Rufnummer, Adresse mit Ort und Notiz in voller Länge passen hinein; länger soll niemand zuhören müssen.
  it('allows a summary of at most 1150 characters', () => {
    expect(MAX_SUMMARY_LENGTH).toBe(1150);
    expect(
      OrderCheckAnswerSchema.safeParse(savedAnswer({ summary: 'x'.repeat(MAX_SUMMARY_LENGTH) }))
        .success,
    ).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse(savedAnswer({ summary: 'x'.repeat(MAX_SUMMARY_LENGTH + 1) }))
        .success,
    ).toBe(false);
    expect(OrderCheckAnswerSchema.safeParse(savedAnswer({ summary: '' })).success).toBe(false);
  });

  it('keeps the limit of the sentence at 200 characters', () => {
    expect(
      OrderCheckAnswerSchema.safeParse(
        savedAnswer({ summary: SUMMARY, say: 'x'.repeat(MAX_SPOKEN_LENGTH) }),
      ).success,
    ).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse(
        savedAnswer({ summary: SUMMARY, say: 'x'.repeat(MAX_SPOKEN_LENGTH + 1) }),
      ).success,
    ).toBe(false);
  });

  it('a result without the number of the quote is no saved quote', () => {
    const { quote_id: _dropped, ...withoutId } = SAVED_OK;
    expect(
      OrderCheckAnswerSchema.safeParse(savedAnswer({ result: withoutId, summary: SUMMARY }))
        .success,
    ).toBe(false);
  });

  it('has a summary only with a saved quote', () => {
    const closed = {
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: null,
      timezone: 'Europe/Berlin',
    };
    const limit = { outcome: 'quote_limit_reached', next_step: 'hand_to_human' };
    for (const result of [closed, limit]) {
      expect(
        OrderCheckAnswerSchema.safeParse(savedAnswer({ result, summary: SUMMARY })).success,
        result.outcome,
      ).toBe(false);
    }
  });
});

// Fehlte ein Teil, hörte der Gast an seiner Stelle nichts und sagte Ja zu Gerichten, die er nicht kennt.
describe('the parts of a large order', () => {
  const twoParts = { ...ONE_PIECE, start: 'part_2', part_2: 'Erst dies.', part_1: 'Dann das.' };
  const accepted = (summary_parts: Record<string, unknown>) =>
    OrderCheckAnswerSchema.safeParse(savedAnswer({ summary: SUMMARY, summary_parts })).success;

  it('begin at the highest part and count down', () => {
    expect(accepted(twoParts)).toBe(true);
  });

  it.each([
    ['a part missing on the way', { ...twoParts, part_1: '' }],
    ['the first part missing', { ...twoParts, part_2: '' }],
    ['a part nobody would hear', { ...twoParts, part_3: 'Übersehen.' }],
    ['an unknown beginning', { ...twoParts, start: 'part_7' }],
    ['a part too long to listen to', { ...twoParts, part_1: 'x'.repeat(601) }],
  ])('are no valid answer with %s', (_label, parts) => {
    expect(accepted(parts)).toBe(false);
  });
});

describe('answer of quote_order without a saved quote', () => {
  const HAND_OVERS = [
    { outcome: 'quote_limit_reached', next_step: 'hand_to_human' },
    { outcome: 'day_closed', next_step: 'hand_to_human' },
    { outcome: 'large_order', next_step: 'hand_to_human' },
  ] as const;

  function notSaved(result: object, extra: Record<string, unknown> = {}): unknown {
    return { ok: true, tool: 'quote_order', result, say: 'Einen Moment bitte.', ...extra };
  }

  it('asks for the name, asks for the street, hands over at the limit', () => {
    for (const result of [
      { outcome: 'name_missing', next_step: 'ask_name' },
      { outcome: 'street_missing', next_step: 'ask_street' },
      { outcome: 'phone_missing', next_step: 'ask_phone' },
    ]) {
      expect(OrderCheckAnswerSchema.safeParse(notSaved(result)).success, result.outcome).toBe(true);
    }
    expect(
      OrderCheckAnswerSchema.safeParse(notSaved(HAND_OVERS[0], { next_step: 'hand_to_human' }))
        .success,
    ).toBe(true);
  });

  it('names next_step at the top for every hand-over', () => {
    for (const result of HAND_OVERS) {
      expect(
        OrderCheckAnswerSchema.safeParse(notSaved(result, { next_step: 'hand_to_human' })).success,
        result.outcome,
      ).toBe(true);
    }
  });

  it('a hand-over without next_step at the top is no valid answer', () => {
    for (const result of HAND_OVERS) {
      expect(OrderCheckAnswerSchema.safeParse(notSaved(result)).success, result.outcome).toBe(
        false,
      );
    }
  });

  it('names next_step at the top only for a hand-over', () => {
    expect(
      OrderCheckAnswerSchema.safeParse(
        notSaved(
          { outcome: 'name_missing', next_step: 'ask_name' },
          { next_step: 'hand_to_human' },
        ),
      ).success,
    ).toBe(false);
  });

  it('pairs each of these outcomes only with its own next step', () => {
    for (const result of [
      { outcome: 'name_missing', next_step: 'proceed' },
      { outcome: 'street_missing', next_step: 'ask_name' },
      { outcome: 'quote_limit_reached', next_step: 'retry_call' },
    ]) {
      expect(
        OrderCheckAnswerSchema.safeParse({
          ok: true,
          tool: 'quote_order',
          result,
          say: 'Einen Moment bitte.',
        }).success,
        JSON.stringify(result),
      ).toBe(false);
    }
  });

  it('reports these outcomes by their code', () => {
    for (const outcome of ['name_missing', 'street_missing', 'quote_limit_reached']) {
      expect(
        OrderCheckReportSchema.safeParse({
          tool: 'quote_order',
          outcome,
          ms: 3,
          call_id: 'call_test_0401',
        }).success,
        outcome,
      ).toBe(true);
    }
  });
});
