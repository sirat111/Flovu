import type { OrderingMenu, OrderingMenuItem } from '@fluvo/schemas';

// Was die Seite „Speisekarte“ und ihre Hooks gemeinsam brauchen; eigene Datei, damit kein Hook die Seite importiert.

export type MenuState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly menu: OrderingMenu; readonly loadedAt: Date };

export const GONE = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
// Die Überschrift der Seite: Fokusziel, wenn das Ziel eines Blatts verschwunden ist.
export const PAGE_TITLE_KEY = 'page-title';
export const CATEGORIES_KEY = 'categories';

export interface SizesOf {
  readonly id: string;
  readonly name: string;
}

// Blatt „Preis eintragen“ eines abgenommenen Gerichts; `formId` unterscheidet ein später geöffnetes vom gesendeten.
export interface PriceSheet {
  readonly itemId: string;
  readonly name: string;
  readonly formId: string;
  // Ein eigener Teilerfolg hat schon einen Preis gespeichert: Dann schließt der Preis das Blatt nicht.
  readonly selfPriced?: boolean;
}

// Wohin der Fokus nach dem nächsten Zeichnen soll. `untilLoad`: Das Ziel entsteht erst mit der nächsten Lesung (ein
// neues Gericht, das Abgenommene); bis dahin bleibt der Wunsch stehen, danach verfällt er.
export interface PendingFocus {
  readonly key: string;
  readonly untilLoad: boolean;
}

export function allItems(menu: OrderingMenu): readonly OrderingMenuItem[] {
  return menu.categories.flatMap((category) => category.items);
}
