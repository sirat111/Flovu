import { sql, type Tx } from '@fluvo/db';
import {
  fieldIssuesOf,
  OrderingMenuCategorySchema,
  OrderingMenuIngredientSchema,
  type FieldIssue,
  OrderingMenuItemSchema,
  OrderingMenuOptionSchema,
  type IncompleteMenuItem,
  type MenuItemSuggestion,
  type OrderingMenu,
  type OrderingMenuIngredient,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderingMenuVariant,
} from '@fluvo/schemas';
import { findMenuItemSuggestions } from './menu-item-suggestions.js';
import { compareOptions } from './order-pricing.js';
import { TENANT } from './sql-helpers.js';

// Vorschlaege fuer die Annahme: hoechstens zehn unter dem Eingabefeld. Gesucht wird mit der Obergrenze
// der Suche, damit nach dem Aussortieren (nicht auf der Karte) noch genug Treffer bleiben.
const SHOWN_SUGGESTIONS = 10;
const MAX_SUGGESTIONS = 50;

// Die Karte zum Bestellen fuer die Annahme: Kategorien → Artikel → Groessen → Extras mit Aufpreis je
// Groesse. Laeuft im `withTenant`-Kontext des Aufrufers; RLS liefert nur die eigene Karte, die Joins
// binden zusaetzlich an `tenant_id`.
//
// Die Karte zeigt eine Teilmenge dessen, was `resolveOrderLines` annimmt: archivierte Artikel und
// Extras fehlen; ein Artikel „aus" bleibt sichtbar (`available: false`), damit die Annahme ihn nennen
// kann; ein Extra ohne Aufpreis fuer eine Groesse fuehrt diese Groesse nicht (wie `price_missing`). Ein
// Eigenschaftstest prueft das gegen `resolveOrderLines`. Fehlgepflegte Eintraege (leerer Name,
// negativer Preis) laesst die Karte einzeln aus — `resolveOrderLines` nimmt sie heute noch an; das ist
// als Folgepunkt gefuehrt (Pruefregeln in der Datenbank bzw. dieselbe Pruefung beim Anlegen).
//
// Fehlpflege kippt die Karte nie: Kategorie, Extra, Zutat und Artikel werden einzeln gegen ihr Schema
// geprueft und fallen einzeln heraus, mit ID und Grund unter `incomplete`.
//
// Fuenf Abfragen fuer die ganze Karte, keine je Artikel.

// Feldpfad und Zod-Code einer Fehlpflege — nie der Wert.
export type MenuIssue = FieldIssue;

export interface ReadOrderingMenuOptions {
  // Fuers Log des Aufrufers: je ausgelassenem Eintrag die Feldpfade und Codes.
  readonly onInvalid?: (entry: IncompleteMenuItem, issues: readonly MenuIssue[]) => void;
}

type ItemRow = {
  id: string;
  item_number: string | null;
  name: string;
  available: boolean;
  category_id: string;
  category_name: string;
};
type VariantRow = { id: string; item_id: string; name: string; price_cents: string | number };
type OptionRow = { id: string; item_id: string; name: string; sort_order: string | number };
type IngredientRow = {
  id: string;
  item_id: string;
  name: string;
  sort_order: string | number;
  credit_cents: string | number;
};
type ChoiceGroupRow = { id: string; item_id: string; name: string; sort_order: string | number };
type ChoiceRow = {
  id: string;
  group_id: string;
  name: string;
  sort_order: string | number;
  surcharge_cents: string | number;
};
type PriceRow = { option_id: string; variant_id: string; surcharge_cents: string | number };

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group === undefined) groups.set(k, [row]);
    else group.push(row);
  }
  return groups;
}

export async function readOrderingMenu(
  tx: Tx,
  settings: ReadOrderingMenuOptions = {},
): Promise<OrderingMenu> {
  const items = await tx.execute<ItemRow>(sql`
    select i.id, i.item_number, i.name, i.available, c.id as category_id, c.name as category_name
      from menu_items i
      join menu_categories c on c.id = i.category_id and c.tenant_id = i.tenant_id
     where i.tenant_id = ${TENANT} and i.archived_at is null
     order by c.sort_order, c.id, i.sort_order, i.id
  `);
  const variants = await tx.execute<VariantRow>(sql`
    select v.id, v.item_id, coalesce(s.name, v.name) as name, v.price_cents
      from menu_item_variants v
      join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
      left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
     where v.tenant_id = ${TENANT} and i.archived_at is null and v.archived_at is null
       -- Nur eine nicht entfernte Groesse der eigenen Kategorie (ADR 0054 Nachtrag).
       and (v.size_id is null or (s.archived_at is null and s.category_id = i.category_id))
     order by coalesce(s.sort_order, v.sort_order), v.id
  `);
  const options = await tx.execute<OptionRow>(sql`
    select o.id, o.item_id, o.name, o.sort_order
      from menu_options o
      join menu_items i on i.id = o.item_id and i.tenant_id = o.tenant_id
     where o.tenant_id = ${TENANT} and o.archived_at is null and i.archived_at is null
  `);
  const prices = await tx.execute<PriceRow>(sql`
    select p.option_id, p.variant_id, p.surcharge_cents
      from menu_option_variant_prices p
      join menu_options o
        on o.id = p.option_id and o.item_id = p.item_id and o.tenant_id = p.tenant_id
      join menu_items i on i.id = p.item_id and i.tenant_id = p.tenant_id
     where p.tenant_id = ${TENANT} and o.archived_at is null and i.archived_at is null
  `);
  const ingredients = await tx.execute<IngredientRow>(sql`
    select g.id, g.item_id, g.name, g.sort_order, g.credit_cents
      from menu_item_ingredients g
      join menu_items i on i.id = g.item_id and i.tenant_id = g.tenant_id
     where g.tenant_id = ${TENANT} and g.archived_at is null and i.archived_at is null
  `);

  // Pflicht-Auswahl (ADR 0055): aktive Gruppen nicht entfernter Gerichte mit ihren aktiven Optionen.
  const choiceGroups = await tx.execute<ChoiceGroupRow>(sql`
    select g.id, g.item_id, g.name, g.sort_order
      from menu_item_choice_groups g
      join menu_items i on i.id = g.item_id and i.tenant_id = g.tenant_id
     where g.tenant_id = ${TENANT} and g.archived_at is null and i.archived_at is null
  `);
  const choices = await tx.execute<ChoiceRow>(sql`
    select c.id, c.group_id, c.name, c.sort_order, c.surcharge_cents
      from menu_item_choices c
      join menu_item_choice_groups g
        on g.id = c.group_id and g.item_id = c.item_id and g.tenant_id = c.tenant_id
      join menu_items i on i.id = c.item_id and i.tenant_id = c.tenant_id
     where c.tenant_id = ${TENANT} and c.archived_at is null and g.archived_at is null
       and i.archived_at is null
  `);

  const variantsByItem = groupBy(variants.rows, (v) => v.item_id);
  const groupsByItem = groupBy(choiceGroups.rows, (g) => g.item_id);
  const choicesByGroup = groupBy(choices.rows, (c) => c.group_id);
  const optionsByItem = groupBy(options.rows, (o) => o.item_id);
  const pricesByOption = groupBy(prices.rows, (p) => p.option_id);
  const ingredientsByItem = groupBy(ingredients.rows, (g) => g.item_id);

  const categories: { id: string; name: string; items: OrderingMenuItem[] }[] = [];
  const incomplete: IncompleteMenuItem[] = [];
  const leaveOut = (entry: IncompleteMenuItem, issues: readonly MenuIssue[] = []) => {
    incomplete.push(entry);
    if (issues.length > 0) settings.onInvalid?.(entry, issues);
  };
  // Je Kategorie einmal geprueft; die Pruefung braucht einen Artikel, den die Liste spaeter ersetzt.
  const categoryIssues = new Map<string, MenuIssue[]>();
  for (const row of items.rows) {
    if (!categoryIssues.has(row.category_id)) {
      const checked = OrderingMenuCategorySchema.pick({ id: true, name: true }).safeParse({
        id: row.category_id,
        name: row.category_name,
      });
      categoryIssues.set(row.category_id, checked.success ? [] : fieldIssuesOf(checked.error));
    }
    const brokenCategory = categoryIssues.get(row.category_id) ?? [];
    if (brokenCategory.length > 0) {
      leaveOut(
        { item_id: row.id, category_id: row.category_id, problem: 'invalid_category' },
        brokenCategory,
      );
      continue;
    }

    const sizes: OrderingMenuVariant[] = (variantsByItem.get(row.id) ?? []).map((v) => ({
      id: v.id,
      name: v.name,
      price_cents: Number(v.price_cents),
    }));
    if (sizes.length === 0) {
      leaveOut({ item_id: row.id, problem: 'no_size' });
      continue;
    }
    const sizeOrder = new Map(sizes.map((size, index) => [size.id, index]));
    const extras: OrderingMenuOption[] = [];
    for (const o of (optionsByItem.get(row.id) ?? [])
      .map((x) => ({ id: x.id, name: x.name, sort_order: Number(x.sort_order) }))
      .sort(compareOptions)) {
      const option = OrderingMenuOptionSchema.safeParse({
        id: o.id,
        name: o.name,
        surcharges: (pricesByOption.get(o.id) ?? [])
          .filter((p) => sizeOrder.has(p.variant_id))
          .sort((x, y) => (sizeOrder.get(x.variant_id) ?? 0) - (sizeOrder.get(y.variant_id) ?? 0))
          .map((p) => ({ variant_id: p.variant_id, surcharge_cents: Number(p.surcharge_cents) })),
      });
      // Ein kaputtes Extra nimmt nur sich selbst weg; der Artikel bleibt ohne dieses Extra bestellbar.
      if (!option.success) {
        leaveOut(
          { item_id: row.id, option_id: o.id, problem: 'invalid_option' },
          fieldIssuesOf(option.error),
        );
        continue;
      }
      extras.push(option.data);
    }
    const offeredIngredients: OrderingMenuIngredient[] = [];
    for (const g of (ingredientsByItem.get(row.id) ?? [])
      .map((x) => ({ ...x, sort_order: Number(x.sort_order) }))
      .sort(compareOptions)) {
      const ingredient = OrderingMenuIngredientSchema.safeParse({
        id: g.id,
        name: g.name,
        credit_cents: Number(g.credit_cents),
      });
      // Wie beim Extra: Eine kaputte Zutat nimmt nur sich selbst weg.
      if (!ingredient.success) {
        leaveOut(
          { item_id: row.id, ingredient_id: g.id, problem: 'invalid_ingredient' },
          fieldIssuesOf(ingredient.error),
        );
        continue;
      }
      offeredIngredients.push(ingredient.data);
    }
    // Eine Wahlgruppe ohne aktive Option nimmt das ganze Gericht weg: Die Pflicht-Auswahl liesse sich nicht treffen.
    const groups = (groupsByItem.get(row.id) ?? [])
      .map((g) => ({ id: g.id, name: g.name, sort_order: Number(g.sort_order) }))
      .sort(compareOptions)
      .map((g) => ({
        id: g.id,
        name: g.name,
        choices: (choicesByGroup.get(g.id) ?? [])
          .map((c) => ({ ...c, sort_order: Number(c.sort_order) }))
          .sort(compareOptions)
          .map((c) => ({ id: c.id, name: c.name, surcharge_cents: Number(c.surcharge_cents) })),
      }));
    if (groups.some((g) => g.choices.length === 0)) {
      leaveOut({ item_id: row.id, problem: 'no_choice' });
      continue;
    }
    // Eine kaputte Groesse nimmt bewusst den ganzen Artikel weg, nicht nur sich selbst: fehlte eine
    // Groesse still, waehlte die Annahme womoeglich eine andere und der erwartete Preis stimmte nicht.
    const item = OrderingMenuItemSchema.safeParse({
      id: row.id,
      item_number: row.item_number,
      name: row.name,
      available: row.available,
      variants: sizes,
      options: extras,
      ingredients: offeredIngredients,
      choice_groups: groups,
    });
    if (!item.success) {
      leaveOut({ item_id: row.id, problem: 'invalid_item' }, fieldIssuesOf(item.error));
      continue;
    }
    for (const option of item.data.options) {
      if (option.surcharges.length < sizes.length) {
        leaveOut({ item_id: row.id, option_id: option.id, problem: 'surcharge_missing' });
      }
    }
    // Die Zeilen kommen nach Kategorie sortiert; eine Kategorie ohne anbietbaren Artikel fehlt.
    const last = categories[categories.length - 1];
    if (last !== undefined && last.id === row.category_id) last.items.push(item.data);
    else categories.push({ id: row.category_id, name: row.category_name, items: [item.data] });
  }

  return { categories, incomplete };
}

// Artikelsuche fuer die Annahme: dieselben Treffer wie `findMenuItemSuggestions`, aber nur Artikel, die
// auf der Karte stehen — nie einer ohne Groesse oder mit verletzter Pflege, den die Annahme dann nicht
// bestellen koennte —, und mit „aus" aus der Karte. Jede Suche laedt dafuer die Karte (fuenf Abfragen
// plus die Suche); bewusst, weil die Suche gedrosselt ist und die Karte klein bleibt. Fehlgepflegte
// Artikel fehlen in der Suche ohne eigene Warnung; gewarnt wird ueber `GET /api/menu`, das die Annahme
// immer laedt. Name und Nummer kommen aus dem schon geprueften Kartenartikel, nicht aus dem Treffer —
// so kann eine Aenderung zwischen beiden Abfragen keine ungueltige Antwort erzeugen.
export async function searchOrderingMenu(
  tx: Tx,
  query: string,
): Promise<readonly MenuItemSuggestion[]> {
  const menu = await readOrderingMenu(tx);
  const onMenu = new Map(menu.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const)));
  const matches = await findMenuItemSuggestions(tx, query, MAX_SUGGESTIONS);
  const suggestions: MenuItemSuggestion[] = [];
  for (const match of matches) {
    const item = onMenu.get(match.item_id);
    if (item === undefined) continue;
    suggestions.push({
      item_id: item.id,
      name: item.name,
      item_number: item.item_number,
      available: item.available,
    });
    if (suggestions.length === SHOWN_SUGGESTIONS) break;
  }
  return suggestions;
}
