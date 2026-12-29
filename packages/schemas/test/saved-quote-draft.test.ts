import { describe, expect, it } from 'vitest';
import {
  ConversationRefSchema,
  CreateOrderFromQuoteInputSchema,
  CreateOrderFromQuoteResultSchema,
  CreateOrderInputSchema,
  DiscardConversationQuotesInputSchema,
  DiscardConversationQuotesResultSchema,
  ORDER_QUOTE_VALIDITY_SECONDS,
  SavedQuoteDraftSchema,
  OrderQuoteErrorSchema,
  SaveOrderQuoteInputSchema,
  SaveOrderQuoteResultSchema,
} from '@fluvo/schemas';

// Angebot mit Nummer (ADR 0070 Punkte 2 und 3): Der Entwurf hat die Form der `createOrder`-Eingabe ohne Akteur, Kanal,
// Idempotenz-Schluessel und erwartete Summe; eine Definition, aus dem Schema von `createOrder` abgeleitet. Die Summe
// kommt nie vom Aufrufer. Angelegt wird aus dem Angebot nur ueber seine Nummer; Akteur und Kanal setzt der Aufrufer.
// Ergebnisse sind strikt, damit nie ein Feld mit Personendaten oder ein fremder Betrag hinausgeht. Erfundene Werte.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';
const CONVERSATION = '44444444-4444-4444-8444-444444444444';
const ADDRESS = { street: 'Teststraße', house_number: '7a', postal_code: '99901' } as const;
const PHONE = '+49 30 23125 301';

const items = [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }] as const;

const drafts = {
  pickup: { order_type: 'pickup', items, contact_name: 'Erika Beispiel (erfunden)' },
  takeaway: { order_type: 'takeaway', items },
  delivery: {
    order_type: 'delivery',
    items,
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: PHONE,
    delivery_address: ADDRESS,
  },
} as const;

const ORDER_TYPES = ['pickup', 'takeaway', 'delivery'] as const;

function unknownKeysOf(result: {
  readonly success: boolean;
  readonly error?: { readonly issues: readonly unknown[] } | undefined;
}): readonly string[] {
  if (result.success || result.error === undefined) return [];
  return result.error.issues.flatMap((issue) => {
    if (typeof issue !== 'object' || issue === null) return [];
    if (!('code' in issue) || issue.code !== 'unrecognized_keys') return [];
    if (!('keys' in issue) || !Array.isArray(issue.keys)) return [];
    return issue.keys.filter((key): key is string => typeof key === 'string');
  });
}

describe('SavedQuoteDraftSchema', () => {
  it.each(ORDER_TYPES)('accepts a %s draft', (orderType) => {
    expect(SavedQuoteDraftSchema.safeParse(drafts[orderType]).success).toBe(true);
  });

  // Was die Telefon-KI nie bestimmt: wer handelt, ueber welchen Kanal, unter welchem Schluessel, mit welcher Summe.
  it.each(
    ORDER_TYPES.flatMap((orderType) =>
      (
        [
          ['actor', 'voice'],
          ['channel', 'voice'],
          ['idempotency_key', 'quote-key-0001'],
          ['expected_total_cents', 1450],
        ] as const
      ).map(([field, value]) => [orderType, field, value] as const),
    ),
  )('rejects a %s draft carrying %s as an unknown key', (orderType, field, value) => {
    const parsed = SavedQuoteDraftSchema.safeParse({ ...drafts[orderType], [field]: value });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual([field]);
  });

  it.each(ORDER_TYPES)('rejects a total from the caller on a %s draft', (orderType) => {
    const parsed = SavedQuoteDraftSchema.safeParse({ ...drafts[orderType], total_cents: 1450 });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual(['total_cents']);
  });

  it('rejects a delivery address on a pickup draft', () => {
    const parsed = SavedQuoteDraftSchema.safeParse({
      ...drafts.pickup,
      delivery_address: ADDRESS,
    });
    expect(parsed.success).toBe(false);
  });

  it('keeps the rule that a duration and a requested time exclude each other', () => {
    const parsed = SavedQuoteDraftSchema.safeParse({
      ...drafts.pickup,
      confirmed_minutes: 20,
      requested_time: { date: '2026-10-06', time: '19:00' },
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a draft without positions', () => {
    expect(SavedQuoteDraftSchema.safeParse({ ...drafts.pickup, items: [] }).success).toBe(false);
  });

  // Eine Definition: Der Entwurf mit Akteur, Kanal und Schluessel ist eine gueltige Eingabe von `createOrder`.
  it.each(ORDER_TYPES)(
    'a %s draft with actor, channel and key is a valid createOrder input',
    (orderType) => {
      const draft = SavedQuoteDraftSchema.parse(drafts[orderType]);
      const parsed = CreateOrderInputSchema.safeParse({
        ...draft,
        actor: 'voice',
        channel: 'voice',
        idempotency_key: `quote:${QUOTE_ID}`,
      });
      expect(parsed.success).toBe(true);
    },
  );
});

describe('ConversationRefSchema', () => {
  it('accepts an internal id of the conversation', () => {
    expect(ConversationRefSchema.safeParse(CONVERSATION).success).toBe(true);
  });

  it.each([
    ['a phone number', PHONE],
    ['a phone number without spaces', '+493023125301'],
    ['an empty string', ''],
    ['free text', 'Anruf von Erika'],
  ] as const)('rejects %s', (_label, value) => {
    expect(ConversationRefSchema.safeParse(value).success).toBe(false);
  });
});

describe('ORDER_QUOTE_VALIDITY_SECONDS', () => {
  it('is ten minutes', () => {
    expect(ORDER_QUOTE_VALIDITY_SECONDS).toBe(600);
  });
});

describe('SaveOrderQuoteInputSchema', () => {
  const input = { conversation_ref: CONVERSATION, actor: 'voice', draft: drafts.delivery } as const;

  it('accepts the conversation, the actor and the draft', () => {
    expect(SaveOrderQuoteInputSchema.safeParse(input).success).toBe(true);
  });

  it.each([
    ['total_cents', 1450],
    ['expires_at', '2026-10-06T10:10:00.000Z'],
    ['quote_id', QUOTE_ID],
    ['channel', 'voice'],
  ] as const)('rejects %s from the caller as an unknown key', (field, value) => {
    const parsed = SaveOrderQuoteInputSchema.safeParse({ ...input, [field]: value });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual([field]);
  });

  it('rejects a draft that carries a total', () => {
    expect(
      SaveOrderQuoteInputSchema.safeParse({
        ...input,
        draft: { ...drafts.delivery, total_cents: 1450 },
      }).success,
    ).toBe(false);
  });

  it('rejects a phone number as the conversation', () => {
    expect(SaveOrderQuoteInputSchema.safeParse({ ...input, conversation_ref: PHONE }).success).toBe(
      false,
    );
  });

  it.each(['conversation_ref', 'actor', 'draft'] as const)('requires %s', (field) => {
    const { [field]: _omitted, ...rest } = input;
    expect(SaveOrderQuoteInputSchema.safeParse(rest).success).toBe(false);
  });
});

describe('SaveOrderQuoteResultSchema', () => {
  const line = {
    item_index: 0,
    item_name: 'Pizza Testfall (erfunden)',
    variant_name: 'gross',
    quantity: 2,
    line_total_cents: 2400,
    choice_names: [],
    option_names: [],
    removed_names: [],
  } as const;
  const okPickup = {
    ok: true,
    quote_id: QUOTE_ID,
    expires_at: '2026-10-06T10:10:00.000Z',
    order_type: 'pickup',
    lines: [line],
    subtotal_cents: 2400,
    delivery_fee_cents: null,
    total_cents: 2400,
    promised_minutes: 20,
  } as const;
  const okDelivery = {
    ...okPickup,
    order_type: 'delivery',
    delivery_fee_cents: 250,
    total_cents: 2650,
  } as const;

  it('reads a saved pickup quote without a delivery fee', () => {
    expect(SaveOrderQuoteResultSchema.safeParse(okPickup).success).toBe(true);
  });

  it('reads a saved delivery quote with its delivery fee', () => {
    expect(SaveOrderQuoteResultSchema.safeParse(okDelivery).success).toBe(true);
  });

  it('rejects a delivery fee on a pickup', () => {
    expect(
      SaveOrderQuoteResultSchema.safeParse({ ...okPickup, delivery_fee_cents: 250 }).success,
    ).toBe(false);
  });

  // Der Entwurf mit Name, Adresse und Rufnummer bleibt in der Tabelle; das Ergebnis traegt nur Nummer und Rechnung.
  it.each([
    ['the draft', 'draft', drafts.delivery],
    ['a phone number', 'contact_phone', PHONE],
    ['the conversation', 'conversation_ref', CONVERSATION],
  ] as const)('rejects %s next to a saved quote', (_label, field, value) => {
    const parsed = SaveOrderQuoteResultSchema.safeParse({ ...okDelivery, [field]: value });
    expect(parsed.success).toBe(false);
  });

  it.each(['quote_id', 'expires_at', 'total_cents', 'lines'] as const)(
    'requires %s on a saved quote',
    (field) => {
      const { [field]: _omitted, ...rest } = okDelivery;
      expect(SaveOrderQuoteResultSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each([
    'invalid_input',
    'not_found',
    'item_unavailable',
    'outside_delivery_area',
    'below_minimum_order',
    'closed',
    'day_closed',
  ] as const)('reads the rejection %s', (error) => {
    expect(SaveOrderQuoteResultSchema.safeParse({ ok: false, error }).success).toBe(true);
  });

  // Ohne erwartete Summe kann sich beim Ablegen keine Summe aendern.
  it('never reads total_changed', () => {
    expect(
      SaveOrderQuoteResultSchema.safeParse({
        ok: false,
        error: 'total_changed',
        total_cents: 1600,
      }).success,
    ).toBe(false);
  });

  it('reads a rejected combo choice', () => {
    expect(
      SaveOrderQuoteResultSchema.safeParse({
        ok: false,
        error: 'combo_not_allowed',
        combo_index: 0,
        item_index: null,
      }).success,
    ).toBe(true);
  });
});

describe('CreateOrderFromQuoteInputSchema', () => {
  const input = {
    quote_id: QUOTE_ID,
    conversation_ref: CONVERSATION,
    actor: 'voice',
    channel: 'voice',
  } as const;

  it('accepts the quote number, the conversation, the actor and the channel', () => {
    expect(CreateOrderFromQuoteInputSchema.safeParse(input).success).toBe(true);
  });

  it.each([
    ['expected_total_cents', 1450],
    ['idempotency_key', 'quote-key-0002'],
    ['items', items],
    ['total_cents', 1450],
  ] as const)('rejects %s as an unknown key', (field, value) => {
    const parsed = CreateOrderFromQuoteInputSchema.safeParse({ ...input, [field]: value });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual([field]);
  });

  it.each([
    ['not a uuid', 'angebot-1'],
    ['empty', ''],
  ] as const)('rejects a quote number that is %s', (_label, quoteId) => {
    expect(CreateOrderFromQuoteInputSchema.safeParse({ ...input, quote_id: quoteId }).success).toBe(
      false,
    );
  });

  it.each(['quote_id', 'conversation_ref', 'actor', 'channel'] as const)('requires %s', (field) => {
    const { [field]: _omitted, ...rest } = input;
    expect(CreateOrderFromQuoteInputSchema.safeParse(rest).success).toBe(false);
  });
});

describe('CreateOrderFromQuoteResultSchema', () => {
  it('knows exactly the three quote rejections', () => {
    expect([...OrderQuoteErrorSchema.options].sort()).toEqual([
      'quote_expired',
      'quote_superseded',
      'quote_unknown',
    ]);
  });

  it.each(['quote_unknown', 'quote_superseded', 'quote_expired'] as const)('reads %s', (error) => {
    expect(CreateOrderFromQuoteResultSchema.safeParse({ ok: false, error }).success).toBe(true);
  });

  // Das Angebot selbst gilt noch; die Bestellung ist nur zu gross, als dass die KI sie anlegt (FA-01 9b).
  it('reads large_order, on saving as on ordering', () => {
    const refused = { ok: false, error: 'large_order' };
    expect(CreateOrderFromQuoteResultSchema.safeParse(refused).success).toBe(true);
    expect(SaveOrderQuoteResultSchema.safeParse(refused).success).toBe(true);
  });

  // Eine Ablehnung verraet nie, wo oder mit welcher Summe das Angebot existiert.
  it.each([
    ['a total', 'total_cents', 1450],
    ['the conversation', 'conversation_ref', CONVERSATION],
    ['the expiry', 'expires_at', '2026-10-06T10:10:00.000Z'],
  ] as const)('rejects quote_unknown with %s', (_label, field, value) => {
    expect(
      CreateOrderFromQuoteResultSchema.safeParse({
        ok: false,
        error: 'quote_unknown',
        [field]: value,
      }).success,
    ).toBe(false);
  });

  it('reads a created order', () => {
    expect(
      CreateOrderFromQuoteResultSchema.safeParse({
        ok: true,
        order_id: '55555555-5555-4555-8555-555555555555',
        order_number: '17',
        status: 'received',
      }).success,
    ).toBe(true);
  });

  it('reads a changed total with the newly computed total', () => {
    expect(
      CreateOrderFromQuoteResultSchema.safeParse({
        ok: false,
        error: 'total_changed',
        total_cents: 1600,
      }).success,
    ).toBe(true);
  });

  it('reads the rejections of createOrder', () => {
    expect(
      CreateOrderFromQuoteResultSchema.safeParse({ ok: false, error: 'item_unavailable' }).success,
    ).toBe(true);
  });
});

describe('discarding the quotes of a conversation', () => {
  it('takes only the conversation', () => {
    expect(
      DiscardConversationQuotesInputSchema.safeParse({ conversation_ref: CONVERSATION }).success,
    ).toBe(true);
    const parsed = DiscardConversationQuotesInputSchema.safeParse({
      conversation_ref: CONVERSATION,
      quote_id: QUOTE_ID,
    });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual(['quote_id']);
  });

  it('reads the number of discarded quotes', () => {
    expect(
      DiscardConversationQuotesResultSchema.safeParse({ ok: true, discarded: 2 }).success,
    ).toBe(true);
    expect(
      DiscardConversationQuotesResultSchema.safeParse({ ok: true, discarded: -1 }).success,
    ).toBe(false);
    expect(
      DiscardConversationQuotesResultSchema.safeParse({ ok: true, discarded: 2, extra: 1 }).success,
    ).toBe(false);
  });
});

// Quittiert wird eine Bestellung nur von der Annahme, nie ueber ein Angebot (ADR 0010): Das Merkmal gehoert nicht in
// den Entwurf, und die Anlage aus dem Angebot kennt es auch nicht.
describe('the acknowledged mark never travels with a quote', () => {
  it.each(
    ORDER_TYPES.flatMap((orderType) => [true, false].map((value) => [orderType, value] as const)),
  )('rejects a %s draft carrying acknowledged: %s as an unknown key', (orderType, value) => {
    const parsed = SavedQuoteDraftSchema.safeParse({ ...drafts[orderType], acknowledged: value });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual(['acknowledged']);
  });

  it('rejects a save input whose draft carries acknowledged', () => {
    expect(
      SaveOrderQuoteInputSchema.safeParse({
        conversation_ref: CONVERSATION,
        actor: 'voice',
        draft: { ...drafts.pickup, acknowledged: true },
      }).success,
    ).toBe(false);
  });

  it('the input to create from a quote has no acknowledged field', () => {
    const parsed = CreateOrderFromQuoteInputSchema.safeParse({
      quote_id: QUOTE_ID,
      conversation_ref: CONVERSATION,
      actor: 'voice',
      channel: 'voice',
      acknowledged: false,
    });
    expect(parsed.success).toBe(false);
    expect(unknownKeysOf(parsed)).toEqual(['acknowledged']);
  });

  // Die Antwort auf „Adresse merken?“ gibt der Gast im Gespraech; sie bleibt Teil des Entwurfs.
  it.each(['yes', 'no', 'not_asked'] as const)(
    'keeps remember_customer: %s in the draft',
    (answer) => {
      const parsed = SavedQuoteDraftSchema.safeParse({
        ...drafts.delivery,
        remember_customer: answer,
      });
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data).toMatchObject({ remember_customer: answer });
    },
  );
});

// Die Nummer eines Angebots und die Kennung eines Gespraechs sind uuids; als Text gibt es sie gross und klein. Der
// Schluessel `quote:<Nummer>` entsteht aus dem Text, also kommt jede Kennung kleingeschrieben aus dem Schema: Eine
// Nummer, gross oder klein, ergibt genau einen Schluessel.
describe('quote and conversation ids come out in lower case', () => {
  const MIXED_ID = 'AbCdEf12-3456-4789-8aBc-DEF012345678';
  const LOWER_ID = 'abcdef12-3456-4789-8abc-def012345678';
  const MIXED_CONVERSATION = 'FEDCBA98-7654-4321-8FED-CBA987654321';
  const LOWER_CONVERSATION = 'fedcba98-7654-4321-8fed-cba987654321';

  it('the conversation reference', () => {
    expect(ConversationRefSchema.parse(MIXED_CONVERSATION)).toBe(LOWER_CONVERSATION);
  });

  it('the input to save a quote', () => {
    const parsed = SaveOrderQuoteInputSchema.parse({
      conversation_ref: MIXED_CONVERSATION,
      actor: 'voice',
      draft: drafts.pickup,
    });
    expect(parsed.conversation_ref).toBe(LOWER_CONVERSATION);
  });

  it('the input to create from a quote', () => {
    const parsed = CreateOrderFromQuoteInputSchema.parse({
      quote_id: MIXED_ID,
      conversation_ref: MIXED_CONVERSATION,
      actor: 'voice',
      channel: 'voice',
    });
    expect(parsed).toMatchObject({ quote_id: LOWER_ID, conversation_ref: LOWER_CONVERSATION });
  });

  it('the input to discard the quotes of a conversation', () => {
    expect(
      DiscardConversationQuotesInputSchema.parse({ conversation_ref: MIXED_CONVERSATION }),
    ).toEqual({ conversation_ref: LOWER_CONVERSATION });
  });
});
