import { sql, type Tx } from '@fluvo/db';
import { TaxRateSchema, type CreateOrderItem } from '@fluvo/schemas';
import { type OrderLineInput, type OrderLineOption } from './order-pricing.js';

// Positions- und Extra-Aufloesung (AP-019/021, herausgeloest aus create-order.ts in AP-023 B2,
// Verhalten unveraendert): je Position Artikel + Variante laden, bepreiste Extras je gewaehlter Variante
// aufloesen, in `OrderLineInput` fuer das Einfrieren uebersetzen. Liest nur die Karte des eigenen
// Tenants (RLS; `fluvo_app` hat auf diese Tabellen nur SELECT). Von `createOrder` UND `amendOrder`
// genutzt. Die ABLEHNUNGSREIHENFOLGE bleibt: unbekannt/fremd/archiviert → `not_found`, „momentan aus"
// → `item_unavailable`, fehlender Aufpreissatz → `price_missing` (kein stilles 0 EUR, Q1). Keine
// Personendaten.

export type OrderLinesError = 'not_found' | 'item_unavailable' | 'price_missing';

// Type-Aliase (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist.
type MenuLineRow = {
  item_name: string;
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

// Loest die gewaehlten Extras EINER Position auf — in EINER Abfrage, gebunden an Tenant (RLS), Artikel
// (`item_id`) UND gewaehlte/Standard-Variante (`variant_id`). Nur aktive Extras (`archived_at is null`).
// Weniger Treffer als angefragt → mindestens eine Option unbekannt/fremd/artikelfremd/archiviert →
// `not_found`. Eine gefundene Option OHNE Aufpreissatz fuer die Groesse → `price_missing`.
async function resolveLineOptions(
  tx: Tx,
  itemId: string,
  variantId: string,
  optionIds: readonly string[],
): Promise<readonly OrderLineOption[] | { readonly ok: false; readonly error: OrderLinesError }> {
  const res = await tx.execute<OptionLineRow>(sql`
    select o.id as id, o.name as name, o.sort_order as sort_order, p.surcharge_cents as surcharge_cents
      from menu_options o
      left join menu_option_variant_prices p
        on p.tenant_id = o.tenant_id and p.item_id = o.item_id
       and p.option_id = o.id and p.variant_id = ${variantId}
     where o.item_id = ${itemId} and o.archived_at is null and o.id in ${optionIds}
     order by o.sort_order, o.name, o.id
  `);
  // `order by` ist ein doppelter Boden fuer die deterministische Snapshot-Ordnung. Der Treffer-Vergleich
  // ist nur korrekt, weil (a) das Eingabeschema Duplikate in `option_ids` ausschliesst und (b) der
  // Unique `(tenant_id, option_id, variant_id)` je Option HOECHSTENS einen Preissatz zulaesst.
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
  return options;
}

export async function resolveOrderLines(
  tx: Tx,
  items: readonly CreateOrderItem[],
): Promise<readonly OrderLineInput[] | { readonly ok: false; readonly error: OrderLinesError }> {
  // Variante UND Artikel in einer Abfrage, gebunden ueber `v.item_id = item_id`: eine Variante eines
  // anderen Artikels ist dadurch wie unbekannt. Fremde IDs sind durch RLS unsichtbar → ebenfalls
  // `not_found` (kein Hinweis darauf, dass es sie gibt).
  const lines: OrderLineInput[] = [];
  for (const position of items) {
    const res = await tx.execute<MenuLineRow>(sql`
      select i.name as item_name, i.tax_rate, i.available, i.archived_at,
             v.name as variant_name, v.price_cents
        from menu_item_variants v
        join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
       where v.id = ${position.variant_id} and v.item_id = ${position.item_id}
    `);
    const row = res.rows[0];
    if (row === undefined || row.archived_at !== null) return { ok: false, error: 'not_found' };
    if (!row.available) return { ok: false, error: 'item_unavailable' };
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
      if ('ok' in resolved) return resolved;
      options = resolved;
    }

    lines.push({
      item_name: row.item_name,
      variant_name: row.variant_name,
      quantity: position.quantity,
      unit_price_cents: Number(row.price_cents),
      tax_rate: taxRate.data,
      // exactOptionalPropertyTypes: `options` nur setzen, wenn es Extras gibt (nie `undefined` zuweisen).
      ...(options !== undefined ? { options } : {}),
    });
  }
  return lines;
}
