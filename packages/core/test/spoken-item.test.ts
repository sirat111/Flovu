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
    // Hier zaehlt die Reihenfolge: das Aehnlichste zuerst.
    case 'similar':
      return { kind: 'similar', ids: result.hits.map((h) => h.item.id) };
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
const similarTo = (...items: Item[]) => ({ kind: 'similar', ids: items.map((i) => i.id) });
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

  it.each(['Pizza ohne Salami', 'Pizza ohne', 'für den', 'Pizza und Salami'])(
    '„%s“ never takes a link word for the kind of a category without it',
    (query) => {
      expect(summary(findSpokenItems(menu, query))).toEqual(NONE);
    },
  );

  it('only asks about the dish when a link word is left over', () => {
    expect(summary(findSpokenItems(menu, 'vom Spieß Hausart'))).toEqual(similarTo(SPIT));
  });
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

  it('never takes a match inside a word', () => {
    expect(summary(findSpokenItems(MENU, 'uvio'))).toEqual(NONE);
    // Ein verschluckter Anfang ist hoechstens eine Rueckfrage wert.
    expect(summary(findSpokenItems(MENU, 'alami'))).toEqual(similarTo(SALAMI));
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

// Eine Karte, wie Gaeste sie im Gespraech beugen, verkuerzen und mit der Nummer nennen.
const GREEN = item('green', 'Grüner Salat', '54');
const MIXED = item('mixed', 'Gemischter Salat', '51');
const TUNA_SALAD = item('tuna-salad', 'Thunfischsalat', '67');
const MARE = item('mare', 'Frutti di Mare', '27');
const CAPRICCIOSA = item('capricciosa', 'Capricciosa', '28');
const FUNGHI = item('funghi', 'Funghi', '26');
const FARM = item('farm', 'Bäuerliche', '24');
const SEASONS_DIGIT = item('seasons-digit', '4 Jahreszeiten', '33');
const RED_WINE = item('red-wine', 'Roter Hauswein', '90');
const COLA = item('cola', 'Cola', '2');
const TALK = [
  { name: 'Salate', items: [GREEN, MIXED, TUNA_SALAD] },
  { name: 'Pizza', items: [MARE, CAPRICCIOSA, FUNGHI, FARM, SEASONS_DIGIT] },
  { name: 'Getränke', items: [RED_WINE, COLA] },
] as const;
const heard = (query: string) => summary(findSpokenItems(TALK, query));

describe('findSpokenItems: another ending than on the menu', () => {
  it.each([
    ['grünen Salat', GREEN],
    ['einen grünen Salat', GREEN],
    ['einen Grünen Salat bitte', GREEN],
    ['dem gemischten Salat', MIXED],
    ['die bäuerliche Pizza', FARM],
    ['Pizza Bäuerlich', FARM],
    ['einen roten Hauswein', RED_WINE],
    ['vier Jahreszeiten', SEASONS_DIGIT],
    ['Pizza vier Jahreszeiten', SEASONS_DIGIT],
  ])('„%s“ hits exactly one dish', (query, expected) => {
    expect(heard(query)).toMatchObject({ kind: 'items', ids: [expected.id] });
  });

  it('keeps a kind in the plural a kind, also when a dish is called like it', () => {
    const salad = item('salad', 'Salat');
    const menu = [{ name: 'Salate', items: [salad, GREEN] }];
    expect(summary(findSpokenItems(menu, 'Salate'))).toEqual(kindOnly(salad, GREEN));
    expect(summary(findSpokenItems(menu, 'Salat'))).toEqual(exactly(salad));
  });

  it('gives both when two dishes differ only in the ending', () => {
    const red = item('red', 'Rote Soße');
    const redToo = item('red-too', 'Roter Soße');
    const menu = [{ name: 'Beilagen', items: [red, redToo] }];
    expect(summary(findSpokenItems(menu, 'roten Soße'))).toEqual(startingWith(red, redToo));
    expect(summary(findSpokenItems(menu, 'Rote Soße'))).toEqual(exactly(red));
  });
});

describe('findSpokenItems: filler words around the name', () => {
  it.each([
    ['Funghi bitte', FUNGHI],
    ['ja dann die Funghi', FUNGHI],
    ['ähm, die Pizza Funghi bitte', FUNGHI],
    ['ich hätte gern einmal die Funghi', FUNGHI],
    ['noch eine Cola', COLA],
  ])('„%s“', (query, expected) => {
    expect(heard(query)).toMatchObject({ kind: 'items', ids: [expected.id] });
  });

  it.each(['bitte', 'ja', 'ähm', 'ja bitte', 'ich hätte gern'])('„%s“ names no dish', (query) => {
    expect(heard(query)).toEqual(NONE);
  });
});

describe('findSpokenItems: number and name together', () => {
  it.each([
    ['Nummer 54 grüner Salat', GREEN],
    ['Nummer vierundfünfzig, grüner Salat', GREEN],
    ['grüner Salat Nummer 54', GREEN],
    ['einen grünen Salat, die Nummer vierundfünfzig', GREEN],
    ['die Nummer vierundfünfzig also der grüne Salat', GREEN],
    ['54 grüner Salat', GREEN],
    ['grüner Salat 54', GREEN],
    ['vierundfünfzig grüner Salat', GREEN],
    ['Pizza Nummer 27 Frutti di Mare', MARE],
    ['Pizza Frutti di Mare Nummer siebenundzwanzig', MARE],
    ['Salat Nummer siebenundsechzig', TUNA_SALAD],
    ['Salat siebenundsechzig', TUNA_SALAD],
  ])('„%s“ hits exactly one dish', (query, expected) => {
    expect(heard(query)).toMatchObject({ kind: 'items', ids: [expected.id] });
  });

  it.each([
    ['Nummer 27 grüner Salat', [MARE, GREEN]],
    ['grüner Salat Nummer 27', [MARE, GREEN]],
    ['grüner Salat 27', [MARE, GREEN]],
  ])('„%s“ keeps both when they do not belong together', (query, expected) => {
    expect(heard(query)).toEqual(startingWith(...expected));
  });

  it.each([
    ['Nummer 99 grüner Salat', GREEN],
    // Eine unverständliche Nummer stört den Namen nicht.
    ['Nummer fruchtig grüner Salat', GREEN],
    ['grüner Salat Nummer fruchtig', GREEN],
    ['Nummer grüner Salat', GREEN],
  ])('„%s“ goes by the name when no dish has the number', (query, expected) => {
    expect(heard(query)).toMatchObject({ kind: 'items', ids: [expected.id] });
  });

  it.each([
    ['zwei Funghi', FUNGHI],
    ['2 Funghi', FUNGHI],
    ['zwei Pizza Funghi', FUNGHI],
    ['zwei grüne Salate', GREEN],
  ])('„%s“: a number in front is how many, not another dish', (query, expected) => {
    expect(heard(query)).toMatchObject({ kind: 'items', ids: [expected.id] });
  });

  // „mit“, „ohne“ und „und“ gehören zu dem, was folgt: ein Extra, eine Zutat, ein zweites Gericht.
  it.each([
    'die 27 mit Funghi',
    '27 ohne Funghi',
    '27 und Funghi',
    'zwei mit Funghi',
    'Nummer 27 mit Funghi',
    'Nummer 27 ohne Funghi',
    'Nummer 27 und Funghi',
  ])('„%s“ is never taken for the dish behind the link word', (query) => {
    expect(heard(query).ids ?? []).not.toEqual([FUNGHI.id]);
  });

  it('takes a high number in front for a dish number, not for how many', () => {
    expect(heard('27 Funghi')).toEqual(startingWith(MARE, FUNGHI));
    expect(heard('die 27 Funghi')).toEqual(startingWith(MARE, FUNGHI));
    // Die Zahl führt kein Gericht: Dann ist es doch die Menge.
    expect(heard('30 Funghi')).toMatchObject({ kind: 'items', ids: [FUNGHI.id] });
  });

  it('finds the name before „mit der Nummer“', () => {
    expect(heard('den grünen Salat mit der Nummer 54')).toEqual(exactly(GREEN));
  });

  it('never takes „zwei Pizza“ for the pizza with the number two', () => {
    const two = item('two', 'Margherita', '2');
    const menu = [{ name: 'Pizza', items: [two, FUNGHI] }];
    expect(summary(findSpokenItems(menu, 'zwei Pizza'))).toEqual(kindOnly(two, FUNGHI));
    expect(summary(findSpokenItems(menu, 'Pizza zwei'))).toEqual(exactly(two));
    expect(summary(findSpokenItems(menu, 'Nummer zwei Pizza'))).toEqual(exactly(two));
  });

  it('asks about the dish with the number when the name is not on the menu', () => {
    expect(heard('Nummer 27 Gibtsnicht')).toEqual(similarTo(MARE));
    expect(heard('Gibtsnicht Nummer 27')).toEqual(similarTo(MARE));
    // Klingt der Name nach einem anderen Gericht, stehen beide zur Wahl.
    expect(heard('Nummer 27 Fungi')).toEqual(similarTo(MARE, FUNGHI));
    expect(heard('zwei Fungi')).toEqual(similarTo(FUNGHI));
    expect(heard('Nummer fruchtig Fungi')).toEqual(similarTo(FUNGHI));
    // Eine Nummer einer anderen Sorte ist keine Rueckfrage wert.
    expect(heard('Salat Nummer 27')).toEqual(NONE);
  });
});

describe('findSpokenItems: misheard names', () => {
  it.each([
    ['Frutti di Maro', MARE],
    ['Pizza Frutti di Maro', MARE],
    ['Fruti di Mare', MARE],
    ['Fruttidimare', MARE],
    ['Kaprizosa', CAPRICCIOSA],
    ['die Capritschosa', CAPRICCIOSA],
    ['Fungi', FUNGHI],
    ['Pizza Funki', FUNGHI],
    ['Tunfischsalat', TUNA_SALAD],
    ['Kola', COLA],
  ])('„%s“ is only similar, never taken', (query, expected) => {
    const result = heard(query);
    expect(result.kind).toBe('similar');
    expect(result.ids?.[0]).toBe(expected.id);
  });

  it('names at most three, the most similar first', () => {
    const names = ['Marina', 'Marino', 'Marine', 'Martina', 'Marsala'];
    const menu = [{ name: 'Pizza', items: names.map((name) => item(name, name)) }];
    const result = findSpokenItems(menu, 'Marinu');
    if (result.kind !== 'similar') throw new Error('expected only similar dishes');
    expect(result.hits).toHaveLength(3);
    expect(result.hits.map((h) => h.item.name)).not.toContain('Marsala');
  });

  it('does not offer a similar dish of another kind than the one named', () => {
    const bread = item('bread', 'Spinat');
    const menu = [
      { name: 'Pizzabrötchen', items: [bread] },
      { name: 'Pizza', items: [FUNGHI] },
    ];
    expect(summary(findSpokenItems(menu, 'Pizza Spinad'))).toEqual(NONE);
    expect(summary(findSpokenItems(menu, 'Spinad'))).toEqual(similarTo(bread));
  });

  it.each([
    'Döner Teller',
    'Burger',
    'Sushi',
    'Lasagne',
    'Eis',
    'Nummer 99',
    '99',
    'die',
    'Mare Mare Mare',
  ])('„%s“ is similar to nothing', (query) => {
    expect(heard(query)).toEqual(NONE);
  });
});

// Die Spracherkennung verhört auch das Wort davor („Pisek Tuno“ für „Pizza Tonno“). Klingt es wie eine Sorte der Karte,
// zählt der Name dahinter, aber nur als Rückfrage.
describe('findSpokenItems: a misheard kind', () => {
  const tuna = item('tuna-pizza', 'Tonno', '27');
  const tunaOnion = item('tuna-onion', 'Speciale Tonno', '28');
  const mushrooms = item('mushrooms', 'Funghi', '29');
  const tunaSalad = item('tuna-salad', 'Tonno');
  const mixed = item('mixed', 'Gemischt');
  const menu = [
    { name: 'Pizza', items: [tunaOnion, tuna, mushrooms] },
    { name: 'Salate', items: [mixed] },
  ];
  const ask = (query: string) => summary(findSpokenItems(menu, query));

  it.each([
    ['Pisek Tuno', tuna],
    ['die Pisek Tuno', tuna],
    ['Pisek Tonno', tuna],
    ['Tonno Pisek', tuna],
    ['Bizza Funghi', mushrooms],
    ['Piz za Funghi', mushrooms],
    ['Pisek Fungi', mushrooms],
    ['Zalat gemischt', mixed],
  ])('„%s“ is asked about, never taken', (query, expected) => {
    const result = ask(query);
    expect(result.kind).toBe('similar');
    expect(result.ids?.[0]).toBe(expected.id);
  });

  it('names the dish itself before one that only contains the word', () => {
    expect(ask('Pisek Tuno')).toEqual(similarTo(tuna, tunaOnion));
  });

  it('offers only dishes of the kind that sounds alike', () => {
    const both = [...menu, { name: 'Antipasti', items: [tunaSalad] }];
    expect(summary(findSpokenItems(both, 'Pisek Tuno'))).toEqual(similarTo(tuna, tunaOnion));
  });

  // „Piza Funghi“ klingt als Ganzes auch wie „Pasta Funghi“; näher ist die Pizza.
  it('puts the closest kind first when the whole phrase also sounds like another dish', () => {
    const pasta = item('pasta-mushrooms', 'Pasta Funghi');
    const both = [{ name: 'Pasta', items: [pasta] }, ...menu];
    expect(summary(findSpokenItems(both, 'Piza Funghi'))).toEqual(similarTo(mushrooms));
    expect(summary(findSpokenItems(both, 'Pasti Funghi'))).toEqual(similarTo(pasta));
  });

  it('also finds a short name behind it', () => {
    const short = item('short', 'Mia');
    const one = [{ name: 'Pizza', items: [short] }];
    expect(summary(findSpokenItems(one, 'Pisek Mia'))).toEqual(similarTo(short));
  });

  it('never takes the word of a size for a misheard kind', () => {
    const noodles = { ...item('noodles', 'Tonno'), variants: [{ name: 'Party (60 x 40 cm)' }] };
    const one = [{ name: 'Pasta', items: [noodles] }];
    expect(summary(findSpokenItems(one, 'Party Tonno'))).toEqual(NONE);
    expect(summary(findSpokenItems(one, 'Pasti Tonno'))).toEqual(similarTo(noodles));
  });

  // Eine Eigenschaft bleibt eine Eigenschaft, auch wenn sie zufällig wie eine Sorte klingt.
  it.each([
    'vegane Tonno',
    'vegan Tonno',
    'glutenfreie Tonno',
    'halal Tonno',
    'nussfrei Tonno',
    'laktosearme Tonno',
  ])('„%s“ never turns into a kind that sounds alike', (query) => {
    const alike = ['Vegano', 'Glutenfreio', 'Halalo', 'Nussfreio', 'Laktosearmo'].map((name) => ({
      name,
      items: [item(name, 'Tonno')],
    }));
    expect(summary(findSpokenItems(alike, query))).toEqual(NONE);
  });

  // Ein Wort, das keiner Sorte ähnlich klingt, kann etwas bedeuten. Es still zu übergehen, wäre gefährlich.
  it.each([
    'vegane Tonno',
    'glutenfreie Tonno',
    'laktosefreie Funghi',
    'Lasagne Tonno',
    'Pisek mit Tonno',
    'Pisek ohne Tonno',
    'Pisek',
    'Pisek Gibtsnicht',
  ])('„%s“ is similar to nothing', (query) => {
    expect(ask(query)).toEqual(NONE);
  });

  it('keeps a kind of the menu that has no such dish', () => {
    expect(ask('Salat Funki')).toEqual(NONE);
  });
});
