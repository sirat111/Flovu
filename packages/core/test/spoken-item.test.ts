import { describe, expect, it } from 'vitest';
import { findSpokenItems, type SpokenItems } from '../src/spoken-item.js';

// Ein Gericht so finden, wie der Gast es nennt: mit oder ohne Kategorie davor oder dahinter, per Nummer in Ziffern oder
// Worten, oder nur die Sorte. Eine erfundene Karte; die Namen sind Kartenbegriffe, keine Personendaten.

interface Item {
  readonly id: string;
  readonly name: string;
  readonly item_number: string | null;
}
const item = (id: string, name: string, item_number: string | null = null): Item => ({
  id,
  name,
  item_number,
});

const VESUVIO = item('vesuvio', 'Vesuvio', '29');
const RUSTICA = item('rustica', 'Rustica', '23a');
const RUSTICA_SPECIAL = item('rustica-special', 'Pizza Rustica Spezial', '23b');
const CAPRI = item('capri', 'Capri', '1');
const TONNARA = item('tonnara', 'Tonnara', '200');
const ORTOLANA = item('ortolana', 'Ortolana', 'P12');
const HOT = item('hot', 'Die Scharfe', '7');
const SALAMI = item('salami', 'Pizza Salami', '8');
const RUSTICA_PASTA = item('rustica-pasta', 'Rustica');
const CARBONARA = item('carbonara', 'Carbonara', '40');
const AGLIO = item('aglio', 'Aglio Olio', '41');
const ARRABBIATA = item('arrabbiata', 'Arrabbiata', '42');
const GARDEN = item('garden', 'Gartensalat', '50');
const TUNA = item('tuna', 'Thunfischsalat', '51');
const SALAD_PLATE = item('salad-plate', 'Salatteller', '52');
const TIRAMISU = item('tiramisu', 'Tiramisu', '60');
const PILS = item('pils', 'Pils Hell', '70');
const VEGGIE = item('veggie', 'Gemüsetraum', '30');
const MINI = item('mini', 'Mini Margherita', '31');

const MENU = [
  {
    name: 'Pizza',
    items: [VESUVIO, RUSTICA, RUSTICA_SPECIAL, CAPRI, TONNARA, ORTOLANA, HOT, SALAMI],
  },
  { name: 'Pasta', items: [RUSTICA_PASTA, CARBONARA] },
  { name: 'Nudelgerichte', items: [AGLIO, ARRABBIATA] },
  { name: 'Salate', items: [GARDEN, TUNA] },
  { name: 'Teller', items: [SALAD_PLATE] },
  { name: 'Desserts', items: [TIRAMISU] },
  { name: 'Getränke', items: [PILS] },
  { name: 'Vegetarische Pizza', items: [VEGGIE] },
  { name: 'Pizza 28 cm', items: [MINI] },
] as const;

const ALL_PIZZA = [
  VESUVIO,
  RUSTICA,
  RUSTICA_SPECIAL,
  CAPRI,
  TONNARA,
  ORTOLANA,
  HOT,
  SALAMI,
  VEGGIE,
  MINI,
];

// Kind, Genauigkeit und Treffer ohne feste Reihenfolge.
function summary(result: SpokenItems<Item>): {
  readonly kind: string;
  readonly exact?: boolean;
  readonly ids?: readonly string[];
} {
  switch (result.kind) {
    case 'none':
      return { kind: 'none' };
    case 'items':
      return { kind: 'items', exact: result.exact, ids: result.hits.map((h) => h.item.id).sort() };
    case 'kind_only':
      return { kind: 'kind_only', ids: result.hits.map((h) => h.item.id).sort() };
  }
}

const exactly = (...items: Item[]) => ({
  kind: 'items',
  exact: true,
  ids: items.map((i) => i.id).sort(),
});
const startingWith = (...items: Item[]) => ({
  kind: 'items',
  exact: false,
  ids: items.map((i) => i.id).sort(),
});
const kindOnly = (...items: Item[]) => ({ kind: 'kind_only', ids: items.map((i) => i.id).sort() });
const NONE = { kind: 'none' };

describe('findSpokenItems: categories whose names begin alike', () => {
  const HAM = item('ham', 'Schinken');
  const HAM_BREAD = item('ham-bread', 'Schinken');
  const SPINACH_BREAD = item('spinach-bread', 'Spinat');
  const SCAMPI = item('scampi', 'Scampi');
  const CURRY = item('curry', 'Curry');
  const breads = { name: 'Pizzabrötchen', items: [HAM_BREAD, SPINACH_BREAD] };
  const menu = [{ name: 'Pizza', items: [HAM] }, breads];

  it.each(['Pizza Spinat', 'eine Pizza Spinat', 'Spinatpizza', 'Spinat Pizza', 'Pizzen Spinat'])(
    '„%s“ never takes the bread roll for a pizza that does not exist',
    (query) => {
      expect(summary(findSpokenItems(menu, query))).toEqual(NONE);
    },
  );

  it('does not take it either when the menu has no pizza at all', () => {
    expect(summary(findSpokenItems([breads], 'Pizza Spinat'))).toEqual(NONE);
  });

  it('keeps the two kinds apart when both have the dish', () => {
    expect(summary(findSpokenItems(menu, 'Pizza Schinken'))).toEqual(exactly(HAM));
    expect(summary(findSpokenItems(menu, 'Pizzabrötchen Schinken'))).toEqual(exactly(HAM_BREAD));
    expect(summary(findSpokenItems(menu, 'Pizzabrötchen Spinat'))).toEqual(exactly(SPINACH_BREAD));
  });

  it.each([
    ['Pizza Scampi', 'Pizzaspezialitäten', SCAMPI],
    ['Pizza Scampi', 'Pizza-Spezialitäten', SCAMPI],
    ['Reis Curry', 'Reisgerichte', CURRY],
    ['Fisch Scampi', 'Fischgerichte', SCAMPI],
  ])('„%s“ hits the dish in „%s“', (query, category, expected) => {
    expect(
      summary(findSpokenItems([{ name: category, items: [expected] }, breads], query)),
    ).toEqual(exactly(expected));
  });
});

describe('findSpokenItems: a number word that also begins a name', () => {
  const FOURTH = item('fourth', 'Capri', '4');
  const SEASONS = item('seasons', 'Vier Jahreszeiten', '1');
  const menu = [{ name: 'Pizza', items: [FOURTH, SEASONS] }];

  it.each(['vier', 'die Vier', 'Pizza vier'])('„%s“ asks instead of guessing', (query) => {
    expect(summary(findSpokenItems(menu, query))).toEqual(startingWith(FOURTH, SEASONS));
  });

  it.each(['4', 'Nummer vier', 'Nummer 4', 'Pizza Nummer vier'])('„%s“ is the number', (query) => {
    expect(summary(findSpokenItems(menu, query))).toEqual(exactly(FOURTH));
  });

  it.each(['Vier Jahreszeiten', 'Pizza Vier Jahreszeiten', 'eins'])('„%s“ is the dish', (query) => {
    expect(summary(findSpokenItems(menu, query))).toEqual(exactly(SEASONS));
  });
});

describe('findSpokenItems: a category name with link words', () => {
  const SPIT = item('spit', 'Spieß Hausart');
  const KIDS = item('kids', 'Kleine Hexe');
  const PLAIN = item('plain', 'Salami');
  const WITH = item('with', 'Rucola mit Käse');
  const menu = [
    { name: 'Fleisch vom Grill', items: [SPIT] },
    { name: 'Für den kleinen Hunger', items: [KIDS] },
    { name: 'Pizza', items: [PLAIN, WITH] },
  ];

  it.each([
    ['Fleisch vom Grill Spieß Hausart', SPIT],
    ['Fleisch Spieß Hausart', SPIT],
    ['Grill Spieß Hausart', SPIT],
    ['Für den kleinen Hunger Kleine Hexe', KIDS],
  ])('„%s“ hits the dish of that category', (query, expected) => {
    expect(summary(findSpokenItems(menu, query))).toEqual(exactly(expected));
  });

  it.each(['Pizza mit', 'mit Pizza'])('„%s“ takes no link word for a dish', (query) => {
    expect(summary(findSpokenItems(menu, query))).toEqual(NONE);
  });

  it.each(['Pizza ohne Salami', 'Pizza ohne', 'vom Spieß Hausart', 'für den', 'Pizza und Salami'])(
    '„%s“ never takes a link word for the kind of a category without it',
    (query) => {
      expect(summary(findSpokenItems(menu, query))).toEqual(NONE);
    },
  );
});

describe('findSpokenItems: the whole name', () => {
  it.each([
    ['Vesuvio', VESUVIO],
    ['vesuvio', VESUVIO],
    ['  VESUVIO ', VESUVIO],
    ['die Vesuvio', VESUVIO],
    ['einmal die Vesuvio', VESUVIO],
    ['Pizza Salami', SALAMI],
    ['Tiramisu', TIRAMISU],
    ['Die Scharfe', HOT],
  ])('„%s“ hits exactly one dish', (query, expected) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(exactly(expected));
  });

  it('finds a dish whose own name starts with an article, also behind other words', () => {
    expect(summary(findSpokenItems(MENU, 'einmal die Scharfe'))).toMatchObject({
      kind: 'items',
      ids: [HOT.id],
    });
    expect(summary(findSpokenItems(MENU, 'Scharfe'))).toMatchObject({
      kind: 'items',
      ids: [HOT.id],
    });
  });

  it('gives both dishes of the same name in two categories, each with its category', () => {
    const result = findSpokenItems(MENU, 'Rustica');
    expect(summary(result)).toEqual(exactly(RUSTICA, RUSTICA_PASTA));
    if (result.kind !== 'items') return;
    expect(result.hits).toEqual(
      expect.arrayContaining([
        { item: RUSTICA, category: 'Pizza' },
        { item: RUSTICA_PASTA, category: 'Pasta' },
      ]),
    );
    expect(result.hits).toHaveLength(2);
  });
});

describe('findSpokenItems: the category and the whole name', () => {
  it.each([
    ['Pizza Vesuvio', VESUVIO],
    ['pizza vesuvio', VESUVIO],
    ['die Pizza Vesuvio', VESUVIO],
    ['einmal die Pizza Vesuvio', VESUVIO],
    ['eine Pizza Vesuvio', VESUVIO],
    ['Vesuvio Pizza', VESUVIO],
    ['die Vesuvio Pizza', VESUVIO],
    ['Vesuviopizza', VESUVIO],
    ['Pizzen Vesuvio', VESUVIO],
    ['Pizzas Vesuvio', VESUVIO],
    ['Pizza Rustica', RUSTICA],
    ['Rustica Pizza', RUSTICA],
    ['Rusticapizza', RUSTICA],
    ['Pasta Rustica', RUSTICA_PASTA],
    ['Pasta Carbonara', CARBONARA],
    ['Nudeln Aglio Olio', AGLIO],
    ['Salat Gartensalat', GARDEN],
    ['Dessert Tiramisu', TIRAMISU],
    ['Pizza Gemüsetraum', VEGGIE],
    ['vegetarische Pizza Gemüsetraum', VEGGIE],
    ['Pizza Mini Margherita', MINI],
  ])('„%s“ hits exactly one dish', (query, expected) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(exactly(expected));
  });

  it('prefers the whole name in the category over a longer name that carries the category', () => {
    expect(summary(findSpokenItems(MENU, 'Pizza Rustica'))).toEqual(exactly(RUSTICA));
  });

  it('names the category of the hit as it stands on the menu', () => {
    const result = findSpokenItems(MENU, 'Pizza Mini Margherita');
    if (result.kind !== 'items') throw new Error('expected a hit');
    expect(result.hits).toEqual([{ item: MINI, category: 'Pizza 28 cm' }]);
  });

  it.each([
    ['Pizza Gibtsnicht'],
    ['Pizza Tiramisu'],
    ['Pizza Carbonara'],
    ['Pasta Vesuvio'],
    ['Vesuvio Pasta'],
    ['Dessert Vesuvio'],
  ])('finds nothing for „%s“: the category fits, but no dish in it', (query) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(NONE);
  });
});

describe('findSpokenItems: a category named in the plural', () => {
  const plural = [
    { name: 'Pizzen', items: [VESUVIO, RUSTICA] },
    { name: 'Nudeln', items: [CARBONARA] },
    { name: 'Salat', items: [GARDEN] },
  ] as const;

  it.each([
    ['Pizza Vesuvio', VESUVIO],
    ['Vesuvio Pizza', VESUVIO],
    ['Vesuviopizza', VESUVIO],
    ['Pizzen Vesuvio', VESUVIO],
    ['die Pizza Rustica', RUSTICA],
    ['Nudel Carbonara', CARBONARA],
    ['Salate Gartensalat', GARDEN],
  ])('„%s“ hits exactly one dish', (query, expected) => {
    expect(summary(findSpokenItems(plural, query))).toEqual(exactly(expected));
  });

  it.each(['Pizza', 'Pizzen', 'Pizzas', 'die Pizza'])('„%s“ names only the kind', (query) => {
    expect(summary(findSpokenItems(plural, query))).toEqual(kindOnly(VESUVIO, RUSTICA));
  });
});

describe('findSpokenItems: the number', () => {
  it.each([
    ['29', VESUVIO],
    ['Nummer 29', VESUVIO],
    ['nummer 29', VESUVIO],
    ['Nr. 29', VESUVIO],
    ['die 29', VESUVIO],
    ['einmal die 29', VESUVIO],
    ['neunundzwanzig', VESUVIO],
    ['Neunundzwanzig', VESUVIO],
    ['die Neunundzwanzig', VESUVIO],
    ['Nummer neunundzwanzig', VESUVIO],
    ['Pizza Nummer 29', VESUVIO],
    ['Pizza Nummer neunundzwanzig', VESUVIO],
    ['Pizza 29', VESUVIO],
    ['23a', RUSTICA],
    ['23 a', RUSTICA],
    ['23A', RUSTICA],
    ['Nummer 23a', RUSTICA],
    ['dreiundzwanzig a', RUSTICA],
    ['Nummer dreiundzwanzig a', RUSTICA],
    ['23b', RUSTICA_SPECIAL],
    ['P12', ORTOLANA],
    ['p12', ORTOLANA],
    ['P 12', ORTOLANA],
    ['P zwölf', ORTOLANA],
    ['200', TONNARA],
    ['zweihundert', TONNARA],
    ['1', CAPRI],
    ['Nummer 1', CAPRI],
    ['Nummer eins', CAPRI],
    ['eins', CAPRI],
    ['Pasta Nummer 40', CARBONARA],
  ])('„%s“ hits exactly one dish', (query, expected) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(exactly(expected));
  });

  it.each(['23', 'Nummer 23', 'dreiundzwanzig', 'die Dreiundzwanzig'])(
    '„%s“ falls back to the numbers with a letter, not exactly',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(startingWith(RUSTICA, RUSTICA_SPECIAL));
    },
  );

  it.each(['2', 'zwei', 'Nummer 2', 'Nummer zwei', '20', 'zwanzig', '3', 'Nummer 9'])(
    'never takes „%s“ as the start of a longer number',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(NONE);
    },
  );

  it.each(['eine', 'ein', 'einen', 'einmal den', 'einmal', 'Nummer'])(
    'finds nothing for the article or word „%s“ alone',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(NONE);
    },
  );

  it.each(['Pasta Nummer 29', 'Pasta 29', 'Dessert Nummer 23a'])(
    'finds nothing for „%s“: the number is in another category',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(NONE);
    },
  );
});

describe('findSpokenItems: the start of a word in the name', () => {
  it.each([
    ['Vesu', [VESUVIO]],
    ['Rust', [RUSTICA, RUSTICA_PASTA, RUSTICA_SPECIAL]],
    ['Pizza Rust', [RUSTICA, RUSTICA_SPECIAL]],
    ['Pizza Sal', [SALAMI]],
    ['Carbo', [CARBONARA]],
    ['die Carbo', [CARBONARA]],
    ['Pils', [PILS]],
    ['Pi', [PILS, RUSTICA_SPECIAL, SALAMI]],
  ])('„%s“ starts the names, not exactly', (query, expected) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(startingWith(...expected));
  });

  it('never matches inside a word', () => {
    expect(summary(findSpokenItems(MENU, 'uvio'))).toEqual(NONE);
    expect(summary(findSpokenItems(MENU, 'alami'))).toEqual(NONE);
  });
});

describe('findSpokenItems: the category and the start of a word in the name', () => {
  it.each([
    ['Pizza Vesu', [VESUVIO]],
    ['Pizza Ton', [TONNARA]],
    ['Pasta Rust', [RUSTICA_PASTA]],
    ['Pasta Carb', [CARBONARA]],
  ])('„%s“ finds the dish only in that category', (query, expected) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(startingWith(...expected));
  });

  it.each(['Pasta Vesu', 'Pizza Carb', 'Pizza Tira', 'Pizza uvio'])(
    'finds nothing for „%s“',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(NONE);
    },
  );
});

describe('findSpokenItems: only the kind', () => {
  it.each(['Pizza', 'pizza', 'Pizzen', 'Pizzas', 'die Pizza', 'eine Pizza', 'einmal Pizza'])(
    '„%s“ gives every dish of every pizza category, not only those with „Pizza“ in the name',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(kindOnly(...ALL_PIZZA));
    },
  );

  it.each([
    ['Pasta', [RUSTICA_PASTA, CARBONARA]],
    ['Nudeln', [AGLIO, ARRABBIATA]],
    ['Nudelgericht', [AGLIO, ARRABBIATA]],
    ['Salat', [GARDEN, TUNA, SALAD_PLATE]],
    ['Dessert', [TIRAMISU]],
    ['Desserts', [TIRAMISU]],
    ['Getränke', [PILS]],
    ['Vegetarische', [VEGGIE]],
    ['vegetarische Pizza', [VEGGIE]],
  ])('„%s“ names only the kind', (query, expected) => {
    expect(summary(findSpokenItems(MENU, query))).toEqual(kindOnly(...expected));
  });

  it('names the category of each dish as it stands on the menu', () => {
    const result = findSpokenItems(MENU, 'Pizza');
    if (result.kind !== 'kind_only') throw new Error('expected only the kind');
    expect(result.hits).toEqual(
      expect.arrayContaining([
        { item: VESUVIO, category: 'Pizza' },
        { item: VEGGIE, category: 'Vegetarische Pizza' },
        { item: MINI, category: 'Pizza 28 cm' },
      ]),
    );
  });

  it.each(['Pi', 'Pils', 'Piz', 'Sal', 'Nu'])(
    'never takes a short part of a word, „%s“, as the category',
    (query) => {
      expect(findSpokenItems(MENU, query).kind).not.toBe('kind_only');
    },
  );

  it('never goes before a whole name or a category with a whole name', () => {
    const calzone = item('calzone', 'Calzone');
    const classic = item('calzone-classic', 'Calzone Classic');
    const spinach = item('calzone-spinach', 'Calzone Spinat');
    const menu = [
      { name: 'Pizza', items: [calzone, VESUVIO] },
      { name: 'Calzone', items: [classic, spinach] },
    ] as const;
    expect(summary(findSpokenItems(menu, 'Calzone'))).toEqual(exactly(calzone));
    expect(summary(findSpokenItems(menu, 'Pizza Calzone'))).toEqual(exactly(calzone));
    expect(summary(findSpokenItems(menu, 'Calzone Classic'))).toEqual(exactly(classic));
    expect(summary(findSpokenItems(menu, 'Calzone Spin'))).toEqual(startingWith(spinach));
  });
});

describe('findSpokenItems: nothing to find', () => {
  it.each(['', ' ', '   ', '.', '?!', ' , . ', 'Gibtsnicht', 'Döner Teller'])(
    'finds nothing for %j',
    (query) => {
      expect(summary(findSpokenItems(MENU, query))).toEqual(NONE);
    },
  );

  it('finds nothing on an empty menu', () => {
    expect(findSpokenItems([], 'Pizza Vesuvio')).toEqual({ kind: 'none' });
  });
});

describe('findSpokenItems: the same input gives the same answer', () => {
  it.each(['Pizza', 'Rustica', 'Rust', '23', 'Pizza Vesuvio'])('„%s“', (query) => {
    expect(findSpokenItems(MENU, query)).toEqual(findSpokenItems(MENU, query));
  });
});
