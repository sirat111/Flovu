import { sql, type Tx } from '@fluvo/db';
import {
  ChoiceSnapshotSchema,
  RemovalSnapshotSchema,
  TaxRateSchema,
  type ChoiceSnapshot,
  type CreateOrderItem,
  type OrderLinesError,
  type RejectedGoods,
} from '@fluvo/schemas';
import { dailyPriceFor, type OfferPricing, type OfferTarget } from './offer-pricing.js';
import {
  compareOptions,
  type OrderLineInput,
  type OrderLineOption,
  type OrderLineRemoval,
} from './order-pricing.js';
import { TENANT } from './sql-helpers.js';

// Loest Positionen, Extras und weggelassene Zutaten gegen die Karte auf, gemeinsam fuer `createOrder` und
// `amendOrder`. Ein fehlender Aufpreissatz fuer die gewaehlte Groesse ist `price_missing`, nie ein stilles
// 0 EUR. Ein geltender Tagespreis ersetzt den Kartenpreis der Variante; Wahl, Extras und Ausgleich rechnen darauf
// (ADR 0065 Punkt 3).

// Die Ablehnungen kommen aus dem Schema der Rechnung (eine Definition).
export type { OrderLinesError };

// Type-Aliase statt interface, damit der Constraint Record<string, unknown> von execute<…> passt.
type MenuLineRow = {
  item_name: string;
  item_number: string | null;
  tax_rate: string;
  available: boolean;
  archived_at: Date | null;
  variant_name: string;
  price_cents: string | number;
  category_id: string;
  size_id: string | null;
};
type OptionLineRow = {
  id: string;
  name: string;
  sort_order: string | number;
  surcharge_cents: string | number | null;
};

// Weniger Treffer als angefragt heisst: mindestens eine Option ist unbekannt, fremd, gehoert zu einem
// anderen Artikel oder ist archiviert → `not_found`.
async function resolveLineOptions(
  tx: Tx,
  itemId: string,
  variantId: string,
  optionIds: readonly string[],
): Promise<
  | { readonly ok: true; readonly options: readonly OrderLineOption[] }
  | { readonly ok: false; readonly error: OrderLinesError }
> {
  const res = await tx.execute<OptionLineRow>(sql`
    select o.id as id, o.name as name, o.sort_order as sort_order, p.surcharge_cents as surcharge_cents
      from menu_options o
      left join menu_option_variant_prices p
        on p.tenant_id = o.tenant_id and p.item_id = o.item_id
       and p.option_id = o.id and p.variant_id = ${variantId}
     where o.tenant_id = ${TENANT} and o.item_id = ${itemId} and o.archived_at is null
       and o.id in ${optionIds}
     order by o.sort_order, o.name, o.id
  `);
  // Der Treffer-Vergleich ist nur korrekt, weil das Eingabeschema Duplikate in `option_ids` ausschliesst
  // und der Unique `(tenant_id, option_id, variant_id)` je Option hoechstens einen Preissatz zulaesst.
  if (res.rows.length !== optionIds.length) return { ok: false, error: 'not_found' };
  const options: OrderLineOption[] = [];
  for (const row of res.rows) {
    if (row.surcharge_cents === null) return { ok: false, error: 'price_missing' };
    options.push({
      id: row.id,
      name: row.name,
      surcharge_cents: Number(row.surcharge_cents),
      sort_order: Number(row.sort_order),
    });
  }
  return { ok: true, options };
}

type ChoiceGroupRow = { id: string; item_id: string; name: string; sort_order: string | number };
type ChoiceLineRow = {
  id: string;
  group_id: string;
  name: string;
  surcharge_cents: string | number;
};

// Pflicht-Auswahl (ADR 0055): je aktiver Wahlgruppe des Gerichts genau eine aktive Option. Weniger Treffer als
// angefragt heisst: unbekannt, fremd (per RLS unsichtbar), entfernt, in einer entfernten Gruppe oder von einem anderen
// Gericht → `not_found`. Ebenso eine Option, die die Karte als kaputt gepflegt auslaesst (wie eine Zutat): Der
// eingefrorene Beleg liesse sich sonst nicht mehr lesen. Die Wahl steht in der Reihenfolge der Gruppen, wie die Karte
// sie zeigt. `groups`: die aktiven Gruppen dieses Gerichts, einmal je Bestellung gelesen.
async function resolveLineChoices(
  tx: Tx,
  groups: readonly ChoiceGroupRow[],
  itemId: string,
  choiceIds: readonly string[],
): Promise<
  | { readonly ok: true; readonly choices: readonly ChoiceSnapshot[] }
  | { readonly ok: false; readonly error: OrderLinesError }
> {
  let picked: readonly ChoiceLineRow[] = [];
  if (choiceIds.length > 0) {
    const res = await tx.execute<ChoiceLineRow>(sql`
      select c.id, c.group_id, c.name, c.surcharge_cents
        from menu_item_choices c
        join menu_item_choice_groups g
          on g.tenant_id = c.tenant_id and g.item_id = c.item_id and g.id = c.group_id
       where c.tenant_id = ${TENANT} and c.item_id = ${itemId}
         and c.archived_at is null and g.archived_at is null and c.id in ${choiceIds}
    `);
    picked = res.rows;
  }
  // Der Treffer-Vergleich ist nur korrekt, weil das Eingabeschema Duplikate ausschliesst.
  if (picked.length !== choiceIds.length) return { ok: false, error: 'not_found' };
  const byGroup = new Map<string, ChoiceLineRow>();
  for (const row of picked) {
    if (byGroup.has(row.group_id)) return { ok: false, error: 'choice_conflict' };
    byGroup.set(row.group_id, row);
  }
  const ordered = groups
    .map((g) => ({ id: g.id, name: g.name, sort_order: Number(g.sort_order) }))
    .sort(compareOptions);
  const choices: ChoiceSnapshot[] = [];
  for (const group of ordered) {
    const row = byGroup.get(group.id);
    if (row === undefined) return { ok: false, error: 'choice_missing' };
    const frozen = ChoiceSnapshotSchema.safeParse({
      group: group.name,
      name: row.name,
      surcharge_cents: Number(row.surcharge_cents),
    });
    if (!frozen.success) return { ok: false, error: 'not_found' };
    choices.push(frozen.data);
  }
  return { ok: true, choices };
}

type IngredientLineRow = {
  id: string;
  name: string;
  sort_order: string | number;
  credit_cents: string | number;
};

// Weniger Treffer als angefragt heisst: Mindestens eine Zutat ist unbekannt, fremd (per RLS unsichtbar), gehoert
// zu einem anderen Gericht oder ist archiviert. Eine Zutat, die die Karte als kaputt gepflegt auslaesst, gilt
// ebenso wenig: Der eingefrorene Beleg liesse sich sonst nicht mehr lesen.
async function resolveLineRemovals(
  tx: Tx,
  itemId: string,
  ingredientIds: readonly string[],
): Promise<readonly OrderLineRemoval[] | null> {
  const res = await tx.execute<IngredientLineRow>(sql`
    select g.id, g.name, g.sort_order, g.credit_cents
      from menu_item_ingredients g
     where g.tenant_id = ${TENANT} and g.item_id = ${itemId} and g.archived_at is null
       and g.id in ${ingredientIds}
  `);
  // Der Treffer-Vergleich ist nur korrekt, weil das Eingabeschema Duplikate ausschliesst.
  if (res.rows.length !== ingredientIds.length) return null;
  const removals: OrderLineRemoval[] = [];
  for (const row of res.rows) {
    const frozen = RemovalSnapshotSchema.safeParse({
      name: row.name,
      credit_cents: Number(row.credit_cents),
    });
    if (!frozen.success) return null;
    removals.push({ ...frozen.data, id: row.id, sort_order: Number(row.sort_order) });
  }
  return removals;
}

// Eine Zeile aus der Karte traegt immer, wonach ein Angebot sie auswaehlt; nur so kann eine Kombi sie nehmen.
export interface ResolvedOrderLine extends OrderLineInput {
  readonly target: OfferTarget;
}

export type OrderLinesResult =
  | { readonly ok: true; readonly lines: readonly ResolvedOrderLine[] }
  // Mit Stelle (0-basiert) der ersten abgelehnten Position, damit die Annahme sie markieren kann.
  | RejectedGoods;

export async function resolveOrderLines(
  tx: Tx,
  items: readonly CreateOrderItem[],
  pricing: OfferPricing,
): Promise<OrderLinesResult> {
  // Ueber `v.item_id` gebunden: eine Variante eines anderen Artikels ist wie unbekannt. Fremde IDs sind
  // per RLS unsichtbar und zusaetzlich ueber den Tenant-Filter ausgeschlossen, also ebenfalls `not_found`.
  const lines: ResolvedOrderLine[] = [];
  // Die aktiven Wahlgruppen aller Gerichte einmal je Bestellung, nicht je Position (ADR 0055).
  const itemIds = [...new Set(items.map((position) => position.item_id))];
  const groupRows =
    itemIds.length === 0
      ? []
      : (
          await tx.execute<ChoiceGroupRow>(sql`
            select id, item_id, name, sort_order from menu_item_choice_groups
             where tenant_id = ${TENANT} and archived_at is null and item_id in ${itemIds}
          `)
        ).rows;
  for (const [index, position] of items.entries()) {
    const res = await tx.execute<MenuLineRow>(sql`
      select i.name as item_name, i.item_number, i.tax_rate, i.available, i.archived_at,
             coalesce(s.name, v.name) as variant_name, v.price_cents, i.category_id, v.size_id
        from menu_item_variants v
        join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
        left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
       where v.tenant_id = ${TENANT} and v.id = ${position.variant_id} and v.item_id = ${position.item_id}
         -- Ein entfernter Preis, eine entfernte Groesse und eine Groesse einer anderen Kategorie sind wie unbekannt
         -- (ADR 0054 und Nachtrag).
         and v.archived_at is null
         and (v.size_id is null or (s.archived_at is null and s.category_id = i.category_id))
    `);
    const row = res.rows[0];
    if (row === undefined || row.archived_at !== null) {
      return { ok: false, error: 'not_found', item_index: index };
    }
    if (!row.available) return { ok: false, error: 'item_unavailable', item_index: index };
    // Die Spalte traegt einen CHECK auf die Literal-Werte; ein anderer Wert waere eine DB-Invariante.
    const taxRate = TaxRateSchema.safeParse(row.tax_rate);
    if (!taxRate.success) throw new Error('resolveOrderLines: unbekannter Steuersatz an der Karte');

    // Die Wahl vor den Extras: Ohne sie ist die Position nicht bestimmt (ADR 0055).
    const chosen = await resolveLineChoices(
      tx,
      groupRows.filter((group) => group.item_id === position.item_id),
      position.item_id,
      position.choice_ids ?? [],
    );
    if (!chosen.ok) return { ok: false, error: chosen.error, item_index: index };

    let options: readonly OrderLineOption[] | undefined;
    if (position.option_ids !== undefined && position.option_ids.length > 0) {
      const resolved = await resolveLineOptions(
        tx,
        position.item_id,
        position.variant_id,
        position.option_ids,
      );
      if (!resolved.ok) return { ok: false, error: resolved.error, item_index: index };
      options = resolved.options;
    }

    let removals: readonly OrderLineRemoval[] | undefined;
    if (
      position.removed_ingredient_ids !== undefined &&
      position.removed_ingredient_ids.length > 0
    ) {
      const resolved = await resolveLineRemovals(
        tx,
        position.item_id,
        position.removed_ingredient_ids,
      );
      if (resolved === null) return { ok: false, error: 'not_found', item_index: index };
      removals = resolved;
    }

    const listPriceCents = Number(row.price_cents);
    const target: OfferTarget = {
      item_id: position.item_id,
      category_id: row.category_id,
      size_id: row.size_id,
      price_cents: listPriceCents,
    };
    const daily = dailyPriceFor(target, pricing);

    lines.push({
      item_name: row.item_name,
      item_number: row.item_number,
      variant_name: row.variant_name,
      quantity: position.quantity,
      unit_price_cents: daily.kind === 'offer' ? daily.unit_price_cents : listPriceCents,
      tax_rate: taxRate.data,
      // exactOptionalPropertyTypes: `options` nur setzen, wenn es Extras gibt (nie `undefined` zuweisen).
      ...(chosen.choices.length > 0 ? { choices: chosen.choices } : {}),
      ...(options !== undefined ? { options } : {}),
      ...(removals !== undefined ? { removals } : {}),
      ...(daily.kind === 'offer' ? { offer: daily.offer } : {}),
      target,
    });
  }
  return { ok: true, lines };
}
