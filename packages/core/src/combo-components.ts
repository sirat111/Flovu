import { sql, type Tx } from '@fluvo/db';
import type { OfferItemRole } from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import type { ComboComponentDraft, ComboComponentRejection } from './combo-maintenance-rule.js';
import { lockCategories } from './menu-item-details.js';
import { compareText } from './compare-text.js';
import { compareEntries } from './offer-maintenance-rule.js';
import {
  categoriesOfItems,
  exclusionsOutside,
  itemsUnchanged,
  lockItems,
  openSizes,
  paramList,
  pricedVariants,
  sizedEntries,
  sizeOutsideCategory,
  sizesOutsideCategory,
  sortedUnique,
  unpricedEntries,
  type ItemRow,
  type SizeRow,
} from './offer-selection.js';
import { TENANT } from './sql-helpers.js';

// Die Bestandteile einer Kombi in der Datenbank (ADR 0065, Nachtrag 2026-11-19, Migration 0045): gegen die Karte
// pruefen, anlegen, archivieren und gespeichert lesen. Jede Abfrage filtert zusaetzlich zu RLS auf den Tenant (Regel 6).

// --- Gegen die Karte -------------------------------------------------------------------------------------------------
// Dieselben Regeln wie beim Tagespreis (offer-selection.ts), fuer alle Bestandteile zugleich, damit die Sperren in der
// Ordnung der Karte bleiben (ADR 0054 Nachtrag): Karte → alle Kategorien nach ID → alle Gerichte nach ID, geteilt.
// Einzeln je Bestandteil gesperrt stuenden die Kategorien sonst in der Reihenfolge der Bestandteile, nicht nach ID.
// Unbekanntes, Entferntes und Fremdes (per RLS unsichtbar, dazu der Tenant-Filter) ist `not_found`, ohne Stelle; eine
// Regelverletzung nennt den ersten betroffenen Bestandteil.

export type ComboSelectionCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'not_found' }
  | Extract<ComboComponentRejection, { readonly item_ids: readonly string[] }>;

const OK: ComboSelectionCheck = { ok: true };
const NOT_FOUND: ComboSelectionCheck = { ok: false, error: 'not_found' };

type Locked = {
  readonly items: ReadonlyMap<string, ItemRow>;
  readonly sizes: ReadonlyMap<string, SizeRow>;
  readonly priced: ReadonlySet<string>;
};

// Was ein Bestandteil gegen den gesperrten Stand der Karte verletzt; `null`: nichts.
function componentRejection(
  component: ComboComponentDraft,
  locked: Locked,
): Omit<
  Extract<ComboSelectionCheck, { readonly item_ids: readonly string[] }>,
  'component_index'
> | null {
  if (component.category_id === null) {
    const sized = sizedEntries(component.entries);
    return (
      sizesOutsideCategory(sized, locked.items, locked.sizes) ??
      unpricedEntries(sized, locked.priced)
    );
  }
  const size = component.size_id === null ? undefined : locked.sizes.get(component.size_id);
  const foreign = size === undefined ? null : sizeOutsideCategory(component.category_id, size);
  return (
    foreign ??
    exclusionsOutside(
      component.category_id,
      component.entries.map((e) => e.item_id),
      locked.items,
    )
  );
}

const nonNull = <T>(value: T | null): value is T => value !== null;

async function lockAll(
  tx: Tx,
  components: readonly ComboComponentDraft[],
): Promise<Locked | undefined> {
  const listed = sortedUnique(
    components
      .filter((c) => c.category_id === null)
      .flatMap((c) => c.entries.map((e) => e.item_id)),
  );
  const first = await categoriesOfItems(tx, listed);
  if (first === undefined) return undefined;
  const categories = [
    ...components.map((c) => c.category_id).filter(nonNull),
    ...first.map((r) => r.category_id),
  ];
  if (!(await lockCategories(tx, categories))) return undefined;
  const itemIds = sortedUnique(components.flatMap((c) => c.entries.map((e) => e.item_id)));
  const items = await lockItems(tx, itemIds);
  if (items.size < itemIds.length || !itemsUnchanged(first, items)) return undefined;
  const sizeIds = sortedUnique(
    components.flatMap((c) => [c.size_id, ...c.entries.map((e) => e.size_id)]).filter(nonNull),
  );
  const sizes = await openSizes(tx, sizeIds);
  if (sizes.size < sizeIds.length) return undefined;
  const sized = components
    .filter((c) => c.category_id === null)
    .flatMap((c) => sizedEntries(c.entries));
  return { items, sizes, priced: await pricedVariants(tx, sized) };
}

export async function checkComboComponents(
  tx: Tx,
  components: readonly ComboComponentDraft[],
): Promise<ComboSelectionCheck> {
  const locked = await lockAll(tx, components);
  if (locked === undefined) return NOT_FOUND;
  for (const [index, component] of components.entries()) {
    const rejection = componentRejection(component, locked);
    if (rejection !== null) return { ...rejection, component_index: index };
  }
  return OK;
}

// --- Schreiben -------------------------------------------------------------------------------------------------------

// Die Bestandteile in ihrer Reihenfolge (`sort_order` = Stelle), dazu Auswahl und Belaege. Die Kombi ist angelegt oder
// gesperrt; ihre Bestandteile aendert nur, wer sie gesperrt haelt.
export async function insertComboComponents(
  tx: Tx,
  offerId: string,
  components: readonly ComboComponentDraft[],
  deps: IdSource,
): Promise<void> {
  const withIds = components.map((component) => ({ id: deps.newId().toLowerCase(), component }));
  await tx.execute(sql`
    insert into offer_combo_components
      (id, tenant_id, offer_id, sort_order, quantity, included_topping_count, category_id, size_id)
    values ${sql.join(
      withIds.map(
        ({ id, component }, index) =>
          sql`(${id}, ${TENANT}, ${offerId}, ${index}, ${component.quantity},
               ${component.included_topping_count}, ${component.category_id}, ${component.size_id})`,
      ),
      sql`, `,
    )}
  `);
  const items = withIds.flatMap(({ id, component }) =>
    component.entries.map(
      (e) =>
        sql`(${deps.newId().toLowerCase()}, ${TENANT}, ${id}, ${e.item_id}, ${e.size_id}, ${e.role})`,
    ),
  );
  if (items.length > 0) {
    await tx.execute(sql`
      insert into offer_combo_component_items (id, tenant_id, component_id, item_id, size_id, role)
      values ${sql.join(items, sql`, `)}
    `);
  }
  const toppings = withIds.flatMap(({ id, component }) =>
    component.toppings.map(
      (name) => sql`(${deps.newId().toLowerCase()}, ${TENANT}, ${id}, ${name})`,
    ),
  );
  if (toppings.length > 0) {
    await tx.execute(sql`
      insert into offer_combo_included_toppings (id, tenant_id, component_id, name)
      values ${sql.join(toppings, sql`, `)}
    `);
  }
}

// Archiviert die aktiven Bestandteile samt Auswahl und Belaegen; geloescht wird nie (die Rechte erlauben nur
// `archived_at`, Migration 0045). Erst Auswahl und Belaege, solange ihre Bestandteile noch als aktiv zu finden sind.
export async function archiveComboComponents(tx: Tx, offerId: string, deps: Clock): Promise<void> {
  const now = deps.now();
  const active = sql`select c.id from offer_combo_components c
                      where c.tenant_id = ${TENANT} and c.offer_id = ${offerId} and c.archived_at is null`;
  await tx.execute(sql`
    update offer_combo_component_items set archived_at = ${now}
     where tenant_id = ${TENANT} and archived_at is null and component_id in (${active})
  `);
  await tx.execute(sql`
    update offer_combo_included_toppings set archived_at = ${now}
     where tenant_id = ${TENANT} and archived_at is null and component_id in (${active})
  `);
  await tx.execute(sql`
    update offer_combo_components set archived_at = ${now}
     where tenant_id = ${TENANT} and offer_id = ${offerId} and archived_at is null
  `);
}

// --- Gespeichert lesen ------------------------------------------------------------------------------------------------

type ComponentRow = {
  id: string;
  quantity: number;
  included_topping_count: number;
  category_id: string | null;
  size_id: string | null;
};

// Die CHECK `offer_combo_component_items_role_ck` haelt die Rolle in `include` | `exclude`.
type EntryRow = {
  component_id: string;
  item_id: string;
  size_id: string | null;
  role: OfferItemRole;
};

type ToppingRow = { component_id: string; name: string };

// Die aktiven Bestandteile in ihrer Reihenfolge, in der Form des Entwurfs: Eintraege und Belaege sortiert wie beim
// Anlegen, damit `sameComponents` sie vergleichen kann.
export async function storedComboComponents(
  tx: Tx,
  offerId: string,
): Promise<ComboComponentDraft[]> {
  const components = await tx.execute<ComponentRow>(sql`
    select id, quantity, included_topping_count, category_id, size_id from offer_combo_components
     where tenant_id = ${TENANT} and offer_id = ${offerId} and archived_at is null
     order by sort_order
  `);
  if (components.rows.length === 0) return [];
  const ids = components.rows.map((c) => c.id);
  const entries = await tx.execute<EntryRow>(sql`
    select component_id, item_id, size_id, role from offer_combo_component_items
     where tenant_id = ${TENANT} and archived_at is null and component_id in (${paramList(ids)})
  `);
  const toppings = await tx.execute<ToppingRow>(sql`
    select component_id, name from offer_combo_included_toppings
     where tenant_id = ${TENANT} and archived_at is null and component_id in (${paramList(ids)})
  `);
  return components.rows.map((c) => ({
    quantity: c.quantity,
    included_topping_count: c.included_topping_count,
    category_id: c.category_id,
    size_id: c.size_id,
    entries: entries.rows
      .filter((e) => e.component_id === c.id)
      .map(({ item_id, size_id, role }) => ({ item_id, size_id, role }))
      .sort(compareEntries),
    toppings: toppings.rows
      .filter((t) => t.component_id === c.id)
      .map((t) => t.name)
      .sort(compareText),
  }));
}
