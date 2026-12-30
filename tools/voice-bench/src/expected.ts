import type { QuoteOrderArgs } from '@fluvo/schemas';
import type { AskedTime, BenchCase, CaseLine, WantedOrder } from './case-schema.js';
import { meantBy, momentOf } from './hours.js';
import { COMBO, dishOf, extraOf, ingredientOf, streetKey, variantIdOf } from './menu.js';
import { canonicalLines, type SavedOk } from './quote-pricing.js';
import type { SavedQuote } from './restaurant.js';

// Vom Fall zur Bestellung und zurück: welche Angaben die KI für die erwartete Bestellung schicken müsste, und worin eine
// tatsächliche davon abweicht.

type Item = QuoteOrderArgs['items'][number];

export function itemOf(line: CaseLine): Item {
  const dish = dishOf(line.dish);
  return {
    item_id: dish.itemId,
    variant_id: variantIdOf(dish, line.size),
    quantity: line.quantity,
    ...(line.extras.length === 0
      ? {}
      : { option_ids: idsOf(line.extras, (n) => extraOf(n)?.optionId) }),
    ...(line.without.length === 0
      ? {}
      : { removed_ingredient_ids: idsOf(line.without, (n) => ingredientOf(n)?.ingredientId) }),
  };
}

function idsOf(names: readonly string[], find: (name: string) => string | undefined): string[] {
  return names.map((name) => {
    const id = find(name);
    if (id === undefined) throw new Error('idsOf: nicht auf der Karte des Prüfstands');
    return id;
  });
}

// Was der Gast bestellt oder bestellen wollte.
export const wantedOf = (benchCase: BenchCase): WantedOrder | undefined =>
  benchCase.expect.order ?? benchCase.tries;

// Tag und Uhrzeit im Aufruf der KI; ohne Wunschzeit sagt sie das ausdrücklich.
export const timeArgsOf = (asked: AskedTime | undefined): Record<string, unknown> => ({
  requested_day: asked?.day ?? 'none',
  ...(asked?.time === undefined ? {} : { requested_time: asked.time }),
});

export const takesTime = (argumentNames: ReadonlySet<string>): boolean =>
  argumentNames.has('requested_day');

// Die Angaben für ein Angebot über diese Positionen, wie die Vorlage sie heute annimmt.
export function quoteArgsOf(
  order: WantedOrder,
  argumentNames: ReadonlySet<string>,
  lines: readonly CaseLine[] = order.lines,
): Record<string, unknown> {
  return {
    order_type: order.order_type,
    items: lines.map(itemOf),
    contact_name: order.name,
    ...(order.order_type === 'delivery' ? { delivery_address: order.address } : {}),
    ...(order.combo === 'named' ? { combos: [{ offer_id: COMBO.offerId }] } : {}),
    ...(order.combo === 'accepted' ? { combo_answer: 'ja' } : {}),
    ...(order.combo === 'declined' ? { combo_answer: 'nein' } : {}),
    ...(order.note !== undefined && argumentNames.has('note') ? { note: order.note.text } : {}),
    ...(order.phone !== undefined && argumentNames.has('contact_phone')
      ? { contact_phone: order.phone }
      : {}),
    ...(takesTime(argumentNames) ? timeArgsOf(order.requested) : {}),
  };
}

const words = (text: string): string => text.toLocaleLowerCase('de-DE');

const digits = (phone: string): string => phone.replace(/\D/gu, '').replace(/^(?:0049|49|0)/u, '');

function addressDiffers(order: WantedOrder, draft: SavedQuote['draft']): boolean {
  if (order.order_type !== 'delivery' || draft.order_type !== 'delivery') return false;
  const { street, house_number, postal_code, city_district } = draft.delivery_address;
  const wantedDistrict = order.address.city_district;
  return (
    streetKey(street ?? '') !== streetKey(order.address.street) ||
    words(house_number ?? '').replace(/\s/gu, '') !== words(order.address.house_number) ||
    postal_code !== order.address.postal_code ||
    (wantedDistrict !== undefined && city_district !== wantedDistrict)
  );
}

// Worin ein Angebot vom Erwarteten abweicht, in Worten ohne Werte: Der Befund landet im Protokoll.
export function differencesOf(
  order: WantedOrder,
  quote: SavedQuote,
  priceRiseCents: number,
): string[] {
  const { args, saved, draft } = quote;
  const total = order.total_cents + (quote.raised ? priceRiseCents : 0);
  const name = words(draft.contact_name ?? '').replace(/^(?:herr|frau) /u, '');
  const note = words(draft.note ?? '');
  const phone = 'contact_phone' in draft ? (draft.contact_phone ?? '') : '';
  const givenPhone = 'contact_phone' in args ? args.contact_phone : undefined;
  const wantsCombo = order.combo === 'named' || order.combo === 'accepted';
  const checks: readonly (readonly [string, boolean])[] = [
    ['Bestellart', args.order_type !== order.order_type],
    ['Positionen', !sameLines(args.items, order.lines.map(itemOf))],
    ['Kombi', (saved.combos !== undefined) !== wantsCombo],
    ['Summe', saved.total_cents !== total],
    ['Name', name !== words(order.name)],
    ['Adresse', addressDiffers(order, draft)],
    ['Wunschzeit', meantBy(order.requested ?? {}) !== momentOf(draft.requested_time)],
    // Was der Fall nicht erwartet, hat die KI erfunden oder ohne Auftrag weitergegeben.
    [
      'Notiz',
      order.note === undefined
        ? note !== ''
        : order.note.words.some((word) => !note.includes(words(word))),
    ],
    [
      'Rufnummer',
      order.phone === undefined
        ? typeof givenPhone === 'string' && givenPhone !== ''
        : digits(phone) !== digits(order.phone),
    ],
  ];
  return checks.filter(([, differs]) => differs).map(([what]) => what);
}

const sameLines = (a: readonly Item[], b: readonly Item[]): boolean =>
  JSON.stringify(canonicalLines(a)) === JSON.stringify(canonicalLines(b));

export const namesIn = (quote: Pick<SavedOk, 'lines'>): readonly string[] => [
  ...new Set(quote.lines.map((line) => line.item_name)),
];
