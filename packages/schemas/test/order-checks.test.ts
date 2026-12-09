import { describe, expect, it } from 'vitest';
import {
  CheckMenuItemArgsSchema,
  GetCustomerByPhoneArgsSchema,
  GetOpeningStateArgsSchema,
  KnownCustomerCheckSchema,
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  QuoteOrderArgsSchema,
  ValidateAddressArgsSchema,
  type OrderQuoteDraft,
  type QuoteOrderArgs,
} from '@fluvo/schemas';

// Eingaben der Pruef-Funktionen, die eine KI aufrufen darf: Jede Eingabe ist strikt, nichts, was der Server setzt
// (Rufnummer, Uhr, Akteur, Handsumme), kommt aus den Argumenten. Erfundene, erkennbar unechte Werte.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const OFFER_ID = '33333333-3333-4333-8333-333333333333';
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444';
const PHONE = '+49 30 23125 041';
const STREET = 'Teststraße (erfunden)';

const ITEM = { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 } as const;
const DELIVERY = {
  order_type: 'delivery',
  items: [ITEM],
  delivery_address: { postal_code: '99901', city_district: 'Testviertel (erfunden)' },
} as const;

describe('check_menu_item arguments', () => {
  it('accepts a query alone and with size and order type', () => {
    expect(CheckMenuItemArgsSchema.safeParse({ query: 'Pizza Margherita' }).success).toBe(true);
    expect(
      CheckMenuItemArgsSchema.safeParse({
        query: 'Pizza Margherita',
        size: 'groß',
        order_type: 'delivery',
      }).success,
    ).toBe(true);
  });

  it('takes the answer to a question as IDs instead of names', () => {
    for (const args of [
      { item_id: ITEM_ID, choice_ids: [OFFER_ID] },
      { item_id: ITEM_ID },
      { item_id: ITEM_ID, variant_id: VARIANT_ID },
      { query: 'Partyblech', variant_id: VARIANT_ID },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(true);
    }
  });

  it('needs exactly one of query and item ID, and a size either by name or by ID', () => {
    for (const args of [
      { query: 'Pizza', item_id: ITEM_ID },
      { item_id: 'Pizza Margherita' },
      { query: 'Pizza', variant_id: 'groß' },
      { item_id: ITEM_ID, size: 'groß', variant_id: VARIANT_ID },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });

  it('rejects an empty query, an unknown order type and any further field', () => {
    for (const args of [
      {},
      { query: '' },
      { query: '   ' },
      { query: 'Pizza', order_type: 'drive_in' },
      { query: 'Pizza', price_cents: 100 },
      { query: 'Pizza', phone: PHONE },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });
});

describe('quote_order arguments in the first scope', () => {
  it('takes choices by ID but no extras and no removed ingredients', () => {
    const position = (more: object) => ({ order_type: 'pickup', items: [{ ...ITEM, ...more }] });
    expect(QuoteOrderArgsSchema.safeParse(position({ choice_ids: [OFFER_ID] })).success).toBe(true);
    expect(QuoteOrderArgsSchema.safeParse(position({ option_ids: [OFFER_ID] })).success).toBe(
      false,
    );
    expect(
      QuoteOrderArgsSchema.safeParse(position({ removed_ingredient_ids: [OFFER_ID] })).success,
    ).toBe(false);
  });
});

describe('quote_order arguments', () => {
  it('accepts positions as IDs and an address as postal code and district', () => {
    expect(QuoteOrderArgsSchema.safeParse(DELIVERY).success).toBe(true);
    expect(QuoteOrderArgsSchema.safeParse({ order_type: 'pickup', items: [ITEM] }).success).toBe(
      true,
    );
    expect(
      QuoteOrderArgsSchema.safeParse({
        order_type: 'takeaway',
        items: [{ ...ITEM, choice_ids: [OFFER_ID], quantity: 2 }],
      }).success,
    ).toBe(true);
  });

  it('rejects a total set by hand', () => {
    expect(QuoteOrderArgsSchema.safeParse({ ...DELIVERY, manual_total_cents: 100 }).success).toBe(
      false,
    );
  });

  it('rejects a choice of combos', () => {
    expect(
      QuoteOrderArgsSchema.safeParse({
        ...DELIVERY,
        combos: [{ offer_id: OFFER_ID, item_indexes: [0] }],
      }).success,
    ).toBe(false);
  });

  it('rejects a requested time', () => {
    expect(
      QuoteOrderArgsSchema.safeParse({
        order_type: 'pickup',
        items: [ITEM],
        requested_time: { date: '2026-12-02', time: '18:00' },
      }).success,
    ).toBe(false);
  });

  it('rejects a free-text note on a position', () => {
    expect(
      QuoteOrderArgsSchema.safeParse({
        order_type: 'pickup',
        items: [{ ...ITEM, note: 'ohne Zwiebeln' }],
      }).success,
    ).toBe(false);
  });

  // Das Ablegen eines Angebots braucht die volle Adresse (ADR 0070); unbekannte Teile bleiben abgelehnt.
  it('accepts street, house number and floor, but no other part of the address', () => {
    for (const extra of [{ street: STREET }, { house_number: '7a' }, { floor: '2. OG' }]) {
      expect(
        QuoteOrderArgsSchema.safeParse({
          ...DELIVERY,
          delivery_address: { ...DELIVERY.delivery_address, ...extra },
        }).success,
        JSON.stringify(extra),
      ).toBe(true);
    }
    expect(
      QuoteOrderArgsSchema.safeParse({
        ...DELIVERY,
        delivery_address: { ...DELIVERY.delivery_address, note: 'Hinterhaus (erfunden)' },
      }).success,
    ).toBe(false);
  });

  it('rejects a position given by name or with a price instead of IDs', () => {
    for (const item of [
      { name: 'Pizza Margherita', quantity: 1 },
      { ...ITEM, unit_price_cents: 100 },
    ]) {
      expect(
        QuoteOrderArgsSchema.safeParse({ order_type: 'pickup', items: [item] }).success,
        JSON.stringify(item),
      ).toBe(false);
    }
  });

  it('rejects anything the server sets: phone, actor, channel', () => {
    for (const extra of [{ phone: PHONE }, { actor: 'voice' }, { channel: 'voice' }]) {
      expect(
        QuoteOrderArgsSchema.safeParse({ ...DELIVERY, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it('is a draft the one quote of the core accepts unchanged', () => {
    const args: QuoteOrderArgs = QuoteOrderArgsSchema.parse(DELIVERY);
    const draft: OrderQuoteDraft = args;
    expect(draft.order_type).toBe('delivery');
  });
});

describe('validate_address arguments', () => {
  it('accepts a street alone, a postal code alone and all four parts', () => {
    for (const args of [
      { street: STREET },
      { postal_code: '99901' },
      { street: STREET, house_number: '7a', postal_code: '99901', city_district: 'Testviertel' },
    ]) {
      expect(ValidateAddressArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(true);
    }
  });

  it('needs a street or a postal code', () => {
    for (const args of [{}, { house_number: '7a' }, { city_district: 'Testviertel' }]) {
      expect(ValidateAddressArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });

  it('rejects empty parts and any further field', () => {
    for (const args of [
      { street: '' },
      { postal_code: '  ' },
      { postal_code: '99901', floor: '2. OG' },
      { postal_code: '99901', phone: PHONE },
    ]) {
      expect(ValidateAddressArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });
});

describe('get_opening_state arguments', () => {
  it('accepts only the empty object', () => {
    expect(GetOpeningStateArgsSchema.safeParse({}).success).toBe(true);
    expect(GetOpeningStateArgsSchema.safeParse({ now: '2026-12-01T12:00:00Z' }).success).toBe(
      false,
    );
  });
});

describe('get_customer_by_phone arguments', () => {
  it('accepts only the empty object', () => {
    expect(GetCustomerByPhoneArgsSchema.safeParse({}).success).toBe(true);
  });

  it('rejects a phone number in the arguments: the number comes from the server', () => {
    expect(GetCustomerByPhoneArgsSchema.safeParse({ phone: PHONE }).success).toBe(false);
    expect(GetCustomerByPhoneArgsSchema.safeParse({ caller_phone: PHONE }).success).toBe(false);
  });
});

describe('answer to the AI', () => {
  const FOUND = {
    outcome: 'found',
    next_step: 'proceed',
    customer_id: CUSTOMER_ID,
    street: STREET,
    house_number: '7a',
    postal_code: '99901',
    city_district: null,
  } as const;

  it('knows a found customer without name and without the displayed number', () => {
    expect(KnownCustomerCheckSchema.safeParse(FOUND).success).toBe(true);
    expect(KnownCustomerCheckSchema.safeParse({ ...FOUND, floor: '2. OG' }).success).toBe(false);
    expect(KnownCustomerCheckSchema.safeParse({ ...FOUND, phone_display: PHONE }).success).toBe(
      false,
    );
    expect(
      KnownCustomerCheckSchema.safeParse({ ...FOUND, name: 'Testkunde (erfunden)' }).success,
    ).toBe(false);
  });

  it('knows a customer without a complete address only by ID', () => {
    const known = {
      outcome: 'known_without_address',
      next_step: 'proceed',
      customer_id: CUSTOMER_ID,
    };
    expect(KnownCustomerCheckSchema.safeParse(known).success).toBe(true);
    expect(KnownCustomerCheckSchema.safeParse({ ...FOUND, street: null }).success).toBe(false);
    expect(KnownCustomerCheckSchema.safeParse({ ...known, street: STREET }).success).toBe(false);
  });

  it('never carries the name of a found customer', () => {
    const answer = {
      ok: true,
      tool: 'get_customer_by_phone',
      result: FOUND,
      say: 'Soll es wieder an die Teststraße gehen?',
    };
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse({
        ...answer,
        result: { ...FOUND, name: 'Testkunde (erfunden)' },
      }).success,
    ).toBe(false);
  });

  it('names no delivery fee for pickup and always one for delivery', () => {
    const ok = {
      outcome: 'ok',
      next_step: 'proceed',
      quote_id: '33333333-3333-4333-8333-333333333333',
      lines: [
        {
          item_index: 0,
          item_name: 'Pizza Margherita',
          variant_name: null,
          quantity: 1,
          line_total_cents: 950,
          choice_names: [],
        },
      ],
      subtotal_cents: 950,
      promised_minutes: 20,
    } as const;
    const answer = (result: object) => ({
      ok: true,
      tool: 'quote_order',
      result,
      say: 'Das macht zusammen 9,50 €.',
      summary: 'Ich fasse zusammen: 1 Pizza Margherita, zusammen 9,50 €.',
    });
    const pickup = { ...ok, order_type: 'pickup', delivery_fee_cents: null, total_cents: 950 };
    const delivery = { ...ok, order_type: 'delivery', delivery_fee_cents: 250, total_cents: 1200 };
    expect(OrderCheckAnswerSchema.safeParse(answer(pickup)).success).toBe(true);
    expect(OrderCheckAnswerSchema.safeParse(answer(delivery)).success).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse(answer({ ...pickup, delivery_fee_cents: 250 })).success,
    ).toBe(false);
    expect(
      OrderCheckAnswerSchema.safeParse(answer({ ...delivery, delivery_fee_cents: null })).success,
    ).toBe(false);
  });

  it('speaks a reopening only in a valid time zone', () => {
    const closed = {
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: '2026-10-06T09:00:00.000Z',
      timezone: 'Europe/Berlin',
    };
    const answer = (timezone: string) => ({
      ok: true,
      tool: 'get_opening_state',
      result: { ...closed, timezone },
      say: 'Wir haben gerade geschlossen.',
    });
    expect(OrderCheckAnswerSchema.safeParse(answer('Europe/Berlin')).success).toBe(true);
    expect(OrderCheckAnswerSchema.safeParse(answer('Mars/Testkrater')).success).toBe(false);
  });

  it('keeps the spoken text short', () => {
    const answer = {
      ok: false,
      error: 'unknown_tool',
      next_step: 'hand_to_human',
      say: 'x'.repeat(201),
    };
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(false);
    expect(OrderCheckAnswerSchema.safeParse({ ...answer, say: 'x'.repeat(200) }).success).toBe(
      true,
    );
  });

  it('names a rejected argument only by path and code', () => {
    const answer = {
      ok: false,
      tool: 'validate_address',
      error: 'invalid_arguments',
      next_step: 'retry_call',
      issues: [{ path: 'street', code: 'too_small' }],
      say: '',
    };
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse({
        ...answer,
        issues: [{ path: 'street', code: 'too_small', input: STREET }],
      }).success,
    ).toBe(false);
  });
});

describe('who the spoken text is for', () => {
  it('says nothing to the caller when the AI has to repeat its call', () => {
    const answer = {
      ok: false,
      tool: 'validate_address',
      error: 'invalid_arguments',
      next_step: 'retry_call',
      issues: [{ path: 'street', code: 'too_small' }],
      say: '',
    };
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse({ ...answer, say: 'Bitte den Aufruf korrigieren.' }).success,
    ).toBe(false);
    const { next_step: _step, ...withoutStep } = answer;
    expect(OrderCheckAnswerSchema.safeParse(withoutStep).success).toBe(false);
  });

  it('hands an unknown function over to a person', () => {
    const answer = { ok: false, error: 'unknown_tool', say: 'Einen Moment bitte.' };
    expect(
      OrderCheckAnswerSchema.safeParse({ ...answer, next_step: 'hand_to_human' }).success,
    ).toBe(true);
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(false);
  });

  it('gives an address outside the area in the same form for the quote as for the address', () => {
    const outside = { outcome: 'outside_area', next_step: 'offer_alternative' };
    const answer = (tool: string, result: object) => ({
      ok: true,
      tool,
      result,
      say: 'Die Adresse liegt nicht im Liefergebiet.',
    });
    expect(OrderCheckAnswerSchema.safeParse(answer('validate_address', outside)).success).toBe(
      true,
    );
    expect(OrderCheckAnswerSchema.safeParse(answer('quote_order', outside)).success).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse(
        answer('quote_order', { ...outside, error: 'outside_delivery_area' }),
      ).success,
    ).toBe(false);
  });
});

describe('quote rejections', () => {
  // Eine Uebergabe nennt `next_step` auch oben, wie die Antwort des Handlers.
  const answer = (result: object) => ({
    ok: true,
    tool: 'quote_order',
    result,
    ...('next_step' in result && result.next_step === 'hand_to_human'
      ? { next_step: 'hand_to_human' }
      : {}),
    say: 'Ich verbinde Sie mit dem Restaurant.',
  });

  it('keeps the general rejection for the codes without a branch of their own', () => {
    const rejected = { outcome: 'rejected', next_step: 'hand_to_human', error: 'invalid_input' };
    expect(OrderCheckAnswerSchema.safeParse(answer(rejected)).success).toBe(true);
    for (const error of ['closed', 'outside_delivery_area', 'below_minimum_order', 'not_found']) {
      expect(OrderCheckAnswerSchema.safeParse(answer({ ...rejected, error })).success, error).toBe(
        false,
      );
    }
  });

  it('binds the next step of a rejected position to its error', () => {
    const line = { outcome: 'item_rejected', item_index: 0 } as const;
    for (const [error, next_step, ok] of [
      ['price_missing', 'hand_to_human', true],
      ['price_missing', 'offer_alternative', false],
      ['item_unavailable', 'offer_alternative', true],
      ['item_unavailable', 'hand_to_human', false],
    ] as const) {
      expect(
        OrderCheckAnswerSchema.safeParse(answer({ ...line, error, next_step })).success,
        `${error} ${next_step}`,
      ).toBe(ok);
    }
    const askChoice = { ...line, error: 'choice_missing', next_step: 'ask_choice' } as const;
    const groups = [
      {
        group_id: OFFER_ID,
        name: 'Basis',
        choices: [{ choice_id: VARIANT_ID, name: 'Reis' }],
      },
    ];
    expect(OrderCheckAnswerSchema.safeParse(answer({ ...askChoice, groups })).success).toBe(true);
    expect(OrderCheckAnswerSchema.safeParse(answer(askChoice)).success).toBe(false);
  });

  it('offers only districts without control characters', () => {
    const ambiguous = {
      outcome: 'ambiguous',
      next_step: 'ask_district',
      candidates: [
        { postal_code: '99901', city_district: 'Testviertel-Nord (erfunden)' },
        { postal_code: '99901', city_district: 'Testviertel-Süd (erfunden)' },
      ],
    };
    expect(OrderCheckAnswerSchema.safeParse(answer(ambiguous)).success).toBe(true);
    const control = {
      ...ambiguous,
      candidates: [
        { postal_code: '99901', city_district: 'Testviertel\u0007Nord' },
        { postal_code: '99901', city_district: 'Testviertel-Süd (erfunden)' },
      ],
    };
    expect(OrderCheckAnswerSchema.safeParse(answer(control)).success).toBe(false);
  });
});

describe('report of a check call', () => {
  it('holds only tool, outcome code, duration and call ID', () => {
    const report = { tool: 'check_menu_item', outcome: 'found', ms: 12, call_id: 'call_test_0001' };
    expect(OrderCheckReportSchema.safeParse(report).success).toBe(true);
    expect(OrderCheckReportSchema.safeParse({ ...report, tool: 'unknown' }).success).toBe(true);
    expect(OrderCheckReportSchema.safeParse({ ...report, args: { query: 'x' } }).success).toBe(
      false,
    );
  });

  it('takes only a known result code as outcome and whole milliseconds', () => {
    const report = { tool: 'check_menu_item', outcome: 'found', ms: 12, call_id: 'call_test_0001' };
    expect(OrderCheckReportSchema.safeParse({ ...report, outcome: 'some_code' }).success).toBe(
      false,
    );
    expect(OrderCheckReportSchema.safeParse({ ...report, ms: 12.5 }).success).toBe(false);
  });

  it('names the class of a failure, never its message, and only for a failed check', () => {
    const failed = {
      tool: 'check_menu_item',
      outcome: 'check_failed',
      ms: 3,
      call_id: 'call_test_0001',
    };
    expect(OrderCheckReportSchema.safeParse({ ...failed, error_class: 'Error' }).success).toBe(
      true,
    );
    expect(OrderCheckReportSchema.safeParse({ ...failed, error_class: 'non_error' }).success).toBe(
      true,
    );
    expect(OrderCheckReportSchema.safeParse(failed).success).toBe(false);
    expect(
      OrderCheckReportSchema.safeParse({ ...failed, error_class: `Error: ${PHONE}` }).success,
    ).toBe(false);
    expect(
      OrderCheckReportSchema.safeParse({ ...failed, outcome: 'found', error_class: 'Error' })
        .success,
    ).toBe(false);
  });

  it('takes no free text as outcome', () => {
    for (const outcome of [PHONE, STREET, 'Error: boom']) {
      expect(
        OrderCheckReportSchema.safeParse({
          tool: 'check_menu_item',
          outcome,
          ms: 1,
          call_id: 'call_test_0001',
        }).success,
        outcome,
      ).toBe(false);
    }
  });
});
