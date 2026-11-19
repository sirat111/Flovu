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
} from '@fluvo/schemas';
import { weekdayOf } from './opening-hours-rule.js';

// Tagespreis-Angebote (ADR 0065 Punkt 2 und 3): welches Angebot an einem Geschaeftstag fuer eine Variante gilt. Rein
// und deterministisch; was nicht eindeutig gepflegt ist, wirkt nicht, denn ein geratener Preis landet auf dem Beleg.

// Die Form des gelesenen Angebots kommt aus dem Schema (eine Definition).
export type { DailyPriceOffer };
type OfferEntry = DailyPriceOffer['items'][number];

// Welche Gerichte ein Angebot meint (Kategorie + Groesse mit Ausnahmen, oder einzelne Gerichte). Dieselbe Form waehlt
// auch die Gerichte eines Kombi-Bestandteils aus (ADR 0065, Nachtrag 2026-11-19).
export type OfferSelection = Pick<DailyPriceOffer, 'category_id' | 'size_id' | 'items'>;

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
// Kartenpreis. `is_holiday`: ob der Geschaeftstag aus `on` ein eingetragener Feiertag des Restaurants ist (ADR 0065,
// Variante B); Pflicht, damit kein Aufrufer die Feiertage still uebergeht.
export type OfferPricing = {
  readonly offers: readonly DailyPriceOffer[];
  readonly is_holiday: boolean;
  readonly on: OfferDay;
};

// Was die Rechnung aus der Datenbank fuer einen Geschaeftstag liest: die Angebote und ob der Tag ein Feiertag ist.
export type OffersOnDay = Pick<OfferPricing, 'offers' | 'is_holiday'>;

// Ein Geschaeftstag mit seinem Feiertags-Eintrag, wie ihn auch die Inhaber-Seite fuer „gilt heute“ braucht.
export type OfferDate = {
  readonly business_date: BusinessDate;
  readonly is_holiday: boolean;
};

// Ein Eintrag ohne Groesse gilt fuer jede Variante des Gerichts, einer mit Groesse nur fuer diese Kategorie-Groesse.
function entryCovers(entry: OfferEntry, target: OfferTarget): boolean {
  if (entry.archived_at !== null || entry.item_id !== target.item_id) return false;
  return entry.size_id === null || entry.size_id === target.size_id;
}

export function selectionCovers(offer: OfferSelection, target: OfferTarget): boolean {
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
  if (!selectionCovers(offer, target)) return 'not_selected';
  return isBelowListPrice(offer.price_cents, target.price_cents) ? 'cheaper' : 'not_cheaper';
}

// Ob ein Angebot an einem Geschaeftstag gilt, nur nach dem Tag: an seinen Wochentagen oder, wenn es dafuer markiert
// ist, an einem eingetragenen Feiertag. Ein Feiertag kommt nur dazu; er schaltet kein Angebot seines Wochentags ab.
// Rechnung und „gilt heute“ der Inhaber-Seite fragen beide hier.
export function validOnDay(
  offer: Pick<DailyPriceOffer, 'weekdays' | 'holidays'>,
  day: OfferDate,
): boolean {
  return (
    offer.weekdays.includes(weekdayOf(day.business_date)) || (offer.holidays && day.is_holiday)
  );
}

export type OfferUnavailability = 'inactive' | 'not_valid_today' | 'wrong_order_type';

// Warum ein Angebot an einem Geschaeftstag fuer eine Bestellart nicht gilt, ohne Blick auf die Gerichte; `null`, wenn
// es gilt. Tagespreis und Kombi fragen beide hier, damit an/aus, Geltung und Bestellart nur einmal stehen.
export function offerUnavailability(
  offer: Pick<DailyPriceOffer, 'active' | 'archived_at' | 'weekdays' | 'holidays' | 'order_types'>,
  day: Pick<OfferPricing, 'on' | 'is_holiday'>,
): OfferUnavailability | null {
  if (!offer.active || offer.archived_at !== null) return 'inactive';
  if (!validOnDay(offer, { business_date: day.on.business_date, is_holiday: day.is_holiday })) {
    return 'not_valid_today';
  }
  if (!offer.order_types.includes(day.on.order_type)) return 'wrong_order_type';
  return null;
}

function applies(offer: DailyPriceOffer, target: OfferTarget, pricing: OfferPricing): boolean {
  return (
    offerUnavailability(offer, pricing) === null && offerEffectFor(offer, target) === 'cheaper'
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
export function dailyPriceFor(target: OfferTarget, pricing: OfferPricing): DailyPrice {
  const [best] = pricing.offers
    .filter((offer) => applies(offer, target, pricing))
    .sort(compareOffers);
  if (best === undefined) return { kind: 'none' };
  return {
    kind: 'offer',
    unit_price_cents: best.price_cents,
    offer: { offer_id: best.id, name: best.name, list_price_cents: target.price_cents },
  };
}
