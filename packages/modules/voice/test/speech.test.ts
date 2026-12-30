import {
  speakAddressCheck,
  speakCreateOrderCheck,
  speakCustomerCheck,
  speakMenuItemCheck,
  speakOpeningCheck,
  speakOrderQuoteCheck,
  speakSavedQuoteCheck,
} from '@fluvo/module-voice';
import {
  MAX_SPOKEN_LENGTH,
  type AddressCheck,
  type MenuItemCheck,
  type OpeningCheck,
  type KnownCustomerCheck,
  type OrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Sprechtexte fuer die KI am Telefon: je Ergebnis-Variante ein kurzer deutscher Satz. Euro im deutschen Format,
// Uhrzeiten in der Zeitzone des Restaurants, nie eine ID oder Rufnummer, und kein Betrag wird gerechnet: Der Satz
// nennt nur, was im Ergebnis steht. Erfundene Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const OTHER_VARIANT = '33333333-3333-4333-8333-333333333333';
const ZONE = '44444444-4444-4444-8444-444444444444';
const GROUP = '66666666-6666-4666-8666-666666666666';
const CHOICE = '77777777-7777-4777-8777-777777777777';

// Dienstag, 02:00 Uhr in Berlin. Die Beispiele „geschlossen“ öffnen am selben Dienstag um 11:00 Uhr.
const NOW = new Date('2026-10-06T00:00:00.000Z');

// Je Ergebnis-Variante genau ein Beispiel, mit ihrer eigenen Form.
type ByOutcome<T extends { readonly outcome: string }> = {
  readonly [K in T['outcome']]: Extract<T, { readonly outcome: K }>;
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// Mindestens sieben Ziffern am Stück; eine Ziffer für Ziffer gesprochene Postleitzahl ist keine Rufnummer.
const PHONE_LIKE = /\d(?: ?\d){6,}/;

function expectSpeakable(text: string, label: string): void {
  expect(text.trim().length, label).toBeGreaterThan(0);
  expect(text.length, label).toBeLessThanOrEqual(MAX_SPOKEN_LENGTH);
  expect(text, label).not.toMatch(UUID);
  expect(text, label).not.toMatch(PHONE_LIKE);
  expect(text, label).not.toMatch(/undefined|null|NaN|\[object/);
}

const MENU = {
  found: {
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
  },
  ambiguous: {
    outcome: 'ambiguous',
    next_step: 'ask_which_item',
    candidates: [
      { item_id: ITEM, name: 'Pizza Margherita' },
      { item_id: VARIANT, name: 'Pizza Margherita Spezial' },
    ],
  },
  similar: {
    outcome: 'similar',
    next_step: 'ask_which_item',
    candidates: [{ item_id: ITEM, name: 'Frutti di Mare' }],
  },
  not_found: { outcome: 'not_found', next_step: 'offer_alternative' },
  indistinguishable: { outcome: 'indistinguishable', next_step: 'hand_to_human' },
  kind_only: { outcome: 'kind_only', next_step: 'ask_which_item' },
  part_not_on_item: { outcome: 'part_not_on_item', next_step: 'hand_to_human' },
  unavailable: {
    outcome: 'unavailable',
    next_step: 'offer_alternative',
    item_id: ITEM,
    item_name: 'Pizza Funghi',
  },
  size_unknown: {
    outcome: 'size_unknown',
    next_step: 'ask_size',
    item_id: ITEM,
    item_name: 'Pizza Margherita',
    sizes: [
      { variant_id: VARIANT, name: 'klein (26 cm)' },
      { variant_id: OTHER_VARIANT, name: 'groß (32 cm)' },
    ],
  },
  choice_needed: {
    outcome: 'choice_needed',
    next_step: 'ask_choice',
    item_id: ITEM,
    variant_id: VARIANT,
    item_name: 'Pasta nach Wahl',
    groups: [
      {
        group_id: GROUP,
        name: 'Nudelsorte',
        choices: [
          { choice_id: CHOICE, name: 'Penne' },
          { choice_id: OTHER_VARIANT, name: 'Rigatoni' },
        ],
      },
    ],
  },
  extra_unknown: {
    outcome: 'extra_unknown',
    next_step: 'ask_extra',
    item_id: ITEM,
    variant_id: VARIANT,
    item_name: 'Pizza Extrawunsch',
    spoken_index: 0,
    choice_ids: [],
    option_ids: [],
    removed_ingredient_ids: [],
    candidates: [
      { option_id: CHOICE, name: 'Schinken roh' },
      { option_id: OTHER_VARIANT, name: 'Schinken gekocht' },
    ],
  },
  without_unknown: {
    outcome: 'without_unknown',
    next_step: 'ask_extra',
    item_id: ITEM,
    variant_id: VARIANT,
    item_name: 'Pizza Extrawunsch',
    spoken_index: 0,
    choice_ids: [],
    option_ids: [],
    removed_ingredient_ids: [],
    candidates: [
      { ingredient_id: CHOICE, name: 'Paprika rot' },
      { ingredient_id: OTHER_VARIANT, name: 'Paprika gelb' },
    ],
  },
  part_not_offered: {
    outcome: 'part_not_offered',
    next_step: 'offer_alternative',
    part: 'extra',
    item_id: ITEM,
    item_name: 'Pizza Extrawunsch',
    spoken_index: 0,
    choice_ids: [],
    option_ids: [],
    removed_ingredient_ids: [],
  },
  combo_found: {
    outcome: 'combo_found',
    next_step: 'proceed',
    offer_id: ITEM,
    name: 'Duo-Angebot (erfunden)',
    parts: [
      { quantity: 2, included_topping_count: 0, choices: ['Pizza'], exceptions: [], more: false },
    ],
  },
  combo_ambiguous: {
    outcome: 'combo_ambiguous',
    next_step: 'ask_which_item',
    names: ['Duo-Angebot (erfunden)', 'Duo-Angebot groß (erfunden)'],
  },
  combo_unavailable: {
    outcome: 'combo_unavailable',
    next_step: 'offer_alternative',
    name: 'Duo-Angebot (erfunden)',
  },
  price_missing: { outcome: 'price_missing', next_step: 'hand_to_human' },
  part_indistinguishable: {
    outcome: 'part_indistinguishable',
    next_step: 'hand_to_human',
    part: 'extra',
    spoken_index: 0,
  },
} satisfies ByOutcome<MenuItemCheck>;

// Was der Aufruf von `check_menu_item` schon trug: eine Groesse oder die Kennung des Gerichts (dann ist es nicht mehr die
// erste Frage nach dem Gericht), eine Bestellart.
const FIRST_ASK_ORDER_TYPE_KNOWN = { sizeOrItemIdGiven: false, orderTypeKnown: true } as const;
const FOLLOW_UP_ORDER_TYPE_KNOWN = { sizeOrItemIdGiven: true, orderTypeKnown: true } as const;
const FOLLOW_UP_ORDER_TYPE_OPEN = { sizeOrItemIdGiven: true, orderTypeKnown: false } as const;

// Ein Betrag in jeder Form, in der ihn ein Satz nennen koennte.
const AMOUNT = /€|\bEUR\b|\bEuro\b|\bCent\b|\d+,\d{2}|kostet/i;

// Lange Namen der Karte, bis an die Grenzen der Schemas: Jeder Satz bleibt trotzdem kurz genug.
const LONG = 'Ü'.repeat(120);

const QUOTE = {
  ok: {
    outcome: 'ok',
    next_step: 'proceed',
    order_type: 'delivery',
    lines: [
      {
        item_index: 0,
        item_name: 'Pizza Margherita',
        variant_name: 'groß (32 cm)',
        quantity: 2,
        line_total_cents: 1900,
      },
    ],
    subtotal_cents: 1900,
    delivery_fee_cents: 250,
    // Bewusst nicht Warenwert plus Gebuehr: Der Satz uebernimmt die Summe, er rechnet sie nicht nach.
    total_cents: 2345,
  },
  closed: {
    outcome: 'closed',
    next_step: 'inform_closed',
    reopens_at: '2026-10-06T09:00:00.000Z',
    timezone: 'Europe/Berlin',
  },
  item_rejected: {
    outcome: 'item_rejected',
    next_step: 'offer_alternative',
    error: 'item_unavailable',
    item_index: 1,
  },
  outside_area: { outcome: 'outside_area', next_step: 'offer_alternative' },
  below_minimum_order: {
    outcome: 'below_minimum_order',
    next_step: 'offer_alternative',
    subtotal_cents: 795,
    min_order_cents: 1500,
    shortfall_cents: 705,
  },
  zone_unavailable: {
    outcome: 'zone_unavailable',
    next_step: 'hand_to_human',
    reason: 'zone_incomplete',
  },
  ambiguous: {
    outcome: 'ambiguous',
    next_step: 'ask_district',
    candidates: [
      { postal_code: '99902', city_district: 'Testviertel-Nord (erfunden)' },
      { postal_code: '99902', city_district: 'Testviertel-Süd (erfunden)' },
    ],
  },
  part_not_on_item: { outcome: 'part_not_on_item', next_step: 'hand_to_human', item_index: 1 },
  address_missing: { outcome: 'address_missing', next_step: 'ask_postal_code' },
  rejected: { outcome: 'rejected', next_step: 'hand_to_human', error: 'invalid_input' },
} satisfies ByOutcome<OrderQuoteCheck>;

const ADDRESS = {
  in_area: {
    outcome: 'in_area',
    next_step: 'proceed',
    zone_id: ZONE,
    zone_name: 'Testviertel-Mitte (erfunden)',
    delivery_fee_cents: 250,
    min_order_cents: 1500,
    delivery_time_minutes: 35,
    postal_code: '99901',
    city_district: 'Testviertel-Mitte (erfunden)',
  },
  outside_area: { outcome: 'outside_area', next_step: 'offer_alternative' },
  zone_unavailable: {
    outcome: 'zone_unavailable',
    next_step: 'hand_to_human',
    reason: 'zone_incomplete',
  },
  ambiguous: {
    outcome: 'ambiguous',
    next_step: 'ask_district',
    candidates: [
      { postal_code: '99902', city_district: 'Testviertel-Nord (erfunden)' },
      { postal_code: '99902', city_district: 'Testviertel-Süd (erfunden)' },
    ],
  },
  street_not_found: { outcome: 'street_not_found', next_step: 'ask_postal_code' },
  street_elsewhere: {
    outcome: 'street_elsewhere',
    next_step: 'ask_postal_code',
    postal_codes: ['99902'],
  },
} satisfies ByOutcome<AddressCheck>;

const OPENING = {
  open: { outcome: 'open', next_step: 'proceed', open_until: '22:00' },
  closed: {
    outcome: 'closed',
    next_step: 'inform_closed',
    reopens_at: '2026-10-06T09:00:00.000Z',
    timezone: 'Europe/Berlin',
  },
} satisfies ByOutcome<OpeningCheck>;

const CUSTOMERS = {
  no_number: { outcome: 'no_number', next_step: 'proceed' },
  not_found: { outcome: 'not_found', next_step: 'proceed' },
  found: { outcome: 'found', next_step: 'proceed', street: 'Teststraße (erfunden)' },
} satisfies ByOutcome<KnownCustomerCheck>;

describe('every outcome has a short sentence without IDs or numbers', () => {
  it.each(Object.values(MENU).filter((result) => result.outcome !== 'combo_found'))(
    'check_menu_item $outcome',
    (result) => {
      expectSpeakable(speakMenuItemCheck(result, FIRST_ASK_ORDER_TYPE_KNOWN), result.outcome);
    },
  );
  it.each(Object.values(MENU).filter((result) => result.outcome !== 'combo_found'))(
    'check_menu_item $outcome without an order type yet',
    (result) => {
      const text = speakMenuItemCheck(result, FOLLOW_UP_ORDER_TYPE_OPEN);
      expectSpeakable(text, result.outcome);
      expect(text, result.outcome).not.toMatch(AMOUNT);
    },
  );
  it('check_menu_item combo_found says nothing; the AI asks for the dishes itself', () => {
    expect(speakMenuItemCheck(MENU.combo_found, FIRST_ASK_ORDER_TYPE_KNOWN)).toBe('');
    expect(speakMenuItemCheck(MENU.combo_found, FOLLOW_UP_ORDER_TYPE_OPEN)).toBe('');
  });
  it.each(Object.values(QUOTE))('quote_order $outcome', (result) => {
    expectSpeakable(speakOrderQuoteCheck(result, NOW), result.outcome);
  });
  it.each(Object.values(ADDRESS))('validate_address $outcome', (result) => {
    expectSpeakable(speakAddressCheck(result), result.outcome);
  });
  it.each(Object.values(OPENING))('get_opening_state $outcome', (result) => {
    expectSpeakable(speakOpeningCheck(result, NOW), result.outcome);
  });
  it('get_customer_by_phone found', () => {
    expectSpeakable(speakCustomerCheck(CUSTOMERS.found), 'found');
  });

  // Im freien Feld „Strasse“ kann die Hausnummer stehen; sie darf niemand hoeren (E25).
  it.each([
    'Teststraße 7a',
    'Testgasse 12',
    'Testweg 3, Hinterhaus',
    'Testplatz 12.',
    'Teststr. 12. Hinterhaus',
    'Teststr. 12.a',
    'Teststr. 5./6. Hof',
    'Teststr. 12. 2. Etage',
    'Teststraße １２',
    'Straße des 17. Juni 5',
  ])('get_customer_by_phone does not say the street %j, it carries a house number', (street) => {
    const said = speakCustomerCheck({ ...CUSTOMERS.found, street });
    expect(said).toBe('Soll es an dieselbe Adresse gehen wie beim letzten Mal?');
  });

  it.each(['Straße des 17. Juni', 'Platz des 4. Juli', 'Str. des 1. Mai'])(
    'get_customer_by_phone says %j, whose name carries a date',
    (street) => {
      expect(speakCustomerCheck({ ...CUSTOMERS.found, street })).toContain(street);
    },
  );

  it.each([CUSTOMERS.no_number, CUSTOMERS.not_found])(
    'get_customer_by_phone $outcome says nothing; the AI asks on as usual',
    (result) => {
      expect(speakCustomerCheck(result)).toBe('');
    },
  );
});

describe('check_menu_item sentences', () => {
  it('names item, size and price in euro', () => {
    const text = speakMenuItemCheck(MENU.found, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(text).toContain('Pizza Margherita');
    expect(text).toContain('groß');
    expect(text).toMatch(/9,50\s?€/);
  });

  // Nur die Sorte, und davon mehr, als eine Rueckfrage vorlesen kann: eine offene Frage statt einer Auswahl.
  it('asks openly which one when the guest named only the kind', () => {
    for (const call of [FIRST_ASK_ORDER_TYPE_KNOWN, FOLLOW_UP_ORDER_TYPE_OPEN]) {
      expect(speakMenuItemCheck(MENU.kind_only, call)).toBe(
        'Davon gibt es mehrere. Sagen Sie mir bitte den genauen Namen.',
      );
    }
  });

  it('names the candidates and choices to ask for', () => {
    expect(speakMenuItemCheck(MENU.ambiguous, FIRST_ASK_ORDER_TYPE_KNOWN)).toContain(
      'Pizza Margherita Spezial',
    );
    const choices = speakMenuItemCheck(MENU.choice_needed, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(choices).toContain('Penne');
    expect(choices).toContain('Rigatoni');
  });

  // Erst kurz fragen; die Groessen hoert der Gast, sobald der Aufruf eine Groesse oder die Kennung des Gerichts traegt
  // (seine Antwort passte zu keiner, oder er fragte zurueck). Das Gericht steht dabei, weil der Gast mehrere in einem
  // Satz nennen kann und die Frage dann zweimal kommt.
  it('asks only for the size of the named dish on the first ask', () => {
    expect(speakMenuItemCheck(MENU.size_unknown, FIRST_ASK_ORDER_TYPE_KNOWN)).toBe(
      'Pizza Margherita, welche Größe?',
    );
  });

  it('stays short with the longest name of a dish, and asks only „Welche Größe?“ beyond it', () => {
    expectSpeakable(
      speakMenuItemCheck({ ...MENU.size_unknown, item_name: LONG }, FIRST_ASK_ORDER_TYPE_KNOWN),
      'size_unknown',
    );
    const beyond = 'Ü'.repeat(MAX_SPOKEN_LENGTH);
    expect(
      speakMenuItemCheck({ ...MENU.size_unknown, item_name: beyond }, FIRST_ASK_ORDER_TYPE_KNOWN),
    ).toBe('Welche Größe?');
  });

  // Ohne Bestellart rechnet der Kern mit Lieferung; der Preis kann je Bestellart verschieden sein. Den Betrag hoert der
  // Gast erst in der Zusammenfassung, sonst hoerte er womoeglich zwei verschiedene.
  it('confirms a found dish without a price while the order type is open', () => {
    expect(speakMenuItemCheck(MENU.found, FOLLOW_UP_ORDER_TYPE_OPEN)).toBe(
      'Pizza Margherita, groß (32 cm), notiert.',
    );
    expect(
      speakMenuItemCheck({ ...MENU.found, variant_name: null }, FOLLOW_UP_ORDER_TYPE_OPEN),
    ).toBe('Pizza Margherita, notiert.');
  });

  it('keeps naming the price once the order type is known', () => {
    for (const call of [FIRST_ASK_ORDER_TYPE_KNOWN, FOLLOW_UP_ORDER_TYPE_KNOWN]) {
      const text = speakMenuItemCheck(MENU.found, call);
      expect(text).toContain('kostet');
      expect(text).toMatch(/9,50\s?€/);
    }
  });

  it('stays short without a price with long names', () => {
    const text = speakMenuItemCheck(
      { ...MENU.found, item_name: LONG, variant_name: LONG },
      FOLLOW_UP_ORDER_TYPE_OPEN,
    );
    expectSpeakable(text, 'found');
    expect(text).not.toMatch(AMOUNT);
    expect(text).toMatch(/notiert/i);
  });

  it('names the sizes once the call carries a size or the ID of the dish', () => {
    const sizes = speakMenuItemCheck(MENU.size_unknown, FOLLOW_UP_ORDER_TYPE_KNOWN);
    expect(sizes).toContain('klein (26 cm)');
    expect(sizes).toContain('groß (32 cm)');
    expect(sizes).toContain('Welche Größe?');
  });

  // Der Gast nennt eine Größe, das Gericht hat nur eine: „Es gibt Standard. Welche Größe?“ wäre keine Wahl.
  it('says that there is only one size instead of offering a choice', () => {
    const only = (name: string) => ({
      ...MENU.size_unknown,
      sizes: [{ variant_id: VARIANT, name }],
    });
    for (const call of [FIRST_ASK_ORDER_TYPE_KNOWN, FOLLOW_UP_ORDER_TYPE_KNOWN]) {
      expect(speakMenuItemCheck(only('Standard'), call)).toBe(
        'Pizza Margherita gibt es nur in einer Größe. Passt das?',
      );
      expect(speakMenuItemCheck(only('0,33 l'), call)).toBe(
        'Pizza Margherita gibt es nur in 0,33 l. Passt das?',
      );
    }
    expectSpeakable(
      speakMenuItemCheck({ ...only(LONG), item_name: LONG }, FOLLOW_UP_ORDER_TYPE_KNOWN),
      'size_unknown',
    );
  });

  it('stays short with long size names when it names the sizes', () => {
    const result = {
      ...MENU.size_unknown,
      item_name: LONG,
      sizes: Array.from({ length: 5 }, () => ({ variant_id: VARIANT, name: LONG })),
    };
    expectSpeakable(speakMenuItemCheck(result, FOLLOW_UP_ORDER_TYPE_KNOWN), result.outcome);
  });
});

// Ein Getraenk, ueber seine Sorte gefunden: Der Gast hoert die Sorte mit, sonst wuesste er nicht, welche notiert ist.
describe('check_menu_item sentences for a drink with its flavour', () => {
  const drink = {
    ...MENU.found,
    item_name: 'Softdrink Dose',
    variant_name: null,
    price_cents: 270,
    choice_ids: [CHOICE],
    choice_names: ['Orange'],
  };

  it('names drink, flavour and price once the order type is known', () => {
    const text = speakMenuItemCheck(drink, FIRST_ASK_ORDER_TYPE_KNOWN);
    expectSpeakable(text, 'found');
    expect(text).toContain('Softdrink Dose');
    expect(text).toContain('Orange');
    expect(text).toMatch(/2,70\s?€/);
  });

  it('names drink and flavour without a price while the order type is open', () => {
    const text = speakMenuItemCheck(drink, FOLLOW_UP_ORDER_TYPE_OPEN);
    expectSpeakable(text, 'found');
    expect(text).toContain('Softdrink Dose');
    expect(text).toContain('Orange');
    expect(text).toMatch(/notiert/i);
    expect(text).not.toMatch(AMOUNT);
  });

  it('names the flavour together with size and extras, and stays short with long names', () => {
    const text = speakMenuItemCheck(
      {
        ...drink,
        item_name: LONG,
        variant_name: LONG,
        choice_names: [LONG],
        option_names: [LONG],
        option_ids: [GROUP],
      },
      FOLLOW_UP_ORDER_TYPE_OPEN,
    );
    expectSpeakable(text, 'found');
    const sized = speakMenuItemCheck(
      { ...drink, variant_name: '0,4 l', choice_names: ['Apfel'] },
      FIRST_ASK_ORDER_TYPE_KNOWN,
    );
    expect(sized).toContain('0,4 l');
    expect(sized).toContain('Apfel');
  });
});

describe('check_menu_item sentences for extras and removed ingredients', () => {
  const found = {
    ...MENU.found,
    option_ids: [CHOICE, GROUP],
    option_names: ['Käse', 'Schinken roh'],
    removed_ingredient_ids: [OTHER_VARIANT],
    removed_names: ['Zwiebeln'],
    price_cents: 1250,
  };

  it('names the extras and what is left out together with the price', () => {
    const text = speakMenuItemCheck(found, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(text).toContain('extra Käse');
    expect(text).toContain('Schinken roh');
    expect(text).toContain('ohne Zwiebeln');
    expect(text).toMatch(/12,50\s?€/);
  });

  it('names the extras and what is left out without a price while the order type is open', () => {
    const text = speakMenuItemCheck(found, FOLLOW_UP_ORDER_TYPE_OPEN);
    expect(text).toBe(
      'Pizza Margherita, groß (32 cm), mit extra Käse, extra Schinken roh und ohne Zwiebeln, notiert.',
    );
    expect(text).not.toMatch(AMOUNT);
  });

  it('keeps the extras and removals without a price in its shortest form', () => {
    const long = `Belag ${'lang'.repeat(15)}er`;
    const text = speakMenuItemCheck(
      {
        ...found,
        item_name: `Pizza ${'Lang'.repeat(20)}`,
        option_names: [`${long} eins`, `${long} zwei`],
        removed_names: ['Zwiebeln'],
      },
      FOLLOW_UP_ORDER_TYPE_OPEN,
    );
    expectSpeakable(text, 'found');
    expect(text).toContain(`${long} eins`);
    expect(text).toContain('ohne Zwiebeln');
    expect(text).toMatch(/notiert/i);
    expect(text).not.toMatch(AMOUNT);
  });

  it('asks yes or no when only one candidate is left', () => {
    expect(
      speakMenuItemCheck(
        {
          ...MENU.extra_unknown,
          candidates: [{ option_id: OTHER_VARIANT, name: 'Schinken gekocht' }],
        },
        FIRST_ASK_ORDER_TYPE_KNOWN,
      ),
    ).toBe('Meinen Sie Schinken gekocht?');
    expect(
      speakMenuItemCheck(
        {
          ...MENU.without_unknown,
          candidates: [{ ingredient_id: OTHER_VARIANT, name: 'Paprika rot' }],
        },
        FIRST_ASK_ORDER_TYPE_KNOWN,
      ),
    ).toBe('Meinen Sie Paprika rot?');
  });

  it('does not double the lead of a menu name that starts with „extra“', () => {
    const text = speakMenuItemCheck(
      { ...found, option_names: ['extra Käse doppelt'] },
      FIRST_ASK_ORDER_TYPE_KNOWN,
    );
    expect(text).toContain('extra Käse doppelt');
    expect(text).not.toMatch(/extra extra/i);
    const hyphen = speakMenuItemCheck(
      { ...found, option_names: ['Extra-Käse'] },
      FIRST_ASK_ORDER_TYPE_KNOWN,
    );
    expect(hyphen).toContain('Extra-Käse');
    expect(hyphen).not.toMatch(/extra Extra/i);
  });

  // Was der Gast selbst gewaehlt hat, bleibt hoerbar; eher faellt der Preis aus dem Satz.
  it('keeps the extras and removals in its shortest form rather than the price', () => {
    // So lang, dass der Satz mit Preis nicht mehr passt, der ohne Preis aber schon.
    const long = `Belag ${'lang'.repeat(15)}er`;
    const text = speakMenuItemCheck(
      {
        ...found,
        item_name: `Pizza ${'Lang'.repeat(20)}`,
        option_names: [`${long} eins`, `${long} zwei`],
        removed_names: ['Zwiebeln'],
      },
      FIRST_ASK_ORDER_TYPE_KNOWN,
    );
    expect(text.length).toBeLessThanOrEqual(MAX_SPOKEN_LENGTH);
    expect(text).toContain(`${long} eins`);
    expect(text).toContain('ohne Zwiebeln');
    expect(text).not.toContain('Ihren Wünschen');
  });

  it('says that an extra goes once and asks for it', () => {
    const once = (...names: readonly string[]) =>
      speakMenuItemCheck(
        {
          ...MENU.extra_unknown,
          once_only: true,
          candidates: names.map((name) => ({ option_id: OTHER_VARIANT, name })),
        },
        FIRST_ASK_ORDER_TYPE_KNOWN,
      );
    expect(once('Salami')).toBe('Ein Extra geht am Telefon nur einmal. Einmal extra Salami?');
    expect(once('extra Käse')).toBe('Ein Extra geht am Telefon nur einmal. Einmal extra Käse?');
    expect(once('Schinken roh', 'Schinken gekocht')).toBe(
      'Ein Extra geht am Telefon nur einmal. Einmal extra Schinken roh oder extra Schinken gekocht?',
    );
    expectSpeakable(once('Langname'.repeat(25)), 'long extra');
  });

  it('says that an extra the guest already has stays at one, with and without a price', () => {
    const dish = { ...found, once_only: true, option_names: ['Salami'] } as const;
    const once = 'Ein Extra geht am Telefon nur einmal. ';
    const priced = speakMenuItemCheck(dish, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(priced.startsWith(once), priced).toBe(true);
    expect(priced).toContain('extra Salami');
    const noted = speakMenuItemCheck(dish, {
      ...FIRST_ASK_ORDER_TYPE_KNOWN,
      orderTypeKnown: false,
    });
    expect(noted.startsWith(once), noted).toBe(true);
    expect(noted).toContain('notiert');
    for (const orderTypeKnown of [true, false]) {
      const long = speakMenuItemCheck(
        { ...dish, option_names: ['Langname'.repeat(12), 'Kurz'], option_ids: found.option_ids },
        { ...FIRST_ASK_ORDER_TYPE_KNOWN, orderTypeKnown },
      );
      expectSpeakable(long, 'long extra');
      expect(long.startsWith(once), long).toBe(true);
    }
  });

  it('names the candidates of an unclear extra or ingredient', () => {
    const extra = speakMenuItemCheck(MENU.extra_unknown, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(extra).toContain('Schinken roh');
    expect(extra).toContain('Schinken gekocht');
    const without = speakMenuItemCheck(MENU.without_unknown, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(without).toContain('Paprika rot');
    expect(without).toContain('Paprika gelb');
  });

  // Der Satz sagt nur, was flovu nicht findet, und behauptet nichts über die Karte: „ohne Nüsse“ darf nicht wie eine
  // Auskunft zu Allergenen klingen.
  it('says honestly that it does not find such an extra or ingredient', () => {
    expect(speakMenuItemCheck(MENU.part_not_offered, FIRST_ASK_ORDER_TYPE_KNOWN)).toBe(
      'Das finde ich bei Pizza Extrawunsch nicht als Extra.',
    );
    expect(
      speakMenuItemCheck({ ...MENU.part_not_offered, part: 'without' }, FIRST_ASK_ORDER_TYPE_KNOWN),
    ).toBe('Das finde ich bei Pizza Extrawunsch nicht unter den Zutaten, die ich weglassen kann.');
  });

  it('names extras or ingredients of the same name, not dishes', () => {
    const extra = speakMenuItemCheck(MENU.part_indistinguishable, FIRST_ASK_ORDER_TYPE_KNOWN);
    expect(extra).toContain('mehrere gleichnamige Extras');
    const without = speakMenuItemCheck(
      { ...MENU.part_indistinguishable, part: 'without' },
      FIRST_ASK_ORDER_TYPE_KNOWN,
    );
    expect(without).toContain('mehrere gleichnamige Zutaten');
    expect(`${extra} ${without}`).not.toContain('Gericht');
  });

  it('stays short with long names and many parts', () => {
    const many = Array.from({ length: 10 }, () => LONG);
    for (const result of [
      { ...found, item_name: LONG, variant_name: LONG, option_names: many, removed_names: many },
      {
        ...MENU.extra_unknown,
        item_name: LONG,
        candidates: Array.from({ length: 5 }, () => ({ option_id: CHOICE, name: LONG })),
      },
      {
        ...MENU.without_unknown,
        item_name: LONG,
        candidates: Array.from({ length: 5 }, () => ({ ingredient_id: CHOICE, name: LONG })),
      },
      { ...MENU.part_not_offered, item_name: LONG },
      { ...MENU.part_not_offered, part: 'without', item_name: LONG },
    ] as const) {
      expectSpeakable(speakMenuItemCheck(result, FIRST_ASK_ORDER_TYPE_KNOWN), result.outcome);
      expectSpeakable(speakMenuItemCheck(result, FOLLOW_UP_ORDER_TYPE_OPEN), result.outcome);
    }
  });
});

describe('quote_order sentences', () => {
  it('names the total from the result, never a sum of its own', () => {
    const text = speakOrderQuoteCheck(QUOTE.ok, NOW);
    expect(text).toMatch(/23,45\s?€/);
    expect(text).not.toMatch(/21,50\s?€/);
  });

  it('names the reopening in the time zone of the restaurant', () => {
    const berlin = speakOrderQuoteCheck(QUOTE.closed, NOW);
    expect(berlin).toContain('11:00');
    expect(berlin).not.toContain('09:00');
  });

  it('names the choices still open for a position', () => {
    const text = speakOrderQuoteCheck(
      {
        outcome: 'item_rejected',
        next_step: 'ask_choice',
        error: 'choice_missing',
        item_index: 0,
        groups: MENU.choice_needed.groups,
      },
      NOW,
    );
    expectSpeakable(text, 'ask_choice');
    expect(text).toContain('Penne');
    expect(text).toContain('Rigatoni');
  });

  it('names the shortfall to the minimum order in euro', () => {
    expect(speakOrderQuoteCheck(QUOTE.below_minimum_order, NOW)).toMatch(/7,05\s?€/);
  });

  // Nach dem Satz wartet die KI auf den Gast. Ohne Frage wüsste er nicht, dass er am Zug ist.
  it('ends with a question where the guest has to choose something else', () => {
    for (const result of [
      QUOTE.outside_area,
      QUOTE.below_minimum_order,
      ...(['not_found', 'item_unavailable'] as const).map(
        (error) =>
          ({
            outcome: 'item_rejected',
            next_step: 'offer_alternative',
            error,
            item_index: 0,
          }) as const,
      ),
    ]) {
      expect(speakOrderQuoteCheck(result, NOW), result.outcome).toMatch(/\?$/);
    }
  });

  it('still asks when the open choices are too long to name', () => {
    const text = speakOrderQuoteCheck(
      {
        outcome: 'item_rejected',
        next_step: 'ask_choice',
        error: 'choice_missing',
        item_index: 1,
        groups: MENU.choice_needed.groups.map((group) => ({
          ...group,
          name: 'Beilage nach Wahl '.repeat(12).trim(),
        })),
      },
      NOW,
    );
    expectSpeakable(text, 'ask_choice');
    expect(text).toMatch(/^Für die 2\. Position .*\?$/);
  });

  it('asks for the district when the postal code has several zones', () => {
    const text = speakOrderQuoteCheck(QUOTE.ambiguous, NOW);
    expect(text).toContain('Testviertel-Nord');
    expect(text).toContain('Testviertel-Süd');
  });
});

// Ein genannter Ortsteil passt zu keiner Zone der Postleitzahl (FA-01 7b): Die KI fragt einmal nach, sagt dabei, dass
// sie den Ortsteil so nicht kennt, und nennt die Orte zur Wahl.
describe('the question for a district that is not known', () => {
  const unknown = { reason: 'district_unknown' } as const;
  const sentences = (candidates: typeof ADDRESS.ambiguous.candidates) => [
    speakAddressCheck({ ...ADDRESS.ambiguous, candidates, ...unknown }),
    speakOrderQuoteCheck({ ...QUOTE.ambiguous, candidates, ...unknown }, NOW),
    speakSavedQuoteCheck({ ...QUOTE.ambiguous, candidates, ...unknown }, NOW),
  ];

  it('says that the named district is not known, names the places to choose from and asks', () => {
    const plain = speakAddressCheck(ADDRESS.ambiguous);
    expect(plain).not.toMatch(/nicht/);
    for (const text of sentences(ADDRESS.ambiguous.candidates)) {
      expectSpeakable(text, 'district unknown');
      expect(text).not.toBe(plain);
      expect(text).toMatch(/Ortsteil/);
      expect(text).toMatch(/nicht/);
      expect(text).toContain('Testviertel-Nord (erfunden)');
      expect(text).toContain('Testviertel-Süd (erfunden)');
      expect(text).toMatch(/\?$/);
    }
  });

  it('keeps to the length of a spoken sentence with five long places', () => {
    const long = Array.from({ length: 5 }, (_, i) => ({
      postal_code: '99902',
      city_district: `Langnamenviertel ${String(i)} ${'Langeck'.repeat(6)} (erfunden)`,
    }));
    for (const text of sentences(long)) {
      expectSpeakable(text, 'long places');
      expect(text).toMatch(/nicht/);
      expect(text).toMatch(/\?$/);
    }
  });
});

// `zone_unavailable` steht auch fuer einen Ort, der sich nicht sicher zuordnen laesst; der Satz darf dem Anrufer
// deshalb nicht sagen, dass dorthin nicht geliefert wird.
describe('sentences for a place that cannot be assigned', () => {
  it('never tells the caller that there is no delivery, only that a person takes over', () => {
    for (const text of [
      speakAddressCheck(ADDRESS.zone_unavailable),
      speakOrderQuoteCheck(QUOTE.zone_unavailable, NOW),
    ]) {
      expect(text).not.toMatch(/liefern wir .*nicht/);
      expect(text).toContain('verbinde');
    }
  });
});

describe('the sentence when the price changed after the yes', () => {
  // Danach kommt die ganze neue Zusammenfassung. Wer vorher auflegt, darf nicht glauben, es sei bestellt.
  it('says that nothing is ordered yet', () => {
    const text = speakCreateOrderCheck({
      outcome: 'total_changed',
      next_step: 'requote',
      quote_id: '0b0b0b0b-0b0b-4b0b-8b0b-0000000000f1',
      total_cents: 2180,
    });
    expect(text).toContain('Preis');
    expect(text).toContain('bestellt ist noch nichts');
  });
});

describe('validate_address sentences', () => {
  it('names fee, minimum order and delivery time as stored', () => {
    const text = speakAddressCheck(ADDRESS.in_area);
    expect(text).toMatch(/2,50\s?€/);
    expect(text).toMatch(/15,00\s?€/);
    expect(text).toContain('35');
  });

  // Nur so merkt der Gast, wenn die KI sie falsch verstanden hat.
  it('reads the postal code back digit by digit, also when the zone name is too long', () => {
    expect(speakAddressCheck(ADDRESS.in_area)).toContain('Postleitzahl 9 9 9 0 1');
    const long = speakAddressCheck({ ...ADDRESS.in_area, zone_name: 'Langeck'.repeat(25) });
    expectSpeakable(long, 'long zone name');
    expect(long).toContain('Postleitzahl 9 9 9 0 1');
  });

  it('leaves out a delivery time that is not maintained', () => {
    const text = speakAddressCheck({ ...ADDRESS.in_area, delivery_time_minutes: null });
    expectSpeakable(text, 'no delivery time');
    expect(text).not.toContain('Minuten');
  });

  it('names the districts to choose from', () => {
    const text = speakAddressCheck(ADDRESS.ambiguous);
    expect(text).toContain('Testviertel-Nord');
    expect(text).toContain('Testviertel-Süd');
  });
});

describe('get_opening_state sentences', () => {
  it('names the end of the window', () => {
    expect(speakOpeningCheck(OPENING.open, NOW)).toContain('22:00');
  });

  it('names the reopening in the time zone of the restaurant', () => {
    expect(speakOpeningCheck(OPENING.closed, NOW)).toContain('11:00');
    const tokyo = speakOpeningCheck({ ...OPENING.closed, timezone: 'Asia/Tokyo' }, NOW);
    expect(tokyo).toContain('18:00');
    expect(tokyo).not.toContain('11:00');
  });
});

describe('get_customer_by_phone sentences', () => {
  it('asks for the street of the remembered address', () => {
    expect(speakCustomerCheck(CUSTOMERS.found)).toBe(
      'Soll es wieder an die Adresse Teststraße (erfunden) gehen?',
    );
  });

  it('asks without the street when it is too long for one sentence', () => {
    const text = speakCustomerCheck({ ...CUSTOMERS.found, street: 'Langeweg'.repeat(25) });
    expect(text).not.toContain('Langeweg');
    expectSpeakable(text, 'found');
  });

  it('never names the customer, even if a name slips into the result', () => {
    const withName = { ...CUSTOMERS.found, name: 'Testkunde Geheim (erfunden)' };
    expect(speakCustomerCheck(withName)).not.toContain('Testkunde Geheim');
  });
});

describe('amounts of zero are said in words', () => {
  it('validate_address calls a delivery without a fee free of charge', () => {
    const text = speakAddressCheck({ ...ADDRESS.in_area, delivery_fee_cents: 0 });
    expect(text).toContain('Die Lieferung ist kostenlos.');
    expect(text).toMatch(/Mindestbestellwert 15,00\s?€/);
    expect(text).not.toMatch(/0,00|Liefergebühr/);
  });

  it('validate_address leaves out a minimum order of zero', () => {
    const paid = speakAddressCheck({ ...ADDRESS.in_area, min_order_cents: 0 });
    expect(paid).toMatch(/Liefergebühr 2,50\s?€\./);
    expect(paid).not.toMatch(/0,00|Mindestbestellwert/);
    const free = speakAddressCheck({
      ...ADDRESS.in_area,
      delivery_fee_cents: 0,
      min_order_cents: 0,
      delivery_time_minutes: null,
    });
    expect(free).toBe(
      'Wir liefern nach Testviertel-Mitte (erfunden), Postleitzahl 9 9 9 0 1. Die Lieferung ist kostenlos.',
    );
  });

  it('quote_order calls a delivery without a fee free of charge', () => {
    const text = speakOrderQuoteCheck({ ...QUOTE.ok, delivery_fee_cents: 0 }, NOW);
    expect(text).toContain('Die Lieferung ist kostenlos.');
    expect(text).not.toMatch(/0,00|Liefergebühr/);
  });
});

// Die Straße fehlt im Verzeichnis auch dann, wenn der Gast sie richtig nennt; mit der Postleitzahl geht es weiter.
it('validate_address asks for the postal code without blaming the street', () => {
  expect(speakAddressCheck(ADDRESS.street_not_found)).toBe('Wie ist die Postleitzahl?');
});

// Am Dienstag „öffnen wieder am Dienstag“ klingt falsch. Gezählt wird der Kalendertag des Restaurants, nicht 24 Stunden,
// nicht der Tag in UTC und nicht der Geschäftstag, der bis in die Nacht reicht.
describe('the next opening is said the way people say it', () => {
  // Dienstag, 6. Oktober 2026, 17:00 Uhr in Berlin.
  const TUESDAY_17 = '2026-10-06T15:00:00.000Z';

  const speakers = {
    get_opening_state: (reopens_at: string, timezone: string, now: Date) =>
      speakOpeningCheck({ ...OPENING.closed, reopens_at, timezone }, now),
    quote_order: (reopens_at: string, timezone: string, now: Date) =>
      speakOrderQuoteCheck({ ...QUOTE.closed, reopens_at, timezone }, now),
  };

  describe.each(Object.entries(speakers))('%s', (_function, speak) => {
    it.each([
      ['on the same day', '2026-10-06T12:30:00.000Z', 'heute um 17:00 Uhr'],
      [
        'just after midnight, still the day before in UTC',
        '2026-10-05T22:30:00.000Z',
        'heute um 17:00 Uhr',
      ],
      ['late the evening before', '2026-10-05T21:30:00.000Z', 'morgen um 17:00 Uhr'],
      [
        'early the day before, more than 24 hours ahead',
        '2026-10-04T22:05:00.000Z',
        'morgen um 17:00 Uhr',
      ],
      ['two days before', '2026-10-04T21:55:00.000Z', 'am Dienstag um 17:00 Uhr'],
      [
        'a week before, on the same weekday',
        '2026-09-29T12:30:00.000Z',
        'am Dienstag um 17:00 Uhr',
      ],
    ])('%s', (_when, now, expected) => {
      expect(speak(TUESDAY_17, 'Europe/Berlin', new Date(now))).toBe(
        `Wir haben gerade geschlossen und öffnen wieder ${expected}.`,
      );
    });

    it('counts the day in the time zone of the restaurant', () => {
      const now = new Date('2026-10-05T16:00:00.000Z');
      expect(speak('2026-10-06T09:00:00.000Z', 'Asia/Tokyo', now)).toContain('heute um 18:00 Uhr');
      expect(speak('2026-10-06T09:00:00.000Z', 'Europe/Berlin', now)).toContain(
        'morgen um 11:00 Uhr',
      );
    });

    // Der Sonntag der Zeitumstellung hat 25 Stunden: Von 00:30 Uhr bis Montag 23:30 Uhr sind es genau 48.
    it('counts the day of the clock change as one day', () => {
      const now = new Date('2026-10-24T22:30:00.000Z');
      expect(speak('2026-10-26T22:30:00.000Z', 'Europe/Berlin', now)).toContain(
        'morgen um 23:30 Uhr',
      );
    });
  });
});
