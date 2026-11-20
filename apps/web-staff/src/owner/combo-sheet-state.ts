import type { OwnerCombo, OwnerCombosResponse } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import { inclKey, partHeadKey, toppingKey } from './combo-check';
import type { ComboForm, ComboPart } from './combo-form';
import type { PickMenu } from './offer-menu';
import { fieldFocus, itemErrorKey, itemSizeKey, unexcludeKey, unpickKey } from './offer-sheet-text';
import type { RequestFocus } from './offers-page-hooks';
import type { ComboToppings, ToppingsState } from './use-combo-toppings';
import type { Wait } from './use-offer-send';
import type { ListReloadOutcome } from './use-offers-load';

// Zustand und Texte des Blatts „Kombi“, die Hook, Speichern und Ansicht teilen.

export const COMBO_GONE = 'Die Kombi gibt es nicht mehr. Die Liste ist neu geladen.';
export const COMBO_UNCLEAR_CREATE =
  'Keine sichere Antwort vom Server. Unverändert noch einmal anlegen ist gefahrlos. Vor einer Änderung bitte in der Liste prüfen, ob die Kombi schon angelegt ist.';
export const COMBO_CHANGED_AFTER_UNCLEAR =
  'Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam. Bitte erst in der Liste prüfen, ob die Kombi schon da ist. Dann noch einmal „Anlegen“.';
export const COMBO_REALIGN =
  'Keine sichere Antwort vom Server. Der Stand ist neu geladen, die Änderung steht noch nicht darin. Bitte prüfen und noch einmal speichern.';
export const NOT_LISTED = 'Die Kombi steht nicht in der Liste. Bitte noch einmal speichern.';
export const UNCLEAR_KEY = 'combo-unclear';
export const REALIGN_KEY = 'combo-realign';

export interface ComboSheet {
  readonly token: number;
  readonly trigger: string;
  // Womit verglichen wird; `null`: neue Kombi.
  readonly base: OwnerCombo | null;
  readonly form: ComboForm;
  readonly ask: boolean;
  readonly askError: string | null;
  // Das Anlegen bekam keine sichere Antwort.
  readonly unclear: boolean;
  // Das Ändern bekam keine sichere Antwort; der Stand ist neu geladen.
  readonly realign: boolean;
  // Die geänderte Eingabe, zu der nach einem unklaren Anlegen schon gewarnt wurde.
  readonly warnedInput: string | null;
}

export type ComboReload = () => Promise<ListReloadOutcome<OwnerCombosResponse>>;

export interface ComboEditingInputs {
  readonly api: OwnerOffersApi;
  readonly wait: Wait;
  readonly menu: PickMenu | null;
  readonly loadMenu: () => Promise<PickMenu | null>;
  readonly toppings: ComboToppings;
  readonly reload: ComboReload;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly onSessionExpired: () => void;
  readonly onOpen: () => void;
  readonly onClosed: () => void;
  // Bleibender Hinweis über der Liste der Kombis; `null`: keiner.
  readonly setPageNote: (text: string | null) => void;
  // Schaltet gerade ein Angebot oder eine Kombi? Dann wartet Speichern bzw. Entfernen.
  readonly isToggling: () => boolean;
}

// Nummer und Name eines Gerichts: aus der Karte, sonst aus der gespeicherten Kombi.
export function comboDishFinder(menu: PickMenu | null, combo: OwnerCombo | null) {
  return (itemId: string): { readonly number: string | null; readonly name: string } => {
    const item = menu?.byId.get(itemId) ?? menu?.named.get(itemId);
    if (item !== undefined) return item;
    for (const component of combo?.components ?? []) {
      const entry = component.entries.find((e) => e.item.id === itemId);
      if (entry !== undefined) return { number: entry.item.item_number, name: entry.item.name };
    }
    return { number: null, name: 'Gericht' };
  };
}

// Wohin „Zur Stelle“ führt: das erste Feld mit Fehler im Bestandteil, der Reihe nach die Ziele, die dastehen können.
export function partFocus(
  part: ComboPart,
  index: number,
  menu: PickMenu | null,
  toppings: ToppingsState,
): string[] {
  const { pick } = part;
  const order = ['mode', 'category', 'size', 'items'] as const;
  const field = order.find((key) => pick.errors.fields[key] !== undefined);
  if (field !== undefined) return [fieldFocus(field, pick, menu)];
  const [itemId] = Object.keys(pick.errors.items);
  if (itemId !== undefined) {
    return [itemSizeKey(itemId), unexcludeKey(itemId), unpickKey(itemId), itemErrorKey(itemId)];
  }
  if (part.toppingsError !== null) {
    const first = toppings.kind === 'ready' ? toppings.toppings[0] : undefined;
    return [...(first === undefined ? [] : [toppingKey(index, first.key)]), inclKey(index, 'less')];
  }
  return [partHeadKey(index)];
}
