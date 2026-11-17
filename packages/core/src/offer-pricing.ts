import {
  isBelowListPrice,
  type BusinessDate,
  type Cents,
  type MenuItem,
  type MenuItemVariant,
  type Offer,
  type OfferItem,
  type OfferKind,
  type OfferSnapshot,
  type OrderType,
  type Weekday,
} from '@fluvo/schemas';
import { weekdayOf } from './opening-hours-rule.js';

// Tagespreis-Angebote (ADR 0065 Punkt 2 und 3): welches Angebot an einem Geschaeftstag fuer eine Variante gilt. Rein
// und deterministisch; was nicht eindeutig gepflegt ist, wirkt nicht, denn ein geratener Preis landet auf dem Beleg.

type OfferEntry = Pick<OfferItem, 'item_id' | 'size_id' | 'role' | 'archived_at'>;

// Nur die Art Tagespreis passt hinein; eine spaetere andere Art laesst sich gar nicht erst uebergeben.
export type DailyPriceOffer = Pick<
  Offer,
  | 'id'
  | 'name'
  | 'price_cents'
  | 'weekdays'
  | 'order_types'
  | 'active'
  | 'category_id'
  | 'size_id'
  | 'archived_at'
> & { readonly kind: Extract<OfferKind, 'daily_price'>; readonly items: readonly OfferEntry[] };

// Die Variante, wie die Rechnung sie aus der Karte liest. `size_id` ist die Kategorie-Groesse der Variante, leer bei
// einem Einheitspreis — dieselbe Bedeutung wie die Groesse an einem Angebotseintrag.
export type OfferTarget = Pick<MenuItemVariant, 'item_id' | 'price_cents'> &
  Pick<MenuItem, 'category_id'> &
  Pick<OfferItem, 'size_id'>;

export type DailyPrice =
  | { readonly kind: 'none' }
  | { readonly kind: 'offer'; readonly unit_price_cents: Cents; readonly offer: OfferSnapshot };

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
    isBelowListPrice(offer.price_cents, target.price_cents) &&
    selects(offer, target)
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
  on: { readonly business_date: BusinessDate; readonly order_type: OrderType },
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
