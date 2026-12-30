import type {
  QuoteOrderArgs,
  RequestedTime,
  SavedOrderQuoteCheck,
  ValidateAddressArgs,
} from '@fluvo/schemas';
import { checkAddress, pricedBy, withParts } from './menu-check.js';
import { COMBO, DELIVERY, DISHES, PICKUP_MINUTES, idOf, variantIdOf, type Dish } from './menu.js';

// Rechnung des erfundenen Restaurants: Positionen, Kombi, Gebühr, Mindestbestellwert.

export type SavedOk = Extract<SavedOrderQuoteCheck, { readonly quote_id: string }>;
type Line = SavedOk['lines'][number];
type QuotedLines =
  | { readonly ok: true; readonly lines: readonly Line[] }
  | { readonly ok: false; readonly check: SavedOrderQuoteCheck };

function linesOf(args: QuoteOrderArgs): QuotedLines {
  const lines: Line[] = [];
  for (const [index, item] of args.items.entries()) {
    const dish = DISHES.find((d) => d.itemId === item.item_id);
    if (dish === undefined) {
      const check = {
        outcome: 'item_rejected',
        next_step: 'offer_alternative',
        error: 'not_found',
      } as const;
      return { ok: false, check: { ...check, item_index: index } };
    }
    const priced = pricedBy(dish, item.variant_id);
    const parts =
      priced === undefined
        ? undefined
        : withParts(
            { option_ids: item.option_ids, removed_ingredient_ids: item.removed_ingredient_ids },
            dish,
            item.variant_id,
            priced,
          );
    const known =
      parts?.outcome === 'found' &&
      parts.option_ids.length === (item.option_ids?.length ?? 0) &&
      parts.removed_ingredient_ids.length === (item.removed_ingredient_ids?.length ?? 0) &&
      (dish.pizza || (parts.option_ids.length === 0 && parts.removed_ingredient_ids.length === 0));
    if (!known) {
      const check = { outcome: 'part_not_on_item', next_step: 'hand_to_human' } as const;
      return { ok: false, check: { ...check, item_index: index } };
    }
    lines.push({
      item_index: index,
      item_name: parts.item_name,
      variant_name: parts.variant_name,
      quantity: item.quantity,
      line_total_cents: parts.price_cents * item.quantity,
      choice_names: [],
      option_names: parts.option_names,
      removed_names: parts.removed_names,
    });
  }
  return { ok: true, lines };
}

// Die Stellen einer großen Pizza der Kombi und einer Cola, jeweils einzeln bestellt; `undefined`, wenn eins fehlt.
function comboParts(args: QuoteOrderArgs): readonly [number, number] | undefined {
  const at = (matches: (dish: Dish, variantId: string) => boolean): number =>
    args.items.findIndex((item) => {
      const dish = DISHES.find((d) => d.itemId === item.item_id);
      return dish !== undefined && item.quantity === 1 && matches(dish, item.variant_id);
    });
  const pizzaAt = at(
    (dish, variantId) =>
      COMBO.pizzaKeys.some((key) => key === dish.key) && variantId === variantIdOf(dish, 'groß'),
  );
  const drinkAt = at((dish) => dish.key === COMBO.drinkKey);
  return pizzaAt < 0 || drinkAt < 0 ? undefined : [pizzaAt, drinkAt];
}

const sumOf = (lines: readonly Line[]): number =>
  lines.reduce((sum, line) => sum + line.line_total_cents, 0);

type Applied =
  | { readonly ok: true; readonly lines: readonly Line[]; readonly comboAt: readonly number[] }
  | { readonly ok: false; readonly check: SavedOrderQuoteCheck };

// Die Kombi gilt nur, wenn der Gast sie genannt oder den Hinweis angenommen hat; ohne Antwort kommt der Hinweis.
function withCombo(args: QuoteOrderArgs, lines: readonly Line[]): Applied {
  const wishes = args.combos ?? [];
  if (wishes.some((wish) => wish.offer_id !== COMBO.offerId)) {
    const next_step = 'offer_alternative';
    return { ok: false, check: { outcome: 'combo_unavailable', next_step, combo_index: 0 } };
  }
  const parts = comboParts(args);
  if (parts === undefined) {
    return wishes.length === 0
      ? { ok: true, lines, comboAt: [] }
      : { ok: false, check: { outcome: 'combo_incomplete', next_step: 'ask_choice' } };
  }
  const [pizzaAt, drinkAt] = parts;
  const centsAt = (index: number): number => lines[index]?.line_total_cents ?? 0;
  if (wishes.length > 0 || args.combo_answer === 'ja') {
    const pizzaCents = COMBO.priceCents - centsAt(drinkAt);
    const reduced = lines.map((line, index) =>
      index === pizzaAt ? { ...line, line_total_cents: pizzaCents } : line,
    );
    return { ok: true, lines: reduced, comboAt: parts };
  }
  if (args.combo_answer !== undefined) return { ok: true, lines, comboAt: [] };
  const saving_cents = centsAt(pizzaAt) + centsAt(drinkAt) - COMBO.priceCents;
  const hint = { outcome: 'combo_hint', next_step: 'offer_combo', name: COMBO.name } as const;
  return { ok: false, check: { ...hint, saving_cents } };
}

// Wie lange das Restaurant gewöhnlich braucht.
export const usualMinutesOf = ({ order_type }: Pick<QuoteOrderArgs, 'order_type'>): number =>
  order_type === 'delivery' ? DELIVERY.minutes : PICKUP_MINUTES;

// Rechnet ein Angebot; Gebühr und Mindestwert wie im Betrieb. Zu einer Wunschzeit sind keine Minuten zugesagt.
export function priceQuote(
  args: QuoteOrderArgs,
  requested: RequestedTime | undefined,
): SavedOk | SavedOrderQuoteCheck {
  const quoted = linesOf(args);
  if (!quoted.ok) return quoted.check;
  const applied = withCombo(args, quoted.lines);
  if (!applied.ok) return applied.check;
  const { lines, comboAt } = applied;
  const subtotal = sumOf(lines);
  const totals = {
    outcome: 'ok',
    next_step: 'proceed',
    quote_id: quoteIdOf(args, comboAt.length > 0, requested),
    lines: [...lines],
    ...(comboAt.length > 0 ? { combos: [{ name: COMBO.name, item_indexes: [...comboAt] }] } : {}),
    subtotal_cents: subtotal,
    promised_minutes: requested === undefined ? usualMinutesOf(args) : null,
  } as const;
  if (args.order_type !== 'delivery') {
    return {
      ...totals,
      order_type: args.order_type,
      delivery_fee_cents: null,
      total_cents: subtotal,
    };
  }
  const address = args.delivery_address;
  if (address !== undefined) {
    const place = checkAddress(placeOf(address));
    if (place.outcome === 'ambiguous') return place;
    if (place.outcome !== 'in_area') {
      return { outcome: 'outside_area', next_step: 'offer_alternative' };
    }
  }
  if (subtotal < DELIVERY.minOrderCents) {
    return {
      outcome: 'below_minimum_order',
      next_step: 'offer_alternative',
      subtotal_cents: subtotal,
      min_order_cents: DELIVERY.minOrderCents,
      shortfall_cents: DELIVERY.minOrderCents - subtotal,
    };
  }
  return {
    ...totals,
    order_type: 'delivery',
    delivery_fee_cents: DELIVERY.feeCents,
    total_cents: subtotal + DELIVERY.feeCents,
  };
}

const placeOf = ({
  street,
  postal_code,
  city_district,
}: NonNullable<
  Extract<QuoteOrderArgs, { readonly order_type: 'delivery' }>['delivery_address']
>): ValidateAddressArgs => ({
  postal_code,
  ...(street === undefined ? {} : { street }),
  ...(city_district === undefined ? {} : { city_district }),
});

// Was bestellt ist, unabhängig von Reihenfolge und Schreibweise: gleiche Positionen zusammengezählt. „Zwei Salami“ und
// zweimal „eine Salami“ sind dieselbe Bestellung.
export function canonicalLines(items: QuoteOrderArgs['items']): readonly string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = JSON.stringify([
      item.item_id,
      item.variant_id,
      [...(item.option_ids ?? [])].sort(),
      [...(item.removed_ingredient_ids ?? [])].sort(),
    ]);
    counts.set(key, (counts.get(key) ?? 0) + item.quantity);
  }
  return [...counts].map(([key, quantity]) => `${quantity} ${key}`).sort();
}

// Gleicher Inhalt, gleiche Kennung: So passt eine vorbereitete Antwort zum Nachrechnen.
const quoteIdOf = (
  args: QuoteOrderArgs,
  combo: boolean,
  requested: RequestedTime | undefined,
): string =>
  idOf(
    'quote',
    JSON.stringify([canonicalLines(args.items), args.order_type, combo, requested ?? null]),
  );
