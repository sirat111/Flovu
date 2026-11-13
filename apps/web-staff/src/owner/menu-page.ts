import type { OrderingMenu } from '@fluvo/schemas';

// Was die Seite „Speisekarte“ und ihre Hooks gemeinsam brauchen; eigene Datei, damit kein Hook die Seite importiert.

export type MenuState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly menu: OrderingMenu; readonly loadedAt: Date };

export const GONE = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
// Die Überschrift der Seite: Fokusziel, wenn das Ziel eines Blatts verschwunden ist.
export const PAGE_TITLE_KEY = 'page-title';
