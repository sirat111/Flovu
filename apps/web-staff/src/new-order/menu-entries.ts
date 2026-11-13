import type { OrderingMenu, OrderingMenuItem, OrderingMenuVariant } from '@fluvo/schemas';
import type { MenuState } from './MenuPanel';

// Nachschlagen in der geladenen Karte der Seite „Neue Bestellung“: Größen nach ID für die Zeilen des
// Zettels, Artikel nach ID für die Treffer der Suche.

export interface MenuEntry {
  readonly item: OrderingMenuItem;
  readonly variant: OrderingMenuVariant;
}

export function entriesByVariant(menu: OrderingMenu): ReadonlyMap<string, MenuEntry> {
  const entries = new Map<string, MenuEntry>();
  for (const category of menu.categories) {
    for (const item of category.items) {
      for (const variant of item.variants) entries.set(variant.id, { item, variant });
    }
  }
  return entries;
}

export const NO_ENTRIES: ReadonlyMap<string, MenuEntry> = new Map<string, MenuEntry>();

export interface ItemOnMenu {
  readonly item: OrderingMenuItem;
  readonly categoryId: string;
  readonly categoryName: string;
}

// Artikel der geladenen Karte nach ID: die Treffer der Suche tragen keine Größen.
export function itemsById(menu: OrderingMenu): ReadonlyMap<string, ItemOnMenu> {
  const items = new Map<string, ItemOnMenu>();
  for (const category of menu.categories) {
    for (const item of category.items) {
      items.set(item.id, { item, categoryId: category.id, categoryName: category.name });
    }
  }
  return items;
}

export const NO_ITEMS: ReadonlyMap<string, ItemOnMenu> = new Map<string, ItemOnMenu>();

// Stand eines Treffers ohne Größen aus der Karte.
export function hitStateText(menu: MenuState): string {
  if (menu.kind === 'ready') return 'nicht auf der geladenen Karte';
  if (menu.kind === 'loading') return 'Karte wird geladen';
  return 'Karte nicht geladen';
}
