import {
  MenuItemCheckSchema,
  MAX_ITEM_CANDIDATES,
  normalizeSearchText,
  type AddressCheck,
  type CheckMenuItemArgs,
  type MenuItemCheck,
  type QuoteOrderArgs,
  type ValidateAddressArgs,
} from '@fluvo/schemas';
import type { z } from 'zod';
import {
  COMBO,
  DELIVERY,
  DISHES,
  EXTRAS,
  INGREDIENTS,
  SHARED_AREA,
  SIZES,
  dishOf,
  extraOf,
  idOf,
  ingredientOf,
  streetKey,
  variantIdOf,
  type Choice,
  type Dish,
  type Extra,
  type Size,
} from './menu.js';
import { dishesIn, sizeIn } from './spoken.js';

// Karten-Prüfung und Adress-Prüfung des erfundenen Restaurants.

// Ein Ergebnis, das der Vertrag erst in einer neueren Fassung kennt. Kennt er es nicht, gilt die Antwort von heute: So
// prüft der Prüfstand das neue Verhalten, sobald es im Haus ist, ohne selbst geändert zu werden.
function orNewer<T>(today: T, schema: z.ZodType<T>, newer: object): T {
  const parsed = schema.safeParse(newer);
  return parsed.success ? parsed.data : today;
}

export type Priced = { readonly size: Size | undefined; readonly cents: number };
export function pricedBy(dish: Dish, variantId: string): Priced | undefined {
  if ('single' in dish.prices) {
    return variantId === variantIdOf(dish, undefined)
      ? { size: undefined, cents: dish.prices.single }
      : undefined;
  }
  const size = SIZES.find((s) => variantIdOf(dish, s) === variantId);
  return size === undefined ? undefined : { size, cents: dish.prices[size] };
}

// Mehr Gerichte, als eine Rückfrage nennen kann: Dann fragt der Server, ohne welche zu nennen.
function askWhich(dishes: readonly Dish[]): MenuItemCheck {
  return dishes.length > MAX_ITEM_CANDIDATES
    ? { outcome: 'kind_only', next_step: 'ask_which_item' }
    : {
        outcome: 'ambiguous',
        next_step: 'ask_which_item',
        candidates: dishes.map(({ itemId, name }) => ({ item_id: itemId, name })),
      };
}

export function checkMenuItem(args: CheckMenuItemArgs): MenuItemCheck {
  const byId = DISHES.find((d) => d.itemId === args.item_id);
  const query = args.query ?? '';
  if (byId === undefined && normalizeSearchText(query) === normalizeSearchText(COMBO.name)) {
    return comboFound();
  }
  const read = dishesIn(query);
  const dish = byId ?? read.dishes[0];
  if (dish === undefined || (byId === undefined && args.item_id !== undefined)) {
    return { outcome: 'not_found', next_step: 'offer_alternative' };
  }
  if (byId === undefined && read.dishes.length > 1) return askWhich(read.dishes);
  const { size: inName, choice: heard } =
    read.kind === 'dishes' ? read : { size: undefined, choice: undefined };
  // Die Worte des Gastes gehen vor: Eine Kennung zählt nur, wenn er keine Größe nannte.
  const spoken = args.size === undefined ? inName : sizeIn(args.size);
  const known = args.size === undefined && inName === undefined ? args.variant_id : undefined;
  const variantId =
    known ??
    ('single' in dish.prices
      ? variantIdOf(dish, undefined)
      : spoken === undefined
        ? undefined
        : variantIdOf(dish, spoken));
  if (variantId === undefined) {
    return {
      outcome: 'size_unknown',
      next_step: 'ask_size',
      item_id: dish.itemId,
      item_name: dish.name,
      sizes: SIZES.map((name) => ({ variant_id: variantIdOf(dish, name), name })),
    };
  }
  const priced = pricedBy(dish, variantId);
  if (priced === undefined) return { outcome: 'part_not_on_item', next_step: 'hand_to_human' };
  return withChoice(
    withParts(args, dish, variantId, priced),
    dish,
    variantId,
    chosenOf(dish, args.choice_ids) ?? heard,
  );
}

// Ein Gericht mit Sorten ist erst mit einer Sorte gefunden.
function withChoice(
  checked: MenuItemCheck,
  dish: Dish,
  variantId: string,
  choice: Choice | undefined,
): MenuItemCheck {
  if (dish.choices === undefined) return checked;
  if (choice === undefined) {
    return {
      outcome: 'choice_needed',
      next_step: 'ask_choice',
      item_id: dish.itemId,
      variant_id: variantId,
      item_name: dish.name,
      groups: [choiceGroupOf(dish, dish.choices)],
    };
  }
  return checked.outcome === 'found'
    ? { ...checked, choice_ids: [choice.choiceId], choice_names: [choice.name] }
    : checked;
}

export const chosenOf = (dish: Dish, ids: readonly string[] | undefined): Choice | undefined =>
  dish.choices?.find(({ choiceId }) => ids?.includes(choiceId));
export const choiceGroupOf = (dish: Dish, choices: readonly Choice[]) => ({
  group_id: idOf('group', dish.key),
  name: 'Sorte',
  choices: choices.map(({ choiceId, name }) => ({ choice_id: choiceId, name })),
});

export function withParts(
  args: CheckMenuItemArgs,
  dish: Dish,
  variantId: string,
  priced: Priced,
): MenuItemCheck {
  const byId = (ids: readonly string[] | undefined): Extra[] =>
    EXTRAS.filter((e) => ids?.includes(e.optionId));
  const extras = new Set(byId(args.option_ids));
  const removed = new Set(
    INGREDIENTS.filter((i) => args.removed_ingredient_ids?.includes(i.ingredientId)),
  );
  const missing = (part: 'extra' | 'without', index: number): MenuItemCheck => ({
    outcome: 'part_not_offered',
    next_step: 'offer_alternative',
    part,
    item_id: dish.itemId,
    item_name: dish.name,
    spoken_index: index,
    choice_ids: [],
    option_ids: [...extras].map((e) => e.optionId),
    removed_ingredient_ids: [...removed].map((i) => i.ingredientId),
  });
  for (const [index, spoken] of (args.extras ?? []).entries()) {
    const { name, more } = withoutAmount(spoken);
    const found = dish.pizza ? extraOf(name) : undefined;
    if (found === undefined) return missing('extra', index);
    if (more) return onceOnly(found, missing('extra', index), variantId);
    extras.add(found);
  }
  for (const [index, name] of (args.without ?? []).entries()) {
    const found = dish.pizza ? ingredientOf(name) : undefined;
    if (found === undefined) return missing('without', index);
    removed.add(found);
  }
  const added = [...extras].reduce((sum, e) => sum + e.prices[priced.size ?? 'groß'], 0);
  return {
    outcome: 'found',
    next_step: 'proceed',
    item_id: dish.itemId,
    variant_id: variantId,
    item_name: dish.name,
    variant_name: priced.size ?? null,
    price_cents: priced.cents + added,
    option_ids: [...extras].map((e) => e.optionId),
    option_names: [...extras].map((e) => e.name),
    removed_ingredient_ids: [...removed].map((i) => i.ingredientId),
    removed_names: [...removed].map((i) => i.name),
  };
}

const MORE = /^(?:doppelt|doppelte|zweimal|extra viel) (?:extra )?/u;
function withoutAmount(spoken: string): { readonly name: string; readonly more: boolean } {
  const name = normalizeSearchText(spoken);
  return { name: name.replace(MORE, ''), more: MORE.test(name) };
}

// Ein Extra gibt es je Gericht nur einmal: Wer mehr will, wird nach dem einfachen gefragt. Heute heißt das noch „nicht
// als Extra gefunden“.
function onceOnly(found: Extra, today: MenuItemCheck, variantId: string): MenuItemCheck {
  if (today.outcome !== 'part_not_offered') return today;
  const { item_id, item_name, spoken_index, choice_ids, option_ids, removed_ingredient_ids } =
    today;
  return orNewer(today, MenuItemCheckSchema, {
    outcome: 'extra_unknown',
    next_step: 'ask_extra',
    item_id,
    variant_id: variantId,
    item_name,
    choice_ids,
    option_ids,
    removed_ingredient_ids,
    spoken_index,
    candidates: [{ option_id: found.optionId, name: found.name }],
    once_only: true,
  });
}

function comboFound(): MenuItemCheck {
  const part = (choices: string[]) => ({
    quantity: 1,
    included_topping_count: 0,
    choices,
    exceptions: [],
    more: false,
  });
  return {
    outcome: 'combo_found',
    next_step: 'proceed',
    offer_id: COMBO.offerId,
    name: COMBO.name,
    parts: [
      part(COMBO.pizzaKeys.map((key) => `${dishOf(key).name} groß`)),
      part([dishOf(COMBO.drinkKey).name]),
    ],
  };
}

const TERMS = {
  outcome: 'in_area',
  next_step: 'proceed',
  delivery_fee_cents: DELIVERY.feeCents,
  min_order_cents: DELIVERY.minOrderCents,
  delivery_time_minutes: DELIVERY.minutes,
} as const;
const inArea = (): AddressCheck => ({
  ...TERMS,
  zone_id: idOf('zone', 'eins'),
  zone_name: 'Zone 1',
  postal_code: DELIVERY.postalCode,
  city_district: DELIVERY.district,
});

const sharedZoneId = (district: string): string => idOf('zone', district);
const inDistrict = (name: string): AddressCheck => ({
  ...TERMS,
  zone_id: sharedZoneId(name),
  zone_name: name,
  postal_code: SHARED_AREA.postalCode,
  city_district: name,
});
const sameName = (a: string, b: string): boolean =>
  normalizeSearchText(a) === normalizeSearchText(b);

// Auf der geteilten Postleitzahl entscheidet der Name des Ortsteils, genau wie er gepflegt ist.
function checkDistrict(said: string | undefined): AddressCheck {
  const hit = SHARED_AREA.districts.find(({ name }) => said !== undefined && sameName(name, said));
  if (hit !== undefined) return inDistrict(hit.name);
  return {
    outcome: 'ambiguous',
    next_step: 'ask_district',
    ...(said === undefined ? {} : { reason: 'district_unknown' }),
    candidates: SHARED_AREA.districts.map(({ name }) => ({
      postal_code: SHARED_AREA.postalCode,
      city_district: name,
    })),
  };
}

// Der schon geprüfte Ort gilt weiter, wenn die KI den Ortsteil weglässt oder nur anders schreibt.
export function withConfirmedZone(
  args: QuoteOrderArgs,
  confirmedZoneId: string | undefined,
): QuoteOrderArgs {
  const address = args.order_type === 'delivery' ? args.delivery_address : undefined;
  if (args.order_type !== 'delivery' || address?.postal_code !== SHARED_AREA.postalCode) {
    return args;
  }
  const said = address.city_district;
  if (checkDistrict(said).outcome !== 'ambiguous') return args;
  const zone = SHARED_AREA.districts.find(({ name }) => sharedZoneId(name) === confirmedZoneId);
  const fits = said === undefined || zone?.heardAs.some((heard) => sameName(heard, said)) === true;
  return zone !== undefined && fits
    ? { ...args, delivery_address: { ...address, city_district: zone.name } }
    : args;
}

const NOT_FOUND = { outcome: 'street_not_found', next_step: 'ask_postal_code' } as const;
const isIn = (streets: readonly string[], street: string | undefined): boolean =>
  street !== undefined && streets.some((s) => streetKey(s) === streetKey(street));

// Das Liefergebiet des Prüfstands ist eine Postleitzahl mit bekannten Straßen und eine zweite mit zwei Ortsteilen. Wie im
// Kern entscheidet die Postleitzahl; eine unbekannte Straße allein führt zur Frage danach, denn die Straßenliste kann
// Lücken haben.
export function checkAddress(args: ValidateAddressArgs): AddressCheck {
  const home = [SHARED_AREA, DELIVERY].find(({ streets }) =>
    isIn(streets, args.street),
  )?.postalCode;
  const postalCode = args.postal_code ?? home;
  if (home !== undefined && home !== postalCode) {
    return { outcome: 'street_elsewhere', next_step: 'ask_postal_code', postal_codes: [home] };
  }
  switch (postalCode) {
    case undefined:
      return NOT_FOUND;
    case DELIVERY.postalCode:
      return inArea();
    case SHARED_AREA.postalCode: {
      const place = checkDistrict(args.city_district);
      // Nur aus der Straße erschlossen, zählt ein unbekannter Ortsteil gegen sie.
      const unsure = args.postal_code === undefined && 'reason' in place;
      return unsure ? NOT_FOUND : place;
    }
    default:
      return { outcome: 'outside_area', next_step: 'offer_alternative' };
  }
}
