import { speakReadBack } from '@fluvo/module-voice';
import {
  MAX_CITY_DISTRICT_LENGTH,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_FLOOR_LENGTH,
  MAX_HOUSE_NUMBER_LENGTH,
  MAX_ORDER_POSITIONS,
  MAX_SPOKEN_NOTE_LENGTH,
  MAX_STREET_LENGTH,
  MAX_SUMMARY_LENGTH,
  MAX_SUMMARY_PART_LENGTH,
  SUMMARY_PART_NUMBERS,
  SavedQuoteDraftSchema,
  type SavedQuoteDraft,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Zusammenfassung eines abgelegten Angebots, die die KI vor dem Ja vorliest: erst die Posten mit Groesse und Wahl,
// dann „auf den Namen …“ und bei Lieferung „Lieferadresse <Strasse> <Nr.>, <Ort>“, dann die Summe, zuletzt „in etwa N
// Minuten“. Ohne gepflegte Zeit und ohne Wunschzeit „so schnell wie moeglich“. Die Summe ist genau `total_cents` des
// Servers; der Satz rechnet nichts nach. Erfundene Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';

const NAME = 'Testkund';
const STREET = 'Erfundene Gasse';
const HOUSE_NUMBER = '12';
const PLACE = 'Testviertel-Mitte (erfunden)';
const ADDRESS_WITH_PLACE = {
  street: STREET,
  house_number: HOUSE_NUMBER,
  postal_code: '99901',
  city_district: PLACE,
} as const;

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const euro = (cents: number): string => EURO.format(cents / 100);

type SavedQuote = Extract<SavedOrderQuoteCheck, { readonly quote_id: string }>;

const PIZZA = {
  item_index: 0,
  item_name: 'Pizza Testfall (erfunden)',
  variant_name: 'groß',
  quantity: 2,
  line_total_cents: 2400,
  choice_names: ['Salami (erfunden)'],
  option_names: [],
  removed_names: [],
} as const;
const LEMONADE = {
  item_index: 1,
  item_name: 'Limonade (erfunden)',
  variant_name: null,
  quantity: 1,
  line_total_cents: 250,
  choice_names: [],
  option_names: [],
  removed_names: [],
} as const;

const PICKUP_QUOTE: SavedQuote = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'pickup',
  quote_id: QUOTE_ID,
  lines: [PIZZA],
  subtotal_cents: 2400,
  delivery_fee_cents: null,
  total_cents: 2400,
  promised_minutes: 20,
};

// Zwei Positionen zu 1200, Gebuehr 250: Warenwert 2400, Summe 2650.
const DELIVERY_QUOTE: SavedQuote = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'delivery',
  quote_id: QUOTE_ID,
  lines: [
    { ...PIZZA, quantity: 1, line_total_cents: 1200, choice_names: [] },
    { ...PIZZA, item_index: 1, quantity: 1, line_total_cents: 1200, choice_names: [] },
  ],
  subtotal_cents: 2400,
  delivery_fee_cents: 250,
  total_cents: 2650,
  promised_minutes: 35,
};

const POSITION = { item_id: ITEM, variant_id: VARIANT, quantity: 2 } as const;

// Der Entwurf, wie er abgelegt ist.
function pickupArgs(): SavedQuoteDraft {
  return SavedQuoteDraftSchema.parse({
    order_type: 'pickup',
    items: [POSITION],
    contact_name: NAME,
  });
}

function deliveryArgs(overrides: Record<string, unknown> = {}): SavedQuoteDraft {
  return SavedQuoteDraftSchema.parse({
    order_type: 'delivery',
    items: [POSITION, POSITION],
    contact_name: NAME,
    delivery_address: { street: STREET, house_number: HOUSE_NUMBER, postal_code: '99901' },
    ...overrides,
  });
}

// Jede Angabe des Gastes so lang, wie das Schema sie erlaubt.
function longestDeliveryArgs(overrides: Record<string, unknown> = {}): SavedQuoteDraft {
  return deliveryArgs({
    contact_name: 'N'.repeat(MAX_CONTACT_NAME_LENGTH),
    contact_phone: `+${'1'.repeat(MAX_CONTACT_PHONE_LENGTH - 1)}`,
    note: 'H'.repeat(MAX_SPOKEN_NOTE_LENGTH),
    delivery_address: {
      street: 'S'.repeat(MAX_STREET_LENGTH),
      house_number: '1'.repeat(MAX_HOUSE_NUMBER_LENGTH),
      postal_code: '9'.repeat(20),
      city_district: 'O'.repeat(MAX_CITY_DISTRICT_LENGTH),
      floor: 'E'.repeat(MAX_FLOOR_LENGTH),
    },
    ...overrides,
  });
}

// Stellen der Teile im Satz; ein fehlender Teil steht als -1 da und faellt in der Reihenfolge auf.
function positionsOf(text: string, parts: readonly string[]): readonly number[] {
  return parts.map((part) => text.indexOf(part));
}

function expectInOrder(text: string, parts: readonly string[]): void {
  const positions = positionsOf(text, parts);
  for (const [index, position] of positions.entries()) {
    expect(position, `${parts[index] ?? ''} in: ${text}`).toBeGreaterThanOrEqual(0);
  }
  expect([...positions].sort((x, y) => x - y)).toEqual(positions);
}

// Eine Bestellung, die in einem Stueck vorgelesen wird.
function summaryOf(quote: SavedQuote, draft: SavedQuoteDraft): string {
  const { parts, summary } = speakReadBack(quote, draft);
  expect(parts).toEqual([]);
  return summary;
}

describe('the read-back with the remembered address', () => {
  it('leaves out the house number, which the caller has not named', () => {
    const summary = summaryOf(DELIVERY_QUOTE, deliveryArgs({ delivery_address_remembered: true }));
    expect(summary).toContain(`Lieferadresse ${STREET},`);
    expect(summary).not.toContain(`${STREET} ${HOUSE_NUMBER}`);
  });

  it('leaves out the place, which the caller has not named', () => {
    const summary = summaryOf(
      DELIVERY_QUOTE,
      deliveryArgs({ delivery_address: ADDRESS_WITH_PLACE, delivery_address_remembered: true }),
    );
    expect(summary).toContain(`, Lieferadresse ${STREET}, zusammen `);
    expect(summary).not.toContain(PLACE);
  });
});

describe('the read-back without empty phrases', () => {
  // Ein Gericht ohne Größen trägt seinen einen Preis unter „Standard“; das ist keine Größe.
  it('never says the name of a single price', () => {
    const quote: SavedQuote = {
      ...PICKUP_QUOTE,
      lines: [{ ...LEMONADE, item_index: 0, variant_name: 'Standard' }],
    };
    expect(summaryOf(quote, pickupArgs())).toContain('1 Limonade (erfunden),');
  });

  it('calls a delivery without a fee free of charge', () => {
    const summary = summaryOf(
      { ...DELIVERY_QUOTE, delivery_fee_cents: 0, total_cents: 2400 },
      deliveryArgs(),
    );
    expect(summary).toContain(`zusammen ${euro(2400)} bei kostenloser Lieferung`);
    expect(summary).not.toMatch(/0,00\s?€ Liefer|Liefergebühr/);
  });
});

describe('the read-back with extras and removed ingredients', () => {
  it('names the choice with „mit“, extras as „extra …“ and removed ingredients as „ohne …“', () => {
    const quote: SavedQuote = {
      ...PICKUP_QUOTE,
      lines: [
        {
          ...PIZZA,
          choice_names: ['Vollkornteig (erfunden)'],
          option_names: ['Käse (erfunden)', 'extra Oliven (erfunden)'],
          removed_names: ['Zwiebeln (erfunden)'],
        },
        { ...LEMONADE, removed_names: ['Eis (erfunden)'] },
      ],
    };
    const summary = summaryOf(quote, pickupArgs());
    expect(summary).toContain(
      '2 Pizza Testfall (erfunden) groß mit Vollkornteig (erfunden), extra Käse (erfunden), extra Oliven (erfunden) und ohne Zwiebeln (erfunden)',
    );
    expect(summary).toContain('1 Limonade (erfunden) ohne Eis (erfunden)');
    expect(summary).not.toContain('extra extra');
  });
});

// Eine Kombi hoert der Gast als „Angebot“ mit ihren Gerichten, alles andere dahinter mit „dazu“. Einzelne Preise nennt der
// Satz nicht; die Summe enthaelt den Preis der Kombi schon.
describe('the read-back with combos', () => {
  const DUO = 'Abendrunde (erfunden)';
  const ONE_PIZZA = { ...PIZZA, quantity: 1, line_total_cents: 900, choice_names: [] };
  const comboQuote = (
    lines: SavedQuote['lines'],
    combos: NonNullable<SavedQuote['combos']>,
  ): SavedQuote => ({
    ...PICKUP_QUOTE,
    lines: lines.map((line, index) => ({ ...line, item_index: index })),
    combos,
  });

  it('names the combo with its dishes', () => {
    const quote = comboQuote([ONE_PIZZA, LEMONADE], [{ name: DUO, item_indexes: [0, 1] }]);
    const summary = summaryOf(quote, pickupArgs());
    expect(summary).toContain(
      `Ich fasse zusammen: Angebot ${DUO} mit 1 Pizza Testfall (erfunden) groß und 1 Limonade (erfunden), auf den Namen`,
    );
    expect(summary).toContain(euro(PICKUP_QUOTE.total_cents));
  });

  it('separates what does not belong to the combo with „dazu“', () => {
    const quote = comboQuote(
      [LEMONADE, ONE_PIZZA, LEMONADE, LEMONADE],
      [{ name: DUO, item_indexes: [1, 2] }],
    );
    expect(summaryOf(quote, pickupArgs())).toContain(
      `Angebot ${DUO} mit 1 Pizza Testfall (erfunden) groß und 1 Limonade (erfunden), dazu 2 Limonade (erfunden), auf`,
    );
  });

  it('says the same dish of a combo as one and equal combos together', () => {
    const pair = comboQuote([ONE_PIZZA, ONE_PIZZA], [{ name: DUO, item_indexes: [0, 1] }]);
    expect(summaryOf(pair, pickupArgs())).toContain(
      `Angebot ${DUO} mit 2 Pizza Testfall (erfunden) groß, auf`,
    );
    const twice = comboQuote(
      [ONE_PIZZA, LEMONADE, ONE_PIZZA, LEMONADE],
      [
        { name: DUO, item_indexes: [0, 1] },
        { name: DUO, item_indexes: [2, 3] },
      ],
    );
    expect(summaryOf(twice, pickupArgs())).toContain(
      `2 mal Angebot ${DUO} mit 1 Pizza Testfall (erfunden) groß und 1 Limonade (erfunden), auf`,
    );
  });

  it('names the toppings included in the combo, so that two pizzas do not sound alike', () => {
    const quote = comboQuote(
      [
        { ...ONE_PIZZA, included_names: ['Salami', 'Pilze'], option_names: ['Käse'] },
        { ...ONE_PIZZA, included_names: ['Schinken'] },
      ],
      [{ name: DUO, item_indexes: [0, 1] }],
    );
    expect(summaryOf(quote, pickupArgs())).toContain(
      `Angebot ${DUO} mit 1 Pizza Testfall (erfunden) groß mit Salami, Pilze und extra Käse und 1 Pizza Testfall (erfunden) groß mit Schinken, auf`,
    );
  });

  it('does not say „Angebot“ twice', () => {
    const quote = comboQuote(
      [ONE_PIZZA, LEMONADE],
      [{ name: 'Angebot der Woche (erfunden)', item_indexes: [0, 1] }],
    );
    expect(summaryOf(quote, pickupArgs())).toContain(
      'Ich fasse zusammen: Angebot der Woche (erfunden) mit 1',
    );
  });
});

describe('the read-back', () => {
  it('a pickup: items, then the name, then the total, then the time', () => {
    const summary = summaryOf(PICKUP_QUOTE, pickupArgs());
    expectInOrder(summary, [
      'Pizza Testfall (erfunden)',
      `auf den Namen ${NAME}`,
      euro(2400),
      'in etwa 20 Minuten',
    ]);
  });

  it('a delivery: items, then street and house number, then the total, then the time', () => {
    const summary = summaryOf(DELIVERY_QUOTE, deliveryArgs());
    expectInOrder(summary, [
      'Pizza Testfall (erfunden)',
      `Lieferadresse ${STREET} ${HOUSE_NUMBER}`,
      euro(2650),
      'in etwa 35 Minuten',
    ]);
  });

  // Die Form traegt jeden Strassennamen, auch einen mit Praeposition und Artikel („Am Markt“, „Zum Anger“).
  it('names the address in a form that fits every street name', () => {
    for (const [street, houseNumber] of [
      ['Erfundene Gasse', '1'],
      ['Am Erfundenen Markt', '2'],
    ] as const) {
      const args = SavedQuoteDraftSchema.parse({
        order_type: 'delivery',
        items: [POSITION, POSITION],
        contact_name: NAME,
        delivery_address: { street, house_number: houseNumber, postal_code: '99901' },
      });
      const summary = summaryOf(DELIVERY_QUOTE, args);
      expect(summary).toContain(`, Lieferadresse ${street} ${houseNumber}, `);
      expect(summary).not.toContain(' in die ');
    }
  });

  // Ziffer fuer Ziffer, damit der Gast eine verhoerte Postleitzahl bemerkt, bevor er Ja sagt.
  it('says the postal code of a named address digit by digit', () => {
    expect(summaryOf(DELIVERY_QUOTE, deliveryArgs())).toContain(
      `Lieferadresse ${STREET} ${HOUSE_NUMBER}, Postleitzahl 9 9 9 0 1, `,
    );
  });

  // Den Ort traegt der Server ein, wenn der Gast ihn vorher bestaetigt hat; einen Irrtum hoert er so vor dem Ja.
  it('says the place between the house number and the postal code', () => {
    expect(
      summaryOf(DELIVERY_QUOTE, deliveryArgs({ delivery_address: ADDRESS_WITH_PLACE })),
    ).toContain(`, Lieferadresse ${STREET} ${HOUSE_NUMBER}, ${PLACE}, Postleitzahl 9 9 9 0 1, `);
  });

  it('says the place and „so schnell wie möglich“ in one sentence', () => {
    const quote = { ...DELIVERY_QUOTE, lines: [PIZZA], promised_minutes: null };
    expect(summaryOf(quote, deliveryArgs({ delivery_address: ADDRESS_WITH_PLACE }))).toBe(
      `Ich fasse zusammen: 2 Pizza Testfall (erfunden) groß mit Salami (erfunden), auf den Namen ${NAME}, ` +
        `Lieferadresse ${STREET} ${HOUSE_NUMBER}, ${PLACE}, Postleitzahl 9 9 9 0 1, ` +
        `zusammen ${euro(2650)} inklusive ${euro(250)} Liefergebühr, Lieferung so schnell wie möglich.`,
    );
  });

  it('adds nothing when the address has no place', () => {
    expect(summaryOf(DELIVERY_QUOTE, deliveryArgs())).toContain(
      `Lieferadresse ${STREET} ${HOUSE_NUMBER}, Postleitzahl 9 9 9 0 1, `,
    );
  });

  it('keeps the postal code of a remembered address to itself', () => {
    const summary = summaryOf(DELIVERY_QUOTE, deliveryArgs({ delivery_address_remembered: true }));
    expect(summary).not.toContain('Postleitzahl');
    expect(summary).not.toContain('9 9 9 0 1');
  });

  it('promises no minutes when none are kept', () => {
    for (const [quote, args] of [
      [{ ...PICKUP_QUOTE, promised_minutes: null }, pickupArgs()],
      [{ ...DELIVERY_QUOTE, promised_minutes: null }, deliveryArgs()],
    ] as const) {
      const summary = summaryOf(quote, args);
      expect(summary).not.toContain('Minuten');
      expect(summary).not.toContain('in etwa');
      expect(summary).toContain(euro(quote.total_cents));
    }
  });

  // Ohne gepflegte Abhol- oder Lieferzeit hoert der Gast trotzdem, wann es kommt: sofort, nicht zu einer Zeit, die
  // niemand zugesagt hat. Minuten und Wunschzeit klingen wie bisher.
  it('says as soon as possible only when neither minutes nor a requested time are kept', () => {
    const friday = { requested_time: { date: '2026-10-09', time: '19:00' } };
    const pickupAt = SavedQuoteDraftSchema.parse({ ...pickupArgs(), ...friday });
    const cases = [
      [
        { ...PICKUP_QUOTE, promised_minutes: null },
        pickupArgs(),
        /, Abholung so schnell wie möglich\.$/,
      ],
      [
        { ...DELIVERY_QUOTE, promised_minutes: null },
        deliveryArgs(),
        /, Lieferung so schnell wie möglich\.$/,
      ],
      [PICKUP_QUOTE, pickupArgs(), /, abholbereit in etwa 20 Minuten\.$/],
      [DELIVERY_QUOTE, deliveryArgs(), /, Lieferung in etwa 35 Minuten\.$/],
      [
        { ...PICKUP_QUOTE, promised_minutes: null },
        pickupAt,
        /, als Vorbestellung zur Abholung am Freitag, dem neunten Oktober, um 19:00 Uhr\.$/,
      ],
      [
        { ...DELIVERY_QUOTE, promised_minutes: null },
        deliveryArgs(friday),
        /, als Vorbestellung zur Lieferung am Freitag, dem neunten Oktober, um 19:00 Uhr\.$/,
      ],
    ] as const;
    for (const [quote, args, ending] of cases) {
      const summary = summaryOf(quote, args);
      expect(summary).toMatch(ending);
      expect(summary.match(/so schnell wie möglich/gu) ?? []).toHaveLength(
        quote.promised_minutes === null && args.requested_time === undefined ? 1 : 0,
      );
    }
  });

  it('names the total of the server, not the value of the goods', () => {
    const summary = summaryOf(DELIVERY_QUOTE, deliveryArgs());
    expect(summary).toContain(euro(2650));
    expect(summary).not.toContain(euro(2400));
  });

  it('names several items with their size and choice, in order', () => {
    const quote: SavedQuote = {
      ...PICKUP_QUOTE,
      lines: [PIZZA, LEMONADE],
      subtotal_cents: 2650,
      total_cents: 2650,
    };
    const args = SavedQuoteDraftSchema.parse({
      order_type: 'pickup',
      items: [POSITION, { item_id: ITEM, variant_id: VARIANT, quantity: 1 }],
      contact_name: NAME,
    });
    const summary = summaryOf(quote, args);
    expectInOrder(summary, [
      'Pizza Testfall (erfunden)',
      'groß',
      'Salami (erfunden)',
      'Limonade (erfunden)',
      `auf den Namen ${NAME}`,
      euro(2650),
    ]);
    expect(summary).toMatch(/\b2\b|zwei/i);
  });

  it('stays within the length of a summary and names no ID', () => {
    const summary = summaryOf(PICKUP_QUOTE, pickupArgs());
    expect(summary.length).toBeGreaterThan(0);
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    for (const id of [QUOTE_ID, ITEM, VARIANT]) expect(summary).not.toContain(id);
  });
});

// Was der Gast als Hinweis mitgibt, hoert er vor dem Ja und steht danach auf dem Bon.
describe('the read-back with a note', () => {
  it('reads the note between the address and the total', () => {
    const summary = summaryOf(
      DELIVERY_QUOTE,
      deliveryArgs({ note: 'bitte beim Nachbarn klingeln' }),
    );
    expectInOrder(summary, [
      `Lieferadresse ${STREET} ${HOUSE_NUMBER}`,
      ', Notiz: bitte beim Nachbarn klingeln, ',
      euro(2650),
    ]);
  });

  it.each([
    ['3', '3. Stock'],
    ['Hinterhaus, zweites OG', 'Hinterhaus, zweites OG'],
  ])('reads the floor the guest named (%s)', (floor, heard) => {
    const summary = summaryOf(
      DELIVERY_QUOTE,
      deliveryArgs({
        delivery_address: {
          street: STREET,
          house_number: HOUSE_NUMBER,
          postal_code: '99901',
          floor,
        },
      }),
    );
    expect(summary).toContain(`Postleitzahl 9 9 9 0 1, ${heard}, `);
  });

  it('says nothing about a note when there is none', () => {
    expect(summaryOf(PICKUP_QUOTE, pickupArgs())).not.toContain('Notiz');
  });

  it.each([
    ['minutes', {}],
    ['a requested time', { requested_time: { date: '2026-12-31', time: '19:00' } }],
  ])('fits with the longest name, number, address and note at once, with %s', (_when, time) => {
    const { parts, summary } = speakReadBack(DELIVERY_QUOTE, longestDeliveryArgs(time), 'named');
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect([...parts, summary].join(' ')).toContain('Pizza Testfall (erfunden)');
    expect(summary).toContain('H'.repeat(MAX_SPOKEN_NOTE_LENGTH));
    expect(summary).toContain('O'.repeat(MAX_CITY_DISTRICT_LENGTH));
  });

  it('fits with the longest name, number, address and note at once, as soon as possible', () => {
    const { summary } = speakReadBack(
      { ...DELIVERY_QUOTE, promised_minutes: null },
      longestDeliveryArgs(),
      'named',
    );
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(summary).toContain('O'.repeat(MAX_CITY_DISTRICT_LENGTH));
    expect(summary).toMatch(/, Lieferung so schnell wie möglich\.$/);
  });

  it('says a plus as a word and leaves out what only separates the digits', () => {
    const { summary } = speakReadBack(
      DELIVERY_QUOTE,
      deliveryArgs({ contact_phone: '+49 (30) 23125-443' }),
      'named',
    );
    expect(summary).toContain(', Rufnummer plus 4 9 3 0 2 3 1 2 5 4 4 3, ');
  });
});

// Eine grosse Bestellung hoert der Gast ganz, in Teilen vor der Zusammenfassung; nichts faellt weg, solange die Teile
// reichen. Die Zusammenfassung danach nennt die Zahl der Artikel, Name bzw. Adresse, Summe und Zeit.
describe('the read-back of a large order, in parts', () => {
  const lineOf = (index: number, overrides: Partial<SavedQuote['lines'][number]> = {}) => ({
    item_index: index,
    item_name: `Gericht ${String(index + 1).padStart(2, '0')} mit erfundenem Namen`,
    variant_name: 'groß',
    quantity: 1,
    line_total_cents: 1000,
    choice_names: [],
    option_names: [],
    removed_names: [],
    ...overrides,
  });
  const quoteOf = (base: SavedQuote, lines: SavedQuote['lines']): SavedQuote => {
    const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
    return {
      ...base,
      lines,
      subtotal_cents: subtotal,
      total_cents: subtotal + (base.delivery_fee_cents ?? 0),
    };
  };
  const many = (count: number, overrides: Partial<SavedQuote['lines'][number]> = {}) =>
    Array.from({ length: count }, (_line, index) => lineOf(index, overrides));

  it.each([12, 20, 30])('names each of %d dishes with everything the guest chose', (count) => {
    const lines = many(count, {
      choice_names: ['Vollkornteig'],
      option_names: ['Käse'],
      removed_names: ['Zwiebeln'],
    });
    const { parts, summary } = speakReadBack(quoteOf(PICKUP_QUOTE, lines), pickupArgs());
    const heard = parts.join(' ');
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.length).toBeLessThanOrEqual(SUMMARY_PART_NUMBERS.length);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(MAX_SUMMARY_PART_LENGTH);
    expectInOrder(
      heard,
      lines.map(
        (line) => `1 ${line.item_name} groß mit Vollkornteig, extra Käse und ohne Zwiebeln`,
      ),
    );
    expect(summary).not.toContain('Gericht');
  });

  it('starts the first part with what is coming and goes on in the next', () => {
    const { parts } = speakReadBack(quoteOf(PICKUP_QUOTE, many(30)), pickupArgs());
    expect(parts[0]).toMatch(/^Ich lese Ihnen die Bestellung in Teilen vor: 1 Gericht 01/);
    for (const part of parts.slice(1)) expect(part).toMatch(/^Weiter geht es mit 1 Gericht/);
    for (const part of parts) expect(part).toMatch(/\.$/);
  });

  it('keeps the parts short enough to listen to when there are enough of them', () => {
    const { parts } = speakReadBack(quoteOf(PICKUP_QUOTE, many(20)), pickupArgs());
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(300);
  });

  it('ends with the number of articles, the address, the total and the time', () => {
    const lines = [...many(19), lineOf(19, { quantity: 3 })];
    const quote = quoteOf(DELIVERY_QUOTE, lines);
    const { summary } = speakReadBack(quote, deliveryArgs({ note: 'bitte klingeln' }));
    expectInOrder(summary, [
      'Insgesamt 22 Artikel',
      `auf den Namen ${NAME}`,
      `Lieferadresse ${STREET} ${HOUSE_NUMBER}`,
      'Notiz: bitte klingeln',
      euro(quote.total_cents),
      'in etwa 35 Minuten',
    ]);
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
  });

  it('names every one of 30 dishes even with the longest names of the menu', () => {
    const lines = many(30).map((line, index) => ({
      ...line,
      item_name: `${String(index + 1).padStart(2, '0')} ${'Ü'.repeat(97)}`,
      choice_names: ['W'.repeat(100)],
    }));
    const { parts } = speakReadBack(quoteOf(PICKUP_QUOTE, lines), pickupArgs());
    for (const line of lines) expect(parts.join(' ')).toContain(line.item_name);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(MAX_SUMMARY_PART_LENGTH);
  });

  it('keeps a combo with its dishes and says where the rest begins', () => {
    const lines = many(14);
    const { parts } = speakReadBack(
      {
        ...quoteOf(PICKUP_QUOTE, lines),
        combos: [{ name: 'Abendrunde (erfunden)', item_indexes: [0, 1] }],
      },
      pickupArgs(),
    );
    const heard = parts.join(' ');
    expect(heard).toContain(
      'Angebot Abendrunde (erfunden) mit 1 Gericht 01 mit erfundenem Namen groß, 1 Gericht 02 mit erfundenem Namen groß',
    );
    expect(heard).toContain('dazu 1 Gericht 03');
    for (const line of lines) expect(heard).toContain(line.item_name);
  });

  it('reads every topping and every „ohne“ of a large combo and of the dish next to it', () => {
    const inside = Array.from({ length: 8 }, (_line, index) =>
      lineOf(index, {
        included_names: ['Champignons', 'Paprika', `Belag ${String(index)} (erfunden)`],
        option_names: ['Käse', 'Oliven'],
        removed_names: ['Zwiebeln'],
      }),
    );
    const salad = lineOf(8, { item_name: 'Salat Probe (erfunden)', removed_names: ['Nüsse'] });
    const { parts, summary } = speakReadBack(
      {
        ...quoteOf(PICKUP_QUOTE, [...inside, salad]),
        combos: [{ name: 'Partyrunde (erfunden)', item_indexes: inside.map((_l, index) => index) }],
      },
      pickupArgs(),
    );
    const heard = parts.join(' ');
    expect(heard).toContain('Angebot Partyrunde (erfunden) mit 1 Gericht 01');
    for (const line of inside) expect(heard).toContain(line.included_names?.at(-1));
    expect(heard.match(/ohne Zwiebeln/gu)).toHaveLength(inside.length);
    expect(heard).toMatch(/dazu 1 Salat Probe \(erfunden\) groß ohne Nüsse/u);
    expect(summary).not.toContain('vorgelesen');
  });

  it('says so when the extras no longer fit into the parts', () => {
    const lines = many(30, {
      item_name: 'Ü'.repeat(90),
      choice_names: ['W'.repeat(60)],
      option_names: ['X'.repeat(60)],
      removed_names: ['Zwiebeln'],
    });
    const { parts, summary } = speakReadBack(quoteOf(PICKUP_QUOTE, lines), pickupArgs());
    expect(parts.join(' ')).not.toContain('ohne Zwiebeln');
    expect(parts.join(' ').match(/Ü+ groß/gu)).toHaveLength(30);
    expect(summary).toContain(
      'Insgesamt 30 Artikel, Beilagen, Extras und Weggelassenes sind notiert, aber nicht einzeln vorgelesen, ',
    );
  });

  // Der laengste Satz: Reichen die Teile fuer die Extras oder fuer die Namen nicht, steht das dabei, und jede Angabe zur
  // Lieferung ist so lang wie erlaubt.
  it.each([
    ['the extras', 'Gericht', 'Insgesamt 4950 Artikel, '],
    ['the names', 'Ü'.repeat(147), '50 Positionen mit 5 Angeboten, '],
  ])('fits with the longest delivery details when %s are not read out', (_what, name, counted) => {
    const lines = many(MAX_ORDER_POSITIONS, { quantity: 99, choice_names: ['W'.repeat(100)] }).map(
      (line, index) => ({ ...line, item_name: `${String(index)} ${name}` }),
    );
    const { summary } = speakReadBack(
      {
        ...quoteOf({ ...DELIVERY_QUOTE, delivery_fee_cents: 99_999 }, lines),
        total_cents: 99_999_999,
        combos: Array.from({ length: 5 }, (_combo, index) => ({
          name: `${String(index)} ${'K'.repeat(195)}`,
          item_indexes: [2 * index, 2 * index + 1],
        })),
      },
      longestDeliveryArgs({ requested_time: { date: '2029-09-27', time: '19:30' } }),
      'named',
    );
    expect(summary).toContain(counted);
    expect(summary).toContain('nicht einzeln vorgelesen, ');
    expect(summary).toContain('O'.repeat(MAX_CITY_DISTRICT_LENGTH));
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
  });

  it('counts the combos when not even their names fit', () => {
    const lines = many(MAX_ORDER_POSITIONS).map((line, index) => ({
      ...line,
      item_name: `${String(index)} ${'Ü'.repeat(147)}`,
    }));
    const { parts, summary } = speakReadBack(
      {
        ...quoteOf(PICKUP_QUOTE, lines),
        combos: Array.from({ length: 5 }, (_combo, index) => ({
          name: `${String(index)} ${'K'.repeat(195)}`,
          item_indexes: [2 * index, 2 * index + 1],
        })),
      },
      pickupArgs(),
    );
    expect(parts).toEqual([]);
    expect(summary).toContain('mit 5 Angeboten, notiert, aber nicht einzeln vorgelesen, ');
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
  });

  it('never throws, however long the names are: at least the number of items and the combo stay', () => {
    const lines = many(MAX_ORDER_POSITIONS).map((line, index) => ({
      ...line,
      item_name: `${String(index)} ${'Ü'.repeat(147)}`,
    }));
    const { parts, summary } = speakReadBack(
      {
        ...quoteOf(PICKUP_QUOTE, lines),
        combos: [{ name: 'Abendrunde (erfunden)', item_indexes: [0, 1] }],
      },
      pickupArgs(),
    );
    expect(parts).toEqual([]);
    expect(summary).toContain(`${String(MAX_ORDER_POSITIONS)} Positionen mit Angebot Abendrunde`);
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
  });
});
