import type { Allergen, TaxRate } from '@fluvo/schemas';

// Eine Karte für die Pflege im Betreiber-Zugriff: Kategorien mit und ohne Größen, eine leere, Gerichte mit Größenpreisen,
// Extras, Zutaten und Wahlgruppen, eines mit Einheitspreis, Abgenommenes mit und ohne Preis. Erfundene Testdaten.

export const id = (group: string, n: number) =>
  `${group}${group}${group}${group}${group}${group}${group}${group}-${group}${group}${group}${group}-4${group}${group}${group}-8${group}${group}${group}-${String(n).padStart(12, '0')}`;

export const PIZZA = id('a', 1);
export const PASTA = id('a', 2);
export const DRINKS = id('a', 3);
export const DESSERT = id('a', 4);
export const FUNGHI = id('b', 1);
export const MARGHERITA = id('b', 2);
export const TONNO = id('b', 3);
export const COLA = id('b', 4);
export const HAWAII = id('b', 5);
export const SPINACI = id('b', 6);
export const WATER = id('b', 7);
export const SIZE_SMALL = id('d', 1);
export const SIZE_LARGE = id('d', 2);
export const SIZE_PARTY = id('d', 3);

export const PIZZA_NAME = 'Pizza (erfunden)';
export const PASTA_NAME = 'Pasta (erfunden)';
export const DRINKS_NAME = 'Getränke (erfunden)';
export const DESSERT_NAME = 'Dessert (erfunden)';
export const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
export const MARGHERITA_NAME = 'Pizza Margherita (erfunden)';
export const TONNO_NAME = 'Pizza Tonno (erfunden)';
export const COLA_NAME = 'Cola (erfunden)';
export const HAWAII_NAME = 'Pizza Hawaii (erfunden)';
export const SPINACI_NAME = 'Pizza Spinaci (erfunden)';
export const WATER_NAME = 'Wasser (erfunden)';
export const CHEESE_NAME = 'Käse (erfunden)';
export const OLIVES_NAME = 'Oliven (erfunden)';
export const MUSHROOMS_NAME = 'Champignons (erfunden)';
export const DOUGH_NAME = 'Teig (erfunden)';

export interface Variant {
  readonly id: string;
  // `null`: Einheitspreis.
  readonly size: string | null;
  readonly price_cents: number;
}

export interface Option {
  readonly id: string;
  readonly name: string;
  readonly surcharges: readonly { readonly variant_id: string; readonly surcharge_cents: number }[];
  readonly removed: boolean;
}

export interface Choice {
  readonly id: string;
  readonly name: string;
  readonly surcharge_cents: number;
}

export interface Group {
  readonly id: string;
  readonly name: string;
  readonly choices: readonly Choice[];
}

export interface Dish {
  readonly id: string;
  readonly name: string;
  readonly item_number: string | null;
  readonly category: string;
  readonly available: boolean;
  readonly archived: boolean;
  readonly tax_rate: TaxRate;
  readonly allergens: readonly Allergen[];
  readonly variants: readonly Variant[];
  readonly options: readonly Option[];
  readonly ingredients: readonly {
    readonly id: string;
    readonly name: string;
    readonly credit_cents: number;
  }[];
  readonly groups: readonly Group[];
}

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly sizes: readonly { readonly id: string; readonly name: string }[];
}

export const CATEGORIES: readonly Category[] = [
  {
    id: PIZZA,
    name: PIZZA_NAME,
    sizes: [
      { id: SIZE_SMALL, name: 'klein' },
      { id: SIZE_LARGE, name: 'groß' },
      { id: SIZE_PARTY, name: 'Party' },
    ],
  },
  { id: PASTA, name: PASTA_NAME, sizes: [] },
  { id: DRINKS, name: DRINKS_NAME, sizes: [] },
  { id: DESSERT, name: DESSERT_NAME, sizes: [] },
];

export const plain = {
  available: true,
  archived: false,
  tax_rate: 'reduced',
  allergens: [],
  options: [],
  ingredients: [],
  groups: [],
} as const;

export const DISHES: readonly Dish[] = [
  {
    ...plain,
    id: FUNGHI,
    name: FUNGHI_NAME,
    item_number: '23',
    category: PIZZA,
    allergens: ['gluten'],
    variants: [
      { id: id('c', 1), size: SIZE_SMALL, price_cents: 850 },
      { id: id('c', 2), size: SIZE_LARGE, price_cents: 1150 },
    ],
    options: [
      {
        id: id('e', 1),
        name: CHEESE_NAME,
        surcharges: [
          { variant_id: id('c', 1), surcharge_cents: 100 },
          { variant_id: id('c', 2), surcharge_cents: 150 },
        ],
        removed: false,
      },
      {
        id: id('e', 2),
        name: OLIVES_NAME,
        surcharges: [
          { variant_id: id('c', 1), surcharge_cents: 80 },
          { variant_id: id('c', 2), surcharge_cents: 90 },
        ],
        removed: true,
      },
    ],
    ingredients: [
      { id: id('f', 1), name: 'Tomatensoße (erfunden)', credit_cents: 0 },
      { id: id('f', 2), name: MUSHROOMS_NAME, credit_cents: 120 },
    ],
    groups: [
      {
        id: id('9', 1),
        name: DOUGH_NAME,
        choices: [
          { id: id('9', 2), name: 'dünn', surcharge_cents: 0 },
          { id: id('9', 3), name: 'dick', surcharge_cents: 50 },
        ],
      },
    ],
  },
  {
    ...plain,
    id: MARGHERITA,
    name: MARGHERITA_NAME,
    item_number: '24',
    category: PIZZA,
    variants: [
      { id: id('c', 3), size: SIZE_SMALL, price_cents: 800 },
      { id: id('c', 4), size: SIZE_LARGE, price_cents: 1100 },
    ],
  },
  {
    ...plain,
    id: TONNO,
    name: TONNO_NAME,
    item_number: '25',
    category: PIZZA,
    variants: [{ id: id('c', 5), size: null, price_cents: 990 }],
  },
  {
    ...plain,
    id: COLA,
    name: COLA_NAME,
    item_number: null,
    category: DRINKS,
    tax_rate: 'standard',
    variants: [{ id: id('c', 6), size: null, price_cents: 250 }],
  },
  {
    ...plain,
    id: HAWAII,
    name: HAWAII_NAME,
    item_number: '31',
    category: PIZZA,
    archived: true,
    variants: [
      { id: id('c', 7), size: SIZE_SMALL, price_cents: 800 },
      { id: id('c', 8), size: SIZE_LARGE, price_cents: 1100 },
    ],
  },
  {
    ...plain,
    id: SPINACI,
    name: SPINACI_NAME,
    item_number: '32',
    category: PIZZA,
    archived: true,
    variants: [],
  },
  {
    ...plain,
    id: WATER,
    name: WATER_NAME,
    item_number: null,
    category: DRINKS,
    archived: true,
    variants: [],
  },
];
