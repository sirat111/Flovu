import { speakQuoteSummary } from '@fluvo/module-voice';
import {
  MAX_SUMMARY_LENGTH,
  SavedQuoteDraftSchema,
  type SavedQuoteDraft,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Zusammenfassung eines abgelegten Angebots, die die KI vor dem Ja vorliest: erst die Posten mit Groesse und Wahl,
// dann „auf den Namen …“ und bei Lieferung „Lieferadresse <Strasse> <Nr.>“, dann die Summe, zuletzt „in etwa N
// Minuten“. Ohne zugesagte Zeit faellt der Zeitsatz weg. Die Summe ist genau `total_cents` des Servers; der Satz
// rechnet nichts nach. Erfundene Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';

const NAME = 'Testkund';
const STREET = 'Erfundene Gasse';
const HOUSE_NUMBER = '12';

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

describe('speakQuoteSummary with the remembered address', () => {
  it('leaves out the house number, which the caller has not named', () => {
    const summary = speakQuoteSummary(
      DELIVERY_QUOTE,
      deliveryArgs({ delivery_address_remembered: true }),
    );
    expect(summary).toContain(`Lieferadresse ${STREET},`);
    expect(summary).not.toContain(`${STREET} ${HOUSE_NUMBER}`);
  });
});

describe('speakQuoteSummary without empty phrases', () => {
  // Ein Gericht ohne Größen trägt seinen einen Preis unter „Standard“; das ist keine Größe.
  it('never says the name of a single price', () => {
    const quote: SavedQuote = {
      ...PICKUP_QUOTE,
      lines: [{ ...LEMONADE, item_index: 0, variant_name: 'Standard' }],
    };
    expect(speakQuoteSummary(quote, pickupArgs())).toContain('1 Limonade (erfunden),');
  });

  it('calls a delivery without a fee free of charge', () => {
    const summary = speakQuoteSummary(
      { ...DELIVERY_QUOTE, delivery_fee_cents: 0, total_cents: 2400 },
      deliveryArgs(),
    );
    expect(summary).toContain(`zusammen ${euro(2400)} bei kostenloser Lieferung`);
    expect(summary).not.toMatch(/0,00\s?€ Liefer|Liefergebühr/);
  });
});

describe('speakQuoteSummary with extras and removed ingredients', () => {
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
    const summary = speakQuoteSummary(quote, pickupArgs());
    expect(summary).toContain(
      '2 Pizza Testfall (erfunden) groß mit Vollkornteig (erfunden), extra Käse (erfunden), extra Oliven (erfunden) und ohne Zwiebeln (erfunden)',
    );
    expect(summary).toContain('1 Limonade (erfunden) ohne Eis (erfunden)');
    expect(summary).not.toContain('extra extra');
  });
});

// Eine Kombi hoert der Gast als „Angebot“ mit ihren Gerichten, alles andere dahinter mit „dazu“. Einzelne Preise nennt der
// Satz nicht; die Summe enthaelt den Preis der Kombi schon.
describe('speakQuoteSummary with combos', () => {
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
    const summary = speakQuoteSummary(quote, pickupArgs());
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
    expect(speakQuoteSummary(quote, pickupArgs())).toContain(
      `Angebot ${DUO} mit 1 Pizza Testfall (erfunden) groß und 1 Limonade (erfunden), dazu 2 Limonade (erfunden), auf`,
    );
  });

  it('says the same dish of a combo as one and equal combos together', () => {
    const pair = comboQuote([ONE_PIZZA, ONE_PIZZA], [{ name: DUO, item_indexes: [0, 1] }]);
    expect(speakQuoteSummary(pair, pickupArgs())).toContain(
      `Angebot ${DUO} mit 2 Pizza Testfall (erfunden) groß, auf`,
    );
    const twice = comboQuote(
      [ONE_PIZZA, LEMONADE, ONE_PIZZA, LEMONADE],
      [
        { name: DUO, item_indexes: [0, 1] },
        { name: DUO, item_indexes: [2, 3] },
      ],
    );
    expect(speakQuoteSummary(twice, pickupArgs())).toContain(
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
    expect(speakQuoteSummary(quote, pickupArgs())).toContain(
      `Angebot ${DUO} mit 1 Pizza Testfall (erfunden) groß mit Salami, Pilze und extra Käse und 1 Pizza Testfall (erfunden) groß mit Schinken, auf`,
    );
  });

  it('does not say „Angebot“ twice', () => {
    const quote = comboQuote(
      [ONE_PIZZA, LEMONADE],
      [{ name: 'Angebot der Woche (erfunden)', item_indexes: [0, 1] }],
    );
    expect(speakQuoteSummary(quote, pickupArgs())).toContain(
      'Ich fasse zusammen: Angebot der Woche (erfunden) mit 1',
    );
  });

  it('keeps the combo in the sentence, however long the names are', () => {
    const lines = Array.from({ length: 10 }, (_line, index) => ({
      ...ONE_PIZZA,
      item_name: `${String(index)} ${'Ü'.repeat(117)}`,
    }));
    const named = speakQuoteSummary(
      comboQuote(lines, [{ name: DUO, item_indexes: [0, 1] }]),
      pickupArgs(),
    );
    expect(named.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(named).toContain(`mit Angebot ${DUO}`);
    const unnamed = speakQuoteSummary(
      comboQuote(
        lines,
        [0, 2, 4, 6, 8].map((i) => ({
          name: `${String(i)} ${'Ö'.repeat(117)}`,
          item_indexes: [i, i + 1],
        })),
      ),
      pickupArgs(),
    );
    expect(unnamed.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(unnamed).toContain('mit 5 Angeboten');
  });
});

describe('speakQuoteSummary', () => {
  it('a pickup: items, then the name, then the total, then the time', () => {
    const summary = speakQuoteSummary(PICKUP_QUOTE, pickupArgs());
    expectInOrder(summary, [
      'Pizza Testfall (erfunden)',
      `auf den Namen ${NAME}`,
      euro(2400),
      'in etwa 20 Minuten',
    ]);
  });

  it('a delivery: items, then street and house number, then the total, then the time', () => {
    const summary = speakQuoteSummary(DELIVERY_QUOTE, deliveryArgs());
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
      const summary = speakQuoteSummary(DELIVERY_QUOTE, args);
      expect(summary).toContain(`, Lieferadresse ${street} ${houseNumber}, `);
      expect(summary).not.toContain(' in die ');
    }
  });

  it('leaves out the time when none is promised', () => {
    for (const [quote, args] of [
      [{ ...PICKUP_QUOTE, promised_minutes: null }, pickupArgs()],
      [{ ...DELIVERY_QUOTE, promised_minutes: null }, deliveryArgs()],
    ] as const) {
      const summary = speakQuoteSummary(quote, args);
      expect(summary).not.toContain('Minuten');
      expect(summary).not.toContain('in etwa');
      expect(summary).toContain(euro(quote.total_cents));
    }
  });

  it('names the total of the server, not the value of the goods', () => {
    const summary = speakQuoteSummary(DELIVERY_QUOTE, deliveryArgs());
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
    const summary = speakQuoteSummary(quote, args);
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
    const summary = speakQuoteSummary(PICKUP_QUOTE, pickupArgs());
    expect(summary.length).toBeGreaterThan(0);
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    for (const id of [QUOTE_ID, ITEM, VARIANT]) expect(summary).not.toContain(id);
  });
});

// Lange Namen der Karte: Passt der Satz nicht, faellt zuerst die Wahl weg, und alle Posten bleiben genannt. Reicht das
// nicht, nennt der Satz nur noch die Zahl der Positionen, aber weiter Name bzw. Adresse, Summe und Zeit.
describe('speakQuoteSummary — shortening for long menu names', () => {
  function longLine(
    index: number,
    nameLength: number,
    choices: readonly string[],
    extras: readonly string[] = [],
  ) {
    const label = `Pizza Langname ${String(index + 1).padStart(2, '0')} `;
    return {
      item_index: index,
      item_name: `${label}${'x'.repeat(Math.max(0, nameLength - label.length - 11))} (erfunden)`,
      variant_name: 'groß',
      quantity: 1,
      line_total_cents: 1000,
      choice_names: choices,
      option_names: extras,
      removed_names: extras.length > 0 ? ['Zwiebeln (erfunden)'] : [],
    };
  }

  function choicesOf(index: number): readonly string[] {
    return ['A', 'B', 'C'].map(
      (group) => `Wahl ${group}${index + 1} mit langem Beschreibungstext (erfunden)`,
    );
  }

  function quoteOf(
    base: SavedQuote,
    lines: ReadonlyArray<ReturnType<typeof longLine>>,
  ): SavedQuote {
    const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
    const fee = base.delivery_fee_cents ?? 0;
    return { ...base, lines, subtotal_cents: subtotal, total_cents: subtotal + fee };
  }

  function argsFor(base: SavedQuoteDraft, count: number): SavedQuoteDraft {
    return SavedQuoteDraftSchema.parse({
      ...base,
      items: Array.from({ length: count }, () => ({ ...POSITION, quantity: 1 })),
    });
  }

  it('first drops the choices, stays within the limit and still names every item', () => {
    const lines = Array.from({ length: 6 }, (_, index) => longLine(index, 40, choicesOf(index)));
    const choices = lines.flatMap((line) => line.choice_names);
    // Allein die Wahlen sind laenger als ein ganzer Satz: Mit ihnen passt er nicht.
    expect(choices.join('').length).toBeGreaterThan(MAX_SUMMARY_LENGTH);
    const quote = quoteOf(PICKUP_QUOTE, lines);

    const summary = speakQuoteSummary(quote, argsFor(pickupArgs(), lines.length));

    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    for (const line of lines) expect(summary).toContain(line.item_name);
    for (const choice of choices) expect(summary).not.toContain(choice);
    expect(summary).not.toMatch(/Positionen/);
    expectInOrder(summary, [
      lines[0]?.item_name ?? '',
      `auf den Namen ${NAME}`,
      euro(quote.total_cents),
      'in etwa 20 Minuten',
    ]);
  });

  it('drops the choices before the extras and what is left out', () => {
    const lines = Array.from({ length: 3 }, (_, index) =>
      longLine(index, 40, choicesOf(index), ['Käse (erfunden)']),
    );
    // Mit den Wahlen passt der Satz nicht, ohne sie schon.
    expect(lines.flatMap((line) => line.choice_names).join('').length).toBeGreaterThan(
      MAX_SUMMARY_LENGTH / 2,
    );
    const quote = quoteOf(PICKUP_QUOTE, lines);

    const summary = speakQuoteSummary(quote, argsFor(pickupArgs(), lines.length));

    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    for (const choice of lines.flatMap((line) => line.choice_names)) {
      expect(summary).not.toContain(choice);
    }
    expect(summary).toContain('mit extra Käse (erfunden) und ohne Zwiebeln (erfunden)');
    for (const line of lines) expect(summary).toContain(line.item_name);
  });

  // Aufpreise, die der Gast selbst gewaehlt hat, bleiben hoerbar: Extras und „ohne“ fallen nur zusammen mit der
  // Aufzaehlung der Posten weg, nie allein.
  it('drops the extras and what is left out only together with the list of items', () => {
    const extras = ['A', 'B', 'C'].map((x) => `Extra ${x} mit langem Beschreibungstext (erfunden)`);
    const lines = Array.from({ length: 5 }, (_, index) => longLine(index, 40, [], extras));
    // Ohne Extras passten alle Posten; mit ihnen nicht.
    expect(lines.map((line) => line.item_name).join(', ').length).toBeLessThan(
      MAX_SUMMARY_LENGTH / 2,
    );
    const quote = quoteOf(PICKUP_QUOTE, lines);

    const summary = speakQuoteSummary(quote, argsFor(pickupArgs(), lines.length));

    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(summary).toContain(`${lines.length} Positionen`);
    for (const line of lines) expect(summary).not.toContain(line.item_name);
  });

  it('then names only the number of items, but still the address, the total and the time', () => {
    const lines = Array.from({ length: 12 }, (_, index) => longLine(index, 60, choicesOf(index)));
    // Allein die Namen der Posten sind laenger als ein ganzer Satz.
    expect(lines.map((line) => line.item_name).join('').length).toBeGreaterThan(MAX_SUMMARY_LENGTH);
    const quote = quoteOf(DELIVERY_QUOTE, lines);

    const summary = speakQuoteSummary(quote, argsFor(deliveryArgs(), lines.length));

    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    for (const line of lines) expect(summary).not.toContain(line.item_name);
    expectInOrder(summary, [
      `${lines.length} Positionen`,
      `auf den Namen ${NAME}`,
      `Lieferadresse ${STREET} ${HOUSE_NUMBER}`,
      euro(quote.total_cents),
      'in etwa 35 Minuten',
    ]);
  });
});
