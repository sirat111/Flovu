import type { MouseEvent } from 'react';
import type { OwnerOffer } from '@fluvo/schemas';
import type { OfferForm } from './offer-form';
import { dishLabel, MAX_HITS, type PickMenu } from './offer-menu';
import type { RequestFocus } from './offers-page-hooks';

// Was die Teile des Blatts „Angebot“ gemeinsam brauchen.

export interface Dish {
  readonly number: string | null;
  readonly name: string;
}

export interface SheetControls {
  // Präfix der IDs im Blatt.
  readonly ids: string;
  // Tipp-Schutz des Blatts.
  readonly counts: (event: MouseEvent) => boolean;
  readonly say: (text: string) => void;
  // Nummer der letzten Ansage: Wer verzögert spricht, erkennt daran, ob inzwischen etwas anderes angesagt wurde.
  readonly lastSaidId: () => number;
  readonly requestFocus: RequestFocus;
  // Ändert das Formular; `false`: gerade gesperrt (der Grund ist angesagt), nichts geändert.
  readonly edit: (change: (form: OfferForm) => OfferForm) => boolean;
  // Solange für das Blatt gesendet wird: der Grund, warum sich nichts ändern lässt.
  readonly lockedWhy: string | null;
  // Nummer und Name eines Gerichts: aus der Karte, sonst aus dem gespeicherten Angebot.
  readonly dishOf: (itemId: string) => Dish;
}

// Nummer und Name, soweit Karte oder Angebot das Gericht kennen; `null`: unbekannt.
function knownDish(menu: PickMenu | null, base: OwnerOffer | null) {
  return (itemId: string): Dish | null => {
    const item = menu?.byId.get(itemId) ?? menu?.named.get(itemId);
    if (item !== undefined) return item;
    const entry = base?.entries.find((e) => e.item.id === itemId);
    return entry === undefined ? null : { number: entry.item.item_number, name: entry.item.name };
  };
}

export function dishFinder(menu: PickMenu | null, base: OwnerOffer | null) {
  const known = knownDish(menu, base);
  return (itemId: string): Dish => known(itemId) ?? { number: null, name: 'Gericht' };
}

export function labelFinder(menu: PickMenu | null, base: OwnerOffer | null) {
  const dishOf = dishFinder(menu, base);
  return (itemId: string) => dishLabel(dishOf(itemId));
}

export function knownLabelFinder(menu: PickMenu | null, base: OwnerOffer | null) {
  const known = knownDish(menu, base);
  return (itemId: string) => {
    const dish = known(itemId);
    return dish === null ? null : dishLabel(dish);
  };
}

// Nach einer Handlung an einem Treffer: der nächste angezeigte Treffer, der noch einen Knopf hat, sonst das Suchfeld.
// Nur angezeigte: Hinter der Grenze steht kein Knopf, der Fokus ginge ins Leere.
export function nextHitKey(
  hits: readonly { readonly id: string }[],
  actedId: string,
  hasButton: (id: string) => boolean,
  searchKey: string,
): string {
  const shown = hits.slice(0, MAX_HITS);
  const at = shown.findIndex((hit) => hit.id === actedId);
  const next = shown.slice(at + 1).find((hit) => hasButton(hit.id));
  return next === undefined ? searchKey : `hit-${next.id}`;
}

// Nach dem Herausnehmen einer Zeile: die nächste, sonst die vorige, sonst die Überschrift der Gruppe — Ziele, die auch
// ohne geladene Karte dastehen.
export function neighbourKeys(
  ids: readonly string[],
  actedId: string,
  keyOf: (id: string) => string,
  headKey: string,
): string[] {
  const at = ids.indexOf(actedId);
  const next = ids[at + 1];
  const previous = at > 0 ? ids[at - 1] : undefined;
  return [
    ...(next === undefined ? [] : [keyOf(next)]),
    ...(previous === undefined ? [] : [keyOf(previous)]),
    headKey,
  ];
}
