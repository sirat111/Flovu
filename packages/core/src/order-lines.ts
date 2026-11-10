import { sql, type Tx } from '@fluvo/db';
import {
  RemovalSnapshotSchema,
  TaxRateSchema,
  type CreateOrderItem,
  type OrderLinesError,
  type RejectedGoods,
} from '@fluvo/schemas';
import {
  type OrderLineInput,
  type OrderLineOption,
  type OrderLineRemoval,
} from './order-pricing.js';
import { TENANT } from './sql-helpers.js';

// Loest Positionen, Extras und weggelassene Zutaten gegen die Karte auf, gemeinsam fuer `createOrder` und
// `amendOrder`. Ein fehlender Aufpreissatz fuer die gewaehlte Groesse ist `price_missing`, nie ein stilles
// 0 EUR.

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
     where o.item_id = ${itemId} and o.archived_at is null and o.id in ${optionIds}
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

export type OrderLinesResult =
  | { readonly ok: true; readonly lines: readonly OrderLineInput[] }
  // Mit Stelle (0-basiert) der ersten abgelehnten Position, damit die Annahme sie markieren kann.
  | RejectedGoods;

export async function resolveOrderLines(
  tx: Tx,
  items: readonly CreateOrderItem[],
): Promise<OrderLinesResult> {
  // Ueber `v.item_id` gebunden: eine Variante eines anderen Artikels ist wie unbekannt. Fremde IDs sind
  // per RLS unsichtbar, also ebenfalls `not_found`.
  const lines: OrderLineInput[] = [];
  for (const [index, position] of items.entries()) {
    const res = await tx.execute<MenuLineRow>(sql`
      select i.name as item_name, i.item_number, i.tax_rate, i.available, i.archived_at,
             coalesce(s.name, v.name) as variant_name, v.price_cents
        from menu_item_variants v
        join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
        left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
       where v.id = ${position.variant_id} and v.item_id = ${position.item_id}
         -- Ein entfernter Preis und eine entfernte Groesse sind wie unbekannt (ADR 0054).
         and v.archived_at is null and (v.size_id is null or s.archived_at is null)
    `);
    const row = res.rows[0];
    if (row === undefined || row.archived_at !== null) {
      return { ok: false, error: 'not_found', item_index: index };
    }
    if (!row.available) return { ok: false, error: 'item_unavailable', item_index: index };
    // Die Spalte traegt einen CHECK auf die Literal-Werte; ein anderer Wert waere eine DB-Invariante.
    const taxRate = TaxRateSchema.safeParse(row.tax_rate);
    if (!taxRate.success) throw new Error('resolveOrderLines: unbekannter Steuersatz an der Karte');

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

    lines.push({
      item_name: row.item_name,
      item_number: row.item_number,
      variant_name: row.variant_name,
      quantity: position.quantity,
      unit_price_cents: Number(row.price_cents),
      tax_rate: taxRate.data,
      // exactOptionalPropertyTypes: `options` nur setzen, wenn es Extras gibt (nie `undefined` zuweisen).
      ...(options !== undefined ? { options } : {}),
      ...(removals !== undefined ? { removals } : {}),
    });
  }
  return { ok: true, lines };
}
