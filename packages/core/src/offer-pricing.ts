import {
  isBelowListPrice,
  type BusinessDate,
  type Cents,
  type DailyPriceOffer,
  type MenuItem,
  type MenuItemVariant,
  type OfferItem,
  type OfferSnapshot,
  type OrderType,
  type Weekday,
} from '@fluvo/schemas';
import { weekdayOf } from './opening-hours-rule.js';

// Tagespreis-Angebote (ADR 0065 Punkt 2 und 3): welches Angebot an einem Geschaeftstag fuer eine Variante gilt. Rein
// und deterministisch; was nicht eindeutig gepflegt ist, wirkt nicht, denn ein geratener Preis landet auf dem Beleg.

// Die Form des gelesenen Angebots kommt aus dem Schema (eine Definition).
export type { DailyPriceOffer };
type OfferEntry = DailyPriceOffer['items'][number];

// Die Variante, wie die Rechnung sie aus der Karte liest. `size_id` ist die Kategorie-Groesse der Variante, leer bei
// einem Einheitspreis — dieselbe Bedeutung wie die Groesse an einem Angebotseintrag.
export type OfferTarget = Pick<MenuItemVariant, 'item_id' | 'price_cents'> &
  Pick<MenuItem, 'category_id'> &
  Pick<OfferItem, 'size_id'>;

export type DailyPrice =
  | { readonly kind: 'none' }
  | { readonly kind: 'offer'; readonly unit_price_cents: Cents; readonly offer: OfferSnapshot };

// Der Tag, nach dem ein Tagespreis gilt, und die Bestellart, fuer die er freigegeben sein muss.
export type OfferDay = { readonly business_date: BusinessDate; readonly order_type: OrderType };

// Was die Aufloesung der Positionen fuer den Tagespreis braucht. Ein Pflichtwert ohne Ausweg zum blossen Kartenpreis,
// damit kein Aufrufer die Angebote still uebergehen kann; ohne geltendes Angebot ist das Ergebnis ohnehin der
// Kartenpreis.
export type OfferPricing = {
  readonly offers: readonly DailyPriceOffer[];
  readonly on: OfferDay;
};

// Ein Eintrag ohne Groesse gilt fuer jede Variante des Gerichts, einer mit Groesse nur fuer diese Kategorie-Groesse.
function entryCovers(entry: OfferEntry, target: OfferTarget): boolean {
  if (entry.archived_at !== null || entry.item_id !== target.item_id) return false;
  return entry.size_id === null || entry.size_id === target.size_id;
}

function selects(offer: DailyPriceOffer, target: OfferTarget): boolean {
  if (offer.category_id === null) {
    // Eine Groesse ohne Kategorie hat keine Bedeutung; das Schema lehnt sie ab, gelesen wird sie trotzdem nie.
    if (offer.size_id !== null) return false;
    return offer.items.some((entry) => entry.role === 'include' && entryCovers(entry, target));
  }
  if (offer.category_id !== target.category_id) return false;
  if (offer.size_id !== null && offer.size_id !== target.size_id) return false;
  return !offer.items.some((entry) => entry.role === 'exclude' && entryCovers(entry, target));
}

export type OfferEffect = 'not_selected' | 'not_cheaper' | 'cheaper';

// Was ein Angebot fuer eine Variante bewirkt, unabhaengig von Tag, Bestellart und an/aus: nicht ausgewaehlt, ausgewaehlt
// aber nicht unter dem Kartenpreis, oder guenstiger. Rechnung und Hinweis der Inhaber-Seite fragen beide hier, damit
// Seite und Bon nie auseinanderlaufen.
export function offerEffectFor(offer: DailyPriceOffer, target: OfferTarget): OfferEffect {
  if (!selects(offer, target)) return 'not_selected';
  return isBelowListPrice(offer.price_cents, target.price_cents) ? 'cheaper' : 'not_cheaper';
}

function applies(
  offer: DailyPriceOffer,
  target: OfferTarget,
  weekday: Weekday,
  orderType: OrderType,
): boolean {
  return (
    offer.active &&
    offer.archived_at === null &&
    offer.weekdays.includes(weekday) &&
    offer.order_types.includes(orderType) &&
    offerEffectFor(offer, target) === 'cheaper'
  );
}

// Niedrigster Preis, dann Name und ID per UTF-16-Code-Unit wie `compareOptions`: Der Name wird eingefroren und muss
// auf jedem Rechner gleich gewaehlt werden, eine Locale-Sortierung waere systemabhaengig.
function compareOffers(a: DailyPriceOffer, b: DailyPriceOffer): number {
  if (a.price_cents !== b.price_cents) return a.price_cents - b.price_cents;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

// Der Tag ist der Geschaeftstag der Bestellung (`orderBusinessDateOf`, ADR 0065 Punkt 5), nicht der Kalendertag.
export function dailyPriceFor(
  target: OfferTarget,
  offers: readonly DailyPriceOffer[],
  on: OfferDay,
): DailyPrice {
  const weekday = weekdayOf(on.business_date);
  const [best] = offers
    .filter((offer) => applies(offer, target, weekday, on.order_type))
    .sort(compareOffers);
  if (best === undefined) return { kind: 'none' };
  return {
    kind: 'offer',
    unit_price_cents: best.price_cents,
    offer: { offer_id: best.id, name: best.name, list_price_cents: target.price_cents },
  };
}
