import type { MenuMaintenance, OrderingMenu, OrderingMenuVariant } from '@fluvo/schemas';

// Die Karte, aus der das Blatt „Angebot“ Gerichte wählt: dieselben Lesewege wie die Seite „Speisekarte“ (`GET /menu`
// und die Pflege-Lesung, Regel 9), zusammengeführt zu Kategorien mit ihren Größen und Gerichten mit den Größen, für die
// sie einen Preis haben. Gesucht wird hier im Gerät über die geladene Karte; gerechnet wird nichts.

export interface PickSize {
  readonly id: string;
  readonly name: string;
}

export interface PickCategory {
  readonly id: string;
  readonly name: string;
  // Reihenfolge der Kategorie; leer: Die Gerichte haben einen Einheitspreis.
  readonly sizes: readonly PickSize[];
}

export interface PickItem {
  readonly id: string;
  readonly number: string | null;
  readonly name: string;
  readonly categoryId: string;
  // Nur die Größen der Kategorie, für die das Gericht einen Preis hat.
  readonly sizes: readonly PickSize[];
  // Für die Anzeige „Karte …“ neben dem Gericht.
  readonly variants: readonly OrderingMenuVariant[];
}

export interface PickMenu {
  readonly categories: readonly PickCategory[];
  readonly items: readonly PickItem[];
  // Dieselben Gerichte nach ID: Zeilen und Prüfungen suchen nicht je Gericht die ganze Karte ab.
  readonly byId: ReadonlyMap<string, PickItem>;
  // Nummer und Name jedes Gerichts, das in dieser Sitzung auf einer geladenen Karte stand: Fehlt ein gewähltes Gericht
  // nach dem Neuladen, nennt das Blatt es weiter beim Namen.
  readonly named: ReadonlyMap<string, Named>;
}

// Viele Treffer stehen nicht alle da; der Hinweis bittet ums Eingrenzen.
export const MAX_HITS = 30;

export function pickMenuOf(
  menu: OrderingMenu,
  maintenance: MenuMaintenance,
  previous: PickMenu | null = null,
): PickMenu {
  const categories = maintenance.categories.map((category) => ({
    id: category.id,
    name: category.name,
    sizes: (category.sizes ?? []).map((size) => ({ id: size.id, name: size.name })),
  }));
  const sizeOfVariant = new Map(
    maintenance.items.flatMap((item) =>
      (item.sizes ?? []).map((size) => [size.variant_id, size.size_id] as const),
    ),
  );
  const items = menu.categories.flatMap((category) => {
    const own = categories.find((c) => c.id === category.id)?.sizes ?? [];
    return category.items.map((item) => {
      const priced = new Set(item.variants.map((variant) => sizeOfVariant.get(variant.id)));
      return {
        id: item.id,
        number: item.item_number,
        name: item.name,
        categoryId: category.id,
        sizes: own.filter((size) => priced.has(size.id)),
        variants: item.variants,
      };
    });
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  const named = new Map<string, Named>([...(previous?.named ?? []), ...byId]);
  return { categories, items, byId, named };
}

export interface Named {
  readonly number: string | null;
  readonly name: string;
}

// „Nr. 26 · Pizza Quattro Formaggi“, ohne Nummer nur der Name.
export function dishLabel(dish: Named): string {
  return dish.number === null ? dish.name : `Nr. ${dish.number} · ${dish.name}`;
}

// Kurz für Ansagen: „Nr. 26“, ohne Nummer der Name.
export function dishShort(dish: Named): string {
  return dish.number === null ? dish.name : `Nr. ${dish.number}`;
}

// Einmal angelegt: `localeCompare` mit Optionen baut je Vergleich einen eigenen Collator.
const NUMBER_ORDER = new Intl.Collator('de-DE', { numeric: true });
const NAME_ORDER = new Intl.Collator('de-DE');

// Mit Nummer zuerst, nach Nummer wie auf der Karte („2“ vor „10“), dann nach Name.
export function byNumber(a: Named, b: Named): number {
  if (a.number !== null && b.number !== null) return NUMBER_ORDER.compare(a.number, b.number);
  if (a.number !== null || b.number !== null) return a.number === null ? 1 : -1;
  return NAME_ORDER.compare(a.name, b.name);
}

// Wie die Suche der Speisekarte: Teil des Namens oder genau die Nummer, ohne Groß und klein.
export function matchesQuery(dish: Named, query: string): boolean {
  const text = query.trim().toLocaleLowerCase('de-DE');
  if (text === '') return true;
  return (
    dish.name.toLocaleLowerCase('de-DE').includes(text) ||
    dish.number?.toLocaleLowerCase('de-DE') === text
  );
}
