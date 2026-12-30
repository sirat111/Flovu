import { createHash } from 'node:crypto';
import { normalizeSearchText, type MenuNameKind, type MenuNames } from '@fluvo/schemas';

// Das erfundene Restaurant des Prüfstands: eine kleine Karte und ein Liefergebiet im Speicher, hinter derselben
// Schnittstelle, die im Betrieb der Kern bedient. Die Sätze und die Antwortform baut der echte Handler darüber; hier
// steht nur, was es gibt und was es kostet. Es ersetzt die Suche des Kerns nicht: Es kennt die Schreibweisen, die ein
// Fall braucht.
//
// Kein Name daraus darf ein Testwert der Prüfliste sein („Pizzeria Testa“ und Ähnliches), sonst lehnt sie die
// Einrichtung ab.

export const BENCH_RESTAURANT_NAME = 'Pizzeria Beispiel';
export const BENCH_CATEGORY = 'Pizza';

export const SIZES = ['klein', 'groß'] as const;
export type Size = (typeof SIZES)[number];

export interface Dish {
  readonly key: string;
  readonly name: string;
  readonly itemId: string;
  readonly pizza: boolean;
  // Cent je Größe; ein Gericht ohne Größen hat genau den einen Preis `single`.
  readonly prices: Readonly<Record<Size, number>> | { readonly single: number };
  // Sorten, die nur als Auswahl auf der Karte stehen; genau eine muss gewählt sein.
  readonly choices?: readonly Choice[];
}
export interface Choice {
  readonly name: string;
  readonly choiceId: string;
}

// Feste, erfundene Kennungen: Dieselbe Karte ergibt immer dieselben Antworten.
export const idOf = (kind: string, key: string): string => {
  const hex = createHash('sha256').update(`${kind}:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

const pizza = (key: string, name: string, klein: number, groß: number): Dish => ({
  key,
  name,
  itemId: idOf('item', key),
  pizza: true,
  prices: { klein, groß },
});
const single = (key: string, name: string, cents: number): Dish => ({
  key,
  name,
  itemId: idOf('item', key),
  pizza: false,
  prices: { single: cents },
});

export const DISHES: readonly Dish[] = [
  pizza('margherita', 'Margherita', 700, 900),
  pizza('salami', 'Salami', 800, 1000),
  pizza('funghi', 'Funghi', 800, 1000),
  pizza('hawaii', 'Hawaii', 850, 1050),
  pizza('spezial', 'Spezial', 900, 1150),
  single('tagliatelle', 'Tagliatelle Bolognese', 950),
  single('tiramisu', 'Tiramisu', 450),
  single('cola', 'Cola', 250),
  single('wasser', 'Wasser', 200),
  // Lange Namen: Erst mit ihnen wird eine große Bestellung länger, als eine Zusammenfassung sein darf.
  single('rigatoni', 'Rigatoni mit gebackenen Auberginen und Ricotta', 1100),
  single('penne', 'Penne mit scharfer Tomatensauce und schwarzen Oliven', 950),
  single('gnocchi', 'Gnocchi mit Gorgonzolasauce und gerösteten Walnüssen', 1150),
  single('lasagne', 'Lasagne mit Hackfleisch und hausgemachter Béchamelsauce', 1200),
  single('spaghetti', 'Spaghetti mit Knoblauch, Olivenöl und frischer Petersilie', 850),
  single('ravioli', 'Ravioli mit Spinatfüllung in brauner Salbeibutter', 1150),
  single('risotto', 'Risotto mit Steinpilzen und geriebenem Parmesan', 1250),
  single('salat', 'Gemischter Salat mit Thunfisch, Ei und roten Zwiebeln', 900),
  single('suppe', 'Tomatensuppe mit Basilikum und gerösteten Brotwürfeln', 600),
  single('bruschetta', 'Bruschetta mit Tomaten, Knoblauch und frischem Basilikum', 550),
  // Der Gast nennt nur die Sorte, nie den Artikel.
  {
    ...single('softdrink', 'Softdrink', 300),
    choices: ['Zitronenlimo', 'Orangenlimo'].map((name) => ({
      name,
      choiceId: idOf('choice', name),
    })),
  },
];
const CHOICES: readonly Choice[] = DISHES.flatMap((dish) => dish.choices ?? []);
export const CHOICE_NAMES: readonly string[] = CHOICES.map(({ name }) => name);

export interface Extra {
  readonly name: string;
  readonly optionId: string;
  readonly prices: Readonly<Record<Size, number>>;
}

const extra = (name: string, klein: number, groß: number): Extra => ({
  name,
  optionId: idOf('option', name),
  prices: { klein, groß },
});
// Extras gibt es nur zu Pizzen.
export const EXTRAS: readonly Extra[] = [
  extra('Käse', 100, 150),
  extra('Champignons', 50, 100),
  extra('Salami', 50, 100),
  extra('Zwiebeln', 50, 100),
];

export interface Ingredient {
  readonly name: string;
  readonly ingredientId: string;
}
// Was sich bei jeder Pizza weglassen lässt.
export const INGREDIENTS: readonly Ingredient[] = ['Käse', 'Basilikum'].map((name) => ({
  name,
  ingredientId: idOf('ingredient', name),
}));

// Eine Kombi: eine große Pizza dieser drei und eine Cola zum festen Preis.
export const COMBO = {
  key: 'kombi',
  name: 'Kombi Beispiel',
  offerId: idOf('offer', 'kombi'),
  pizzaKeys: ['margherita', 'salami', 'funghi'],
  drinkKey: 'cola',
  priceCents: 1100,
} as const;

export const DELIVERY = {
  feeCents: 200,
  minOrderCents: 1500,
  minutes: 45,
  district: 'Musterstadt',
  postalCode: '99901',
  // Eine Postleitzahl, zu der keine Straße des Liefergebiets gehört.
  foreignPostalCode: '99999',
  streets: ['Teststraße', 'Musterweg'],
  outside: 'Hauptstraße',
} as const;
// Eine zweite Postleitzahl mit zwei Ortsteilen: Erst der Ortsteil sagt, welcher Ort gemeint ist. `heardAs`: wie die KI
// ihn auch aufschreibt; das bestimmt keinen Ort, passt aber zu einem schon geprüften. Gebühr und Mindestwert wie oben.
export const SHARED_AREA = {
  postalCode: '99902',
  streets: ['Beispielweg'],
  districts: [
    { name: 'Musterdorf-Nord', heardAs: ['Musterdorf Nord', 'Musterdorfnord', 'Musterdorf'] },
    { name: 'Beispielheim', heardAs: ['Beispiel Heim', 'Beispielsheim'] },
  ],
  // Ein Ortsteil, den es dort nicht gibt.
  unknownDistrict: 'Neudorf',
} as const;
export const PICKUP_MINUTES = 20;

export const variantIdOf = (dish: Dish, size: Size | undefined): string =>
  idOf('variant', `${dish.key}:${size ?? 'single'}`);

export function dishOf(key: string): Dish {
  const dish = DISHES.find((d) => d.key === key);
  if (dish === undefined) throw new Error('dishOf: unbekanntes Gericht');
  return dish;
}

export function choiceIdOf(name: string): string {
  const choice = CHOICES.find((c) => c.name === name);
  if (choice === undefined) throw new Error('choiceIdOf: unbekannte Sorte');
  return choice.choiceId;
}

export const extraOf = (name: string): Extra | undefined =>
  EXTRAS.find((e) => normalizeSearchText(e.name) === stripExtraWord(name));
const stripExtraWord = (name: string): string =>
  normalizeSearchText(name).replace(/^(?:extra|mit) /u, '');
export const ingredientOf = (name: string): Ingredient | undefined =>
  INGREDIENTS.find((i) => normalizeSearchText(i.name) === normalizeSearchText(name));

// „Teststr. 5“ und „Teststraße 5“ sind dieselbe Straße.
export const streetKey = (street: string): string =>
  normalizeSearchText(street).replace(/str(?:\.|asse)?$/u, 'strasse');

const named = (name: string, kind: MenuNameKind): MenuNames[number] => ({ name, kinds: [kind] });
export const menuNames = (): MenuNames => [
  ...DISHES.map((dish) => named(dish.name, 'item')),
  named(COMBO.name, 'combo'),
  ...CHOICE_NAMES.map((name) => named(name, 'choice')),
  ...SIZES.map((size) => named(size, 'size')),
  named(BENCH_CATEGORY, 'category'),
];
