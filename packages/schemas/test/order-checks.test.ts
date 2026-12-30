import { describe, expect, it } from 'vitest';
import {
  AddressCheckSchema,
  CheckMenuItemArgsSchema,
  GetCustomerByPhoneArgsSchema,
  GetOpeningStateArgsSchema,
  KnownCustomerCheckSchema,
  MAX_CHOICE_GROUPS,
  MAX_EXTRA_CANDIDATES,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_REMOVALS,
  MAX_SIZE_QUERY_LENGTH,
  MAX_WISHED_COMBOS,
  MenuItemCheckSchema,
  NextStepSchema,
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  OrderQuoteCheckSchema,
  QuoteOrderArgsSchema,
  SavedOrderQuoteCheckSchema,
  SavedQuoteLineSchema,
  ValidateAddressArgsSchema,
  ZoneProblemSchema,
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

  it('needs a query or an item ID, both as what they are', () => {
    for (const args of [
      { item_id: 'Pizza Margherita' },
      { query: 'Pizza', variant_id: 'groß' },
      { size: 'groß' },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });

  // Die KI schickt den Namen gern neben der Kennung mit; was gilt, entscheidet der Kern.
  it('takes name and ID together, for the dish and for the size', () => {
    for (const args of [
      { query: 'Pizza', item_id: ITEM_ID },
      { item_id: ITEM_ID, size: 'groß', variant_id: VARIANT_ID },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(true);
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

describe('check_menu_item arguments for extras and removed ingredients', () => {
  const ids = (count: number) =>
    Array.from(
      { length: count },
      (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
    );
  const names = (count: number) => Array.from({ length: count }, (_, i) => `Belag ${i}`);

  it('takes extras and removed ingredients by spoken name and by ID from a question', () => {
    for (const args of [
      { query: 'Pizza Margherita', extras: ['Käse'], without: ['Zwiebeln'] },
      { item_id: ITEM_ID, variant_id: VARIANT_ID, option_ids: [OFFER_ID] },
      { item_id: ITEM_ID, removed_ingredient_ids: [OFFER_ID], without: ['Oliven'] },
      { item_id: ITEM_ID, extras: ['Käse'], option_ids: [OFFER_ID], choice_ids: [CUSTOMER_ID] },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(true);
    }
  });

  it('bounds names and IDs together by the limits of a position', () => {
    const atLimit = {
      query: 'Pizza',
      extras: names(MAX_POSITION_OPTIONS - 2),
      option_ids: ids(2),
      without: names(MAX_POSITION_REMOVALS - 3),
      removed_ingredient_ids: ids(3),
    };
    expect(CheckMenuItemArgsSchema.safeParse(atLimit).success).toBe(true);
    for (const args of [
      { ...atLimit, extras: names(MAX_POSITION_OPTIONS - 1) },
      { ...atLimit, removed_ingredient_ids: ids(4) },
      { query: 'Pizza', extras: names(MAX_POSITION_OPTIONS + 1) },
      { query: 'Pizza', without: names(MAX_POSITION_REMOVALS + 1) },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success).toBe(false);
    }
  });

  // Ein doppelt genannter Name fiele sonst still auf ein Extra zusammen; die KI soll den Aufruf berichtigen.
  it('rejects a name said twice for extras or for removed ingredients', () => {
    for (const args of [
      { query: 'Pizza', extras: ['Käse', 'Käse'] },
      { query: 'Pizza', without: ['Zwiebeln', 'Zwiebeln'] },
      // Gleich nach dem Normalisieren der Suche.
      { query: 'Pizza', extras: ['Käse', 'KÄSE'] },
      { query: 'Pizza', without: ['Weißwurst', 'Weisswurst'] },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
    expect(
      CheckMenuItemArgsSchema.safeParse({ query: 'Pizza', extras: ['Käse'], without: ['Käse'] })
        .success,
    ).toBe(true);
  });

  it('rejects doubled IDs, IDs that are no IDs, empty or invisible names and prices', () => {
    for (const args of [
      { item_id: ITEM_ID, option_ids: [OFFER_ID, OFFER_ID] },
      { item_id: ITEM_ID, removed_ingredient_ids: [OFFER_ID, OFFER_ID] },
      { item_id: ITEM_ID, option_ids: ['extra Käse'] },
      { query: 'Pizza', extras: [''] },
      { query: 'Pizza', extras: ['   '] },
      { query: 'Pizza', without: ['Zwie\u0000beln'] },
      { query: 'Pizza', extras: ['Kä​se'] },
      { query: 'Pizza', extras: ['x'.repeat(MAX_SIZE_QUERY_LENGTH + 1)] },
      { query: 'Pizza', extras: 'Käse' },
      { query: 'Pizza', option_ids: [OFFER_ID], surcharge_cents: 100 },
      { query: 'Pizza', note: 'ohne Zwiebeln' },
    ]) {
      expect(CheckMenuItemArgsSchema.safeParse(args).success, JSON.stringify(args)).toBe(false);
    }
  });
});

describe('check_menu_item results for extras and removed ingredients', () => {
  const question = {
    item_id: ITEM_ID,
    variant_id: VARIANT_ID,
    item_name: 'Pizza Margherita',
    spoken_index: 0,
    choice_ids: [],
    option_ids: [],
    removed_ingredient_ids: [],
  } as const;
  const chosen = { choice_ids: [], option_ids: [], removed_ingredient_ids: [] } as const;
  const extra = (n: number) => ({ option_id: ids1(n), name: `extra Belag ${n}` });
  const ingredient = (n: number) => ({ ingredient_id: ids1(n), name: `Zutat ${n}` });
  function ids1(n: number): string {
    return `${String(n).padStart(8, '0')}-2222-4222-8222-222222222222`;
  }

  it('names the chosen extras and removed ingredients with the price of the position', () => {
    expect(
      MenuItemCheckSchema.safeParse({
        outcome: 'found',
        next_step: 'proceed',
        item_id: ITEM_ID,
        variant_id: VARIANT_ID,
        item_name: 'Pizza Margherita',
        variant_name: null,
        price_cents: 1050,
        option_ids: [ids1(1)],
        option_names: ['extra Käse'],
        removed_ingredient_ids: [ids1(2)],
        removed_names: ['Zwiebeln'],
      }).success,
    ).toBe(true);
  });

  const found = {
    outcome: 'found',
    next_step: 'proceed',
    item_id: ITEM_ID,
    variant_id: VARIANT_ID,
    item_name: 'Pizza Margherita',
    variant_name: null,
    price_cents: 1050,
    option_ids: [ids1(1)],
    option_names: ['extra Käse'],
    removed_ingredient_ids: [ids1(2)],
    removed_names: ['Zwiebeln'],
  } as const;

  it('pairs every ID of an extra or ingredient with exactly one name, without doubles', () => {
    for (const broken of [
      { option_names: [] },
      { option_names: ['extra Käse', 'Schinken'] },
      { removed_names: [] },
      { option_ids: [ids1(1), ids1(1)], option_names: ['extra Käse', 'extra Käse'] },
      { removed_ingredient_ids: [ids1(2), ids1(2)], removed_names: ['Zwiebeln', 'Zwiebeln'] },
    ]) {
      expect(
        MenuItemCheckSchema.safeParse({ ...found, ...broken }).success,
        JSON.stringify(broken),
      ).toBe(false);
    }
  });

  it('asks only with distinct candidates that are not chosen already', () => {
    const ask = (more: object) =>
      MenuItemCheckSchema.safeParse({
        ...question,
        outcome: 'extra_unknown',
        next_step: 'ask_extra',
        candidates: [extra(1), extra(2)],
        ...more,
      }).success;
    expect(ask({})).toBe(true);
    expect(ask({ candidates: [extra(1), extra(1)] })).toBe(false);
    expect(ask({ candidates: [extra(1), { ...extra(2), name: extra(1).name }] })).toBe(false);
    expect(ask({ option_ids: [ids1(2)] })).toBe(false);
    expect(
      MenuItemCheckSchema.safeParse({
        ...question,
        outcome: 'without_unknown',
        next_step: 'ask_extra',
        removed_ingredient_ids: [ids1(1)],
        candidates: [ingredient(1), ingredient(2)],
      }).success,
    ).toBe(false);
  });

  // Die KI gibt nach der Rueckfrage alles zum Gericht wieder mit, auch die schon gewaehlten Wahlen.
  it('names the choices given so far in a question about an extra', () => {
    const ask = (more: object) =>
      MenuItemCheckSchema.safeParse({
        ...question,
        outcome: 'extra_unknown',
        next_step: 'ask_extra',
        candidates: [extra(1)],
        ...more,
      }).success;
    expect(ask({ choice_ids: [ids1(7)] })).toBe(true);
    expect(ask({ choice_ids: undefined })).toBe(false);
  });

  // Die KI weiss nur ueber die Stelle, welchen gesagten Namen eine Antwort meint; der Satz spricht ihn nicht nach.
  it('points to the spoken name by its place, and says what is chosen when a part is not offered', () => {
    const notOffered = {
      outcome: 'part_not_offered',
      next_step: 'offer_alternative',
      part: 'extra',
      item_id: ITEM_ID,
      item_name: 'Pizza Margherita',
      spoken_index: 2,
      ...chosen,
      option_ids: [ids1(1)],
    };
    expect(MenuItemCheckSchema.safeParse(notOffered).success).toBe(true);
    for (const broken of [
      { spoken_index: undefined },
      { spoken_index: -1 },
      { spoken_index: 1.5 },
      { spoken_index: MAX_POSITION_OPTIONS },
      { option_ids: undefined },
      { choice_ids: undefined },
    ]) {
      expect(
        MenuItemCheckSchema.safeParse({ ...notOffered, ...broken }).success,
        JSON.stringify(broken),
      ).toBe(false);
      expect(
        MenuItemCheckSchema.safeParse({
          ...question,
          outcome: 'extra_unknown',
          next_step: 'ask_extra',
          candidates: [extra(1)],
          ...broken,
        }).success,
      ).toBe(false);
    }
    expect(
      MenuItemCheckSchema.safeParse({
        outcome: 'part_indistinguishable',
        next_step: 'hand_to_human',
        part: 'without',
      }).success,
    ).toBe(false);
  });

  it('hands parts of the same name over to a person', () => {
    for (const part of ['extra', 'without']) {
      expect(
        MenuItemCheckSchema.safeParse({
          outcome: 'part_indistinguishable',
          next_step: 'hand_to_human',
          part,
          spoken_index: 1,
        }).success,
      ).toBe(true);
    }
    expect(
      MenuItemCheckSchema.safeParse({
        outcome: 'part_indistinguishable',
        next_step: 'ask_extra',
        part: 'extra',
        spoken_index: 1,
      }).success,
    ).toBe(false);
  });

  it('asks about an extra or an ingredient with one to five candidates', () => {
    expect(NextStepSchema.options).toContain('ask_extra');
    for (const count of [1, MAX_EXTRA_CANDIDATES]) {
      expect(
        MenuItemCheckSchema.safeParse({
          ...question,
          outcome: 'extra_unknown',
          next_step: 'ask_extra',
          candidates: Array.from({ length: count }, (_, i) => extra(i)),
        }).success,
      ).toBe(true);
      expect(
        MenuItemCheckSchema.safeParse({
          ...question,
          outcome: 'without_unknown',
          next_step: 'ask_extra',
          candidates: Array.from({ length: count }, (_, i) => ingredient(i)),
        }).success,
      ).toBe(true);
    }
    for (const count of [0, MAX_EXTRA_CANDIDATES + 1]) {
      expect(
        MenuItemCheckSchema.safeParse({
          ...question,
          outcome: 'extra_unknown',
          next_step: 'ask_extra',
          candidates: Array.from({ length: count }, (_, i) => extra(i)),
        }).success,
      ).toBe(false);
    }
    // Eine Zutat ist kein Extra: Die Kandidaten tragen die Kennung ihrer eigenen Art.
    expect(
      MenuItemCheckSchema.safeParse({
        ...question,
        outcome: 'without_unknown',
        next_step: 'ask_extra',
        candidates: [extra(1)],
      }).success,
    ).toBe(false);
  });

  it('offers an alternative for a part the dish does not have and hands a missing price over', () => {
    for (const part of ['extra', 'without']) {
      expect(
        MenuItemCheckSchema.safeParse({
          outcome: 'part_not_offered',
          next_step: 'offer_alternative',
          part,
          item_id: ITEM_ID,
          item_name: 'Pizza Margherita',
          spoken_index: 0,
          ...chosen,
        }).success,
      ).toBe(true);
    }
    expect(
      MenuItemCheckSchema.safeParse({
        outcome: 'part_not_offered',
        next_step: 'offer_alternative',
        part: 'note',
        item_id: ITEM_ID,
        item_name: 'Pizza Margherita',
        spoken_index: 0,
        ...chosen,
      }).success,
    ).toBe(false);
    expect(
      MenuItemCheckSchema.safeParse({ outcome: 'price_missing', next_step: 'hand_to_human' })
        .success,
    ).toBe(true);
    expect(
      MenuItemCheckSchema.safeParse({ outcome: 'price_missing', next_step: 'offer_alternative' })
        .success,
    ).toBe(false);
  });
});

describe('check_menu_item result when only the kind is named', () => {
  it('asks which one with exactly outcome and next step', () => {
    const kindOnly = { outcome: 'kind_only', next_step: 'ask_which_item' } as const;
    expect(MenuItemCheckSchema.safeParse(kindOnly).success).toBe(true);
    for (const broken of [
      { next_step: 'offer_alternative' },
      { next_step: 'hand_to_human' },
      { candidates: [{ item_id: ITEM_ID, name: 'Vesuvio' }] },
      { item_id: ITEM_ID },
      { item_name: 'Vesuvio' },
      { category: 'Pizza' },
    ]) {
      expect(
        MenuItemCheckSchema.safeParse({ ...kindOnly, ...broken }).success,
        JSON.stringify(broken),
      ).toBe(false);
    }
  });

  it('is an answer to the AI with a sentence to say', () => {
    expect(
      OrderCheckAnswerSchema.safeParse({
        ok: true,
        tool: 'check_menu_item',
        result: { outcome: 'kind_only', next_step: 'ask_which_item' },
        say: 'Davon gibt es mehrere. Sagen Sie mir bitte den genauen Namen.',
      }).success,
    ).toBe(true);
  });
});

describe('check_menu_item result when a name only sounds alike', () => {
  const candidates = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ item_id: ITEM_ID, name: `Vesuvio ${String(i)}` }));

  it('asks about one to three dishes', () => {
    const similar = { outcome: 'similar', next_step: 'ask_which_item' } as const;
    for (const count of [1, 2, 3]) {
      expect(
        MenuItemCheckSchema.safeParse({ ...similar, candidates: candidates(count) }).success,
      ).toBe(true);
    }
    for (const broken of [
      { ...similar, candidates: [] },
      { ...similar, candidates: candidates(4) },
      { ...similar, next_step: 'proceed', candidates: candidates(1) },
      { ...similar, candidates: candidates(1), query: 'Vesufio' },
    ]) {
      expect(MenuItemCheckSchema.safeParse(broken).success, JSON.stringify(broken)).toBe(false);
    }
  });
});

// Ein Getraenk, ueber seine Sorte gefunden: Die Antwort traegt die Kennungen der schon gesetzten Wahl, damit die KI sie
// an `quote_order` weitergibt. Ohne Sorte fehlt das Feld; Antworten ohne es bleiben gueltig.
describe('check_menu_item results with a choice set by the spoken flavour', () => {
  const choice = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;
  const found = {
    outcome: 'found',
    next_step: 'proceed',
    item_id: ITEM_ID,
    variant_id: VARIANT_ID,
    item_name: 'Softdrink Dose',
    variant_name: null,
    price_cents: 270,
    option_ids: [],
    option_names: [],
    removed_ingredient_ids: [],
    removed_names: [],
  } as const;
  const sizeUnknown = {
    outcome: 'size_unknown',
    next_step: 'ask_size',
    item_id: ITEM_ID,
    item_name: 'Fruchtnektar',
    sizes: [{ variant_id: VARIANT_ID, name: '0,4 l' }],
  } as const;
  const choiceNeeded = {
    outcome: 'choice_needed',
    next_step: 'ask_choice',
    item_id: ITEM_ID,
    variant_id: VARIANT_ID,
    item_name: 'Schorle',
    groups: [
      {
        group_id: choice(9),
        name: 'Kühlung',
        choices: [{ choice_id: choice(8), name: 'mit Eis' }],
      },
    ],
  } as const;
  const candidate = (n: number) => ({ item_id: choice(n), name: `Softdrink ${String(n)} Cola` });
  const ambiguous = {
    outcome: 'ambiguous',
    next_step: 'ask_which_item',
    candidates: [candidate(1), candidate(2)],
  } as const;
  const similar = {
    outcome: 'similar',
    next_step: 'ask_which_item',
    candidates: [candidate(1)],
  } as const;

  it('stays valid without the choice, as before', () => {
    for (const result of [found, sizeUnknown, choiceNeeded, ambiguous, similar]) {
      expect(MenuItemCheckSchema.safeParse(result).success, result.outcome).toBe(true);
    }
  });

  it('names a found drink with its choice, one name per ID', () => {
    expect(
      MenuItemCheckSchema.safeParse({ ...found, choice_ids: [choice(1)], choice_names: ['Orange'] })
        .success,
    ).toBe(true);
  });

  it('carries the choice in a question for the size, for another group and for each candidate', () => {
    for (const result of [
      { ...sizeUnknown, choice_ids: [choice(1)] },
      { ...choiceNeeded, choice_ids: [choice(1)] },
      {
        ...ambiguous,
        candidates: [
          { ...candidate(1), choice_ids: [choice(1)] },
          { ...candidate(2), choice_ids: [choice(2)] },
        ],
      },
      // Ein Kandidat ohne Sorte (ein Artikel, dessen Name so beginnt) neben einem mit Sorte.
      { ...ambiguous, candidates: [candidate(1), { ...candidate(2), choice_ids: [choice(2)] }] },
      { ...similar, candidates: [{ ...candidate(1), choice_ids: [choice(1)] }] },
    ]) {
      expect(MenuItemCheckSchema.safeParse(result).success, JSON.stringify(result)).toBe(true);
    }
  });

  it('rejects an empty, doubled or too long choice and names without IDs', () => {
    const tooMany = Array.from({ length: MAX_CHOICE_GROUPS + 1 }, (_, i) => choice(i + 1));
    for (const broken of [
      { ...found, choice_ids: [], choice_names: [] },
      { ...found, choice_ids: [choice(1), choice(1)], choice_names: ['Cola', 'Cola'] },
      { ...found, choice_ids: tooMany, choice_names: tooMany.map((_, i) => `Sorte ${String(i)}`) },
      { ...found, choice_names: ['Orange'] },
      { ...found, choice_ids: [choice(1)] },
      { ...found, choice_ids: [choice(1)], choice_names: ['Orange', 'Cola'] },
      { ...sizeUnknown, choice_ids: [] },
      { ...sizeUnknown, choice_ids: [choice(1), choice(1)] },
      { ...sizeUnknown, choice_ids: [choice(1)], choice_names: ['Apfel'] },
      { ...choiceNeeded, choice_ids: tooMany },
      { ...ambiguous, candidates: [{ ...candidate(1), choice_ids: [] }, candidate(2)] },
      { ...similar, candidates: [{ ...candidate(1), choice_ids: [choice(1), choice(1)] }] },
    ]) {
      expect(MenuItemCheckSchema.safeParse(broken).success, JSON.stringify(broken)).toBe(false);
    }
  });

  it('accepts as many choices as an item has groups', () => {
    const most = Array.from({ length: MAX_CHOICE_GROUPS }, (_, i) => choice(i + 1));
    expect(
      MenuItemCheckSchema.safeParse({
        ...found,
        choice_ids: most,
        choice_names: most.map((_, i) => `Sorte ${String(i)}`),
      }).success,
    ).toBe(true);
  });
});

describe('invalid arguments the AI does not get right', () => {
  const rejected = {
    ok: false,
    tool: 'check_menu_item',
    error: 'invalid_arguments',
    issues: [{ path: 'item_id', code: 'invalid_format' }],
  } as const;

  it('is a silent retry, or a sentence that asks the caller again', () => {
    for (const answer of [
      { ...rejected, next_step: 'retry_call', say: '' },
      { ...rejected, next_step: 'ask_which_item', say: 'Welches Gericht möchten Sie?' },
      { ...rejected, tool: 'validate_address', next_step: 'ask_street', say: 'Wo wohnen Sie?' },
    ]) {
      expect(OrderCheckAnswerSchema.safeParse(answer).success, JSON.stringify(answer)).toBe(true);
    }
    for (const answer of [
      { ...rejected, next_step: 'retry_call', say: 'Welches Gericht möchten Sie?' },
      { ...rejected, next_step: 'ask_which_item', say: '' },
      { ...rejected, next_step: 'proceed', say: 'Weiter.' },
    ]) {
      expect(OrderCheckAnswerSchema.safeParse(answer).success, JSON.stringify(answer)).toBe(false);
    }
  });
});

describe('quote_order arguments for extras and removed ingredients', () => {
  const position = (more: object) => ({ order_type: 'pickup', items: [{ ...ITEM, ...more }] });
  const ids = (count: number) =>
    Array.from(
      { length: count },
      (_, i) => `${String(i).padStart(8, '0')}-3333-4333-8333-333333333333`,
    );

  it('takes choices, extras and removed ingredients by ID', () => {
    for (const more of [
      { choice_ids: [OFFER_ID] },
      { option_ids: [OFFER_ID] },
      { removed_ingredient_ids: [OFFER_ID] },
      { option_ids: ids(MAX_POSITION_OPTIONS), removed_ingredient_ids: ids(MAX_POSITION_REMOVALS) },
    ]) {
      expect(QuoteOrderArgsSchema.safeParse(position(more)).success, JSON.stringify(more)).toBe(
        true,
      );
    }
  });

  it('rejects more than a position takes, doubles, names and prices of extras', () => {
    for (const more of [
      { option_ids: ids(MAX_POSITION_OPTIONS + 1) },
      { removed_ingredient_ids: ids(MAX_POSITION_REMOVALS + 1) },
      { option_ids: [OFFER_ID, OFFER_ID] },
      { option_ids: ['extra Käse'] },
      { extras: ['Käse'] },
      { without: ['Zwiebeln'] },
      { option_ids: [OFFER_ID], surcharge_cents: 100 },
      { line_total_cents: 1200 },
    ]) {
      expect(QuoteOrderArgsSchema.safeParse(position(more)).success, JSON.stringify(more)).toBe(
        false,
      );
    }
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

  it('rejects a requested time as a date: the day is a word, the server computes the date', () => {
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

  // Gewünschte Kombis ordnet der Server erst Positionen zu, aus Tag und Uhrzeit rechnet er das Datum; alles andere
  // ist schon der Entwurf.
  it('is, apart from the wished combos and time, a draft the one quote of the core accepts unchanged', () => {
    const { combos, combo_answer, requested_day, requested_time, ...rest }: QuoteOrderArgs =
      QuoteOrderArgsSchema.parse(DELIVERY);
    const draft: OrderQuoteDraft = rest;
    expect(draft.order_type).toBe('delivery');
    expect([combos, combo_answer, requested_day, requested_time]).toEqual(Array(4).fill(undefined));
  });

  describe('combos', () => {
    const OFFER = 'aaaaaaaa-1111-4111-8111-111111111111';
    const withCombos = (extra: object) =>
      QuoteOrderArgsSchema.safeParse({ ...DELIVERY, ...extra }).success;

    it('names a combo only by the identifier of its offer, the same one twice for two pieces', () => {
      expect(withCombos({ combos: [{ offer_id: OFFER }, { offer_id: OFFER }] })).toBe(true);
      expect(withCombos({ combos: [] })).toBe(true);
      expect(withCombos({ combos: [{ offer_id: 'Duo' }] })).toBe(false);
    });

    it('takes no price, saving, name or position from the AI', () => {
      for (const extra of [
        { combo_price_cents: 900 },
        { saving_cents: 300 },
        { name: 'Duo' },
        { item_indexes: [0] },
        { picks: [] },
      ]) {
        const combos = [{ offer_id: OFFER, ...extra }];
        expect(withCombos({ combos }), JSON.stringify(extra)).toBe(false);
      }
    });

    it('limits the number of wished combos', () => {
      const of = (n: number) => Array.from({ length: n }, () => ({ offer_id: OFFER }));
      expect(withCombos({ combos: of(MAX_WISHED_COMBOS) })).toBe(true);
      expect(withCombos({ combos: of(MAX_WISHED_COMBOS + 1) })).toBe(false);
    });

    it('answers the hint only with „ja“ or „nein“, without naming an offer', () => {
      expect(withCombos({ combo_answer: 'ja' })).toBe(true);
      expect(withCombos({ combo_answer: 'nein' })).toBe(true);
      for (const answer of ['', 'vielleicht', true, OFFER, { offer_id: OFFER }]) {
        expect(withCombos({ combo_answer: answer }), JSON.stringify(answer)).toBe(false);
      }
    });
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
  it('accepts the order type, whatever text the provider puts there, or nothing', () => {
    for (const args of [
      {},
      { order_type: 'delivery' },
      { order_type: 'unclear' },
      { order_type: '' },
    ]) {
      expect(GetCustomerByPhoneArgsSchema.safeParse(args).success).toBe(true);
    }
  });

  it('rejects a phone number in the arguments: the number comes from the server', () => {
    expect(GetCustomerByPhoneArgsSchema.safeParse({ phone: PHONE }).success).toBe(false);
    expect(GetCustomerByPhoneArgsSchema.safeParse({ caller_phone: PHONE }).success).toBe(false);
  });
});

describe('a line of a saved quote', () => {
  const line = {
    item_index: 0,
    item_name: 'Pizza Margherita',
    variant_name: null,
    quantity: 1,
    line_total_cents: 950,
    choice_names: [],
    option_names: [],
    removed_names: [],
  } as const;
  const names = (count: number) => Array.from({ length: count }, (_, i) => `Teil ${i}`);

  it('names at most as many choices, extras and removals as a position takes', () => {
    expect(
      SavedQuoteLineSchema.safeParse({
        ...line,
        choice_names: names(MAX_CHOICE_GROUPS),
        option_names: names(MAX_POSITION_OPTIONS),
        removed_names: names(MAX_POSITION_REMOVALS),
      }).success,
    ).toBe(true);
    for (const more of [
      { choice_names: names(MAX_CHOICE_GROUPS + 1) },
      { option_names: names(MAX_POSITION_OPTIONS + 1) },
      { removed_names: names(MAX_POSITION_REMOVALS + 1) },
    ]) {
      expect(SavedQuoteLineSchema.safeParse({ ...line, ...more }).success).toBe(false);
    }
  });
});

describe('answer to the AI', () => {
  it('knows of a found customer only the street, never name, number, ID or the rest', () => {
    const found = { outcome: 'found', next_step: 'proceed', street: STREET } as const;
    expect(KnownCustomerCheckSchema.safeParse(found).success).toBe(true);
    expect(KnownCustomerCheckSchema.safeParse({ ...found, street: null }).success).toBe(false);
    for (const extra of [
      { house_number: '7a' },
      { postal_code: '99901' },
      { city_district: null },
      { floor: '2. OG' },
      { phone_display: PHONE },
      { customer_id: CUSTOMER_ID },
      { name: 'Testkunde (erfunden)' },
    ]) {
      expect(
        KnownCustomerCheckSchema.safeParse({ ...found, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it('never carries a field of the address, the name or the ID of a found customer', () => {
    const answer = {
      ok: true,
      tool: 'get_customer_by_phone',
      result: { outcome: 'found', next_step: 'proceed' },
      say: 'Soll es wieder an die Teststraße gehen?',
    };
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    for (const extra of [
      { name: 'Testkunde (erfunden)' },
      { customer_id: CUSTOMER_ID },
      { street: STREET },
      { house_number: '7a' },
      { postal_code: '99901' },
    ]) {
      const result = { ...answer.result, ...extra };
      expect(
        OrderCheckAnswerSchema.safeParse({ ...answer, result }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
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
          option_names: [],
          removed_names: [],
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
      summary_parts: {
        start: 'summary',
        part_1: '',
        part_2: '',
        part_3: '',
        part_4: '',
        part_5: '',
        part_6: '',
      },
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

  it('names field and kind of error for invalid arguments, and only there', () => {
    const report = {
      tool: 'quote_order',
      outcome: 'invalid_arguments',
      ms: 3,
      call_id: 'call_test_0001',
    };
    const accepts = (fields: unknown, outcome = report.outcome): boolean =>
      OrderCheckReportSchema.safeParse({ ...report, outcome, invalid_fields: fields }).success;
    expect(accepts(['items.0.variant_id:invalid_format', ':unrecognized_keys'])).toBe(true);
    expect(accepts(undefined)).toBe(false);
    expect(accepts([])).toBe(false);
    expect(accepts(Array.from({ length: 21 }, () => 'items:too_small'))).toBe(false);
    expect(accepts(['items:too_small'], 'ok')).toBe(false);
    for (const leak of [PHONE, `${PHONE}:custom`, 'contact_name:Geheim', STREET]) {
      expect(accepts([leak]), leak).toBe(false);
    }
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

// Warum sich ein Ort nicht zuordnen laesst, unterscheidet erst das Protokoll: Ein Name, der zu keiner Zone passt, ein
// Name, den zwei Zonen tragen, und eine Zone ohne Gebuehr oder Mindestwert sind verschiedene Fehler (ADR 0053, Nachtrag
// 2026-12-30). Nur der Code steht da, nie der Ort.
describe('the reason a place cannot be assigned', () => {
  const UNAVAILABLE = { outcome: 'zone_unavailable', next_step: 'hand_to_human' } as const;
  const AMBIGUOUS = {
    outcome: 'ambiguous',
    next_step: 'ask_district',
    candidates: [
      { postal_code: '99901', city_district: 'Testviertel-Nord (erfunden)' },
      { postal_code: '99901', city_district: 'Testviertel-Süd (erfunden)' },
    ],
  } as const;
  const RESULTS = [
    ['the address check', AddressCheckSchema],
    ['the quote check', OrderQuoteCheckSchema],
    ['the saved quote', SavedOrderQuoteCheckSchema],
  ] as const;

  it('knows exactly three reasons', () => {
    expect(ZoneProblemSchema.options).toEqual([
      'district_unknown',
      'name_not_unique',
      'zone_incomplete',
    ]);
  });

  it.each(RESULTS)('requires the reason of a zone that cannot be assigned in %s', (_l, schema) => {
    for (const reason of ZoneProblemSchema.options) {
      expect(schema.safeParse({ ...UNAVAILABLE, reason }).success, reason).toBe(true);
    }
    expect(schema.safeParse(UNAVAILABLE).success).toBe(false);
    for (const reason of ['', 'district', STREET, 'Testviertel-Nord (erfunden)']) {
      expect(schema.safeParse({ ...UNAVAILABLE, reason }).success, reason).toBe(false);
    }
  });

  it.each(RESULTS)('lets a question for the district name an unknown one in %s', (_l, schema) => {
    expect(schema.safeParse(AMBIGUOUS).success).toBe(true);
    expect(schema.safeParse({ ...AMBIGUOUS, reason: 'district_unknown' }).success).toBe(true);
    for (const reason of ['name_not_unique', 'zone_incomplete', 'Testviertel (erfunden)']) {
      expect(schema.safeParse({ ...AMBIGUOUS, reason }).success, reason).toBe(false);
    }
  });

  it('gives the AI the reason in the answer of both functions', () => {
    const handedOver = { ...UNAVAILABLE, reason: 'district_unknown' } as const;
    const say = 'Ich verbinde Sie mit dem Restaurant.';
    expect(
      OrderCheckAnswerSchema.safeParse({
        ok: true,
        tool: 'validate_address',
        result: handedOver,
        say,
      }).success,
    ).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse({
        ok: true,
        tool: 'quote_order',
        result: handedOver,
        next_step: 'hand_to_human',
        say,
      }).success,
    ).toBe(true);
    expect(
      OrderCheckAnswerSchema.safeParse({
        ok: true,
        tool: 'validate_address',
        result: { ...AMBIGUOUS, reason: 'district_unknown' },
        say: 'Den Ortsteil kenne ich so nicht. Ist es Nord oder Süd?',
      }).success,
    ).toBe(true);
  });

  it('reports the reason with a zone that cannot be assigned and with an unknown district only', () => {
    const report = { tool: 'validate_address', ms: 3, call_id: 'call_test_0001' } as const;
    const accepts = (outcome: string, reason?: string): boolean =>
      OrderCheckReportSchema.safeParse({
        ...report,
        outcome,
        ...(reason === undefined ? {} : { reason }),
      }).success;
    for (const reason of ZoneProblemSchema.options) {
      expect(accepts('zone_unavailable', reason), reason).toBe(true);
    }
    expect(accepts('zone_unavailable')).toBe(false);
    expect(accepts('ambiguous', 'district_unknown')).toBe(true);
    expect(accepts('ambiguous')).toBe(true);
    for (const outcome of ['in_area', 'outside_area', 'found', 'ok']) {
      expect(accepts(outcome, 'district_unknown'), outcome).toBe(false);
    }
    for (const leak of [STREET, PHONE, 'Testviertel-Nord (erfunden)', '99901']) {
      expect(accepts('zone_unavailable', leak), leak).toBe(false);
    }
  });
});
