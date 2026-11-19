import { sql, type Tx } from '@fluvo/db';
import { lockCategories } from './menu-item-details.js';
import type { OfferDraftEntry } from './offer-maintenance-rule.js';
import { TENANT } from './sql-helpers.js';

// Pruefung der Gerichte eines Angebots gegen die Karte, beim Anlegen und fuer die Zugaenge beim Aendern (ADR 0065
// Punkt 2). Gesperrt wird wie die Karte (ADR 0054 Nachtrag): Karte → Kategorien nach ID → Gerichte nach ID, alles
// geteilt, ueber `lockCategories`. Unbekanntes, Entferntes und Fremdes (per RLS unsichtbar, dazu der Tenant-Filter an
// jeder Tabelle) ist `not_found`; die `item_ids` einer Ablehnung nennen nur eigene, gefundene Gerichte.

export type SelectionRejection =
  | { readonly ok: false; readonly error: 'not_found' }
  | {
      readonly ok: false;
      readonly error: 'size_not_in_category' | 'size_not_priced' | 'exclude_outside_category';
      readonly item_ids: readonly string[];
    };

export type SelectionCheck = { readonly ok: true } | SelectionRejection;

const OK: SelectionCheck = { ok: true };
const NOT_FOUND: SelectionRejection = { ok: false, error: 'not_found' };

// Werte einzeln als Parameter, durch Komma getrennt; nie ein zusammengesetzter SQL-Text.
export function paramList(values: readonly (string | number)[]): ReturnType<typeof sql> {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

export const sortedUnique = (ids: Iterable<string>): string[] =>
  [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export type ItemRow = { id: string; category_id: string; archived_at: Date | null };

// Gerichte nach ID geteilt gesperrt. Nur nicht entfernte zaehlen als gefunden.
export async function lockItems(tx: Tx, ids: readonly string[]): Promise<Map<string, ItemRow>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<ItemRow>(sql`
    select id, category_id, archived_at from menu_items
     where tenant_id = ${TENANT} and id in (${paramList(ids)})
     order by id
       for share
  `);
  return new Map(res.rows.filter((r) => r.archived_at === null).map((r) => [r.id, r]));
}

export type SizeRow = { id: string; category_id: string };

// Nicht entfernte Groessen. Gesperrt werden sie nicht: Wer eine Groesse entfernt, sperrt zuerst ihre Kategorie, und die
// ist hier schon geteilt gesperrt — sonst gehoert die Groesse nicht zum Angebot und wird abgelehnt.
export async function openSizes(tx: Tx, ids: readonly string[]): Promise<Map<string, SizeRow>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<SizeRow>(sql`
    select id, category_id from menu_category_sizes
     where tenant_id = ${TENANT} and id in (${paramList(ids)}) and archived_at is null
  `);
  return new Map(res.rows.map((r) => [r.id, r]));
}

// --- Pruefregeln ohne Datenbank, fuer den Tagespreis und die Bestandteile einer Kombi --------------------------------

type MenuCheckRejection = Extract<SelectionRejection, { readonly item_ids: readonly string[] }>;

// Die Groesse einer Kategorie-Auswahl gehoert zur Kategorie, und jede Ausnahme steht in ihr.
export function sizeOutsideCategory(categoryId: string, size: SizeRow): MenuCheckRejection | null {
  return size.category_id === categoryId
    ? null
    : { ok: false, error: 'size_not_in_category', item_ids: [] };
}

export function exclusionsOutside(
  categoryId: string,
  excluded: readonly string[],
  items: ReadonlyMap<string, ItemRow>,
): MenuCheckRejection | null {
  const outside = sortedUnique(excluded).filter((id) => items.get(id)?.category_id !== categoryId);
  return outside.length === 0
    ? null
    : { ok: false, error: 'exclude_outside_category', item_ids: outside };
}

export type SizedEntry = OfferDraftEntry & { readonly size_id: string };

export const sizedEntries = (entries: readonly OfferDraftEntry[]): SizedEntry[] =>
  entries.filter((e): e is SizedEntry => e.size_id !== null);

const variantKey = (itemId: string, sizeId: string): string => `${itemId}/${sizeId}`;

// Ein Listen-Eintrag mit Groesse: Die Groesse gehoert zur Kategorie des Gerichts …
export function sizesOutsideCategory(
  sized: readonly SizedEntry[],
  items: ReadonlyMap<string, ItemRow>,
  sizes: ReadonlyMap<string, SizeRow>,
): MenuCheckRejection | null {
  const foreignSize = sized.filter(
    (e) => sizes.get(e.size_id)?.category_id !== items.get(e.item_id)?.category_id,
  );
  return foreignSize.length === 0
    ? null
    : {
        ok: false,
        error: 'size_not_in_category',
        item_ids: sortedUnique(foreignSize.map((e) => e.item_id)),
      };
}

// … und das Gericht hat in ihr einen aktiven Preis (`priced`, Schluessel aus `pricedVariants`).
export function unpricedEntries(
  sized: readonly SizedEntry[],
  priced: ReadonlySet<string>,
): MenuCheckRejection | null {
  const unpriced = sized.filter((e) => !priced.has(variantKey(e.item_id, e.size_id)));
  if (unpriced.length > 0) {
    return {
      ok: false,
      error: 'size_not_priced',
      item_ids: sortedUnique(unpriced.map((e) => e.item_id)),
    };
  }
  return null;
}

// Welche der Eintraege einen aktiven Preis in ihrer Groesse haben, als Schluessel fuer `listEntriesRejection`.
export async function pricedVariants(tx: Tx, sized: readonly SizedEntry[]): Promise<Set<string>> {
  if (sized.length === 0) return new Set();
  const priced = await tx.execute<{ item_id: string; size_id: string }>(sql`
    select item_id, size_id from menu_item_variants
     where tenant_id = ${TENANT} and archived_at is null
       and item_id in (${paramList(sortedUnique(sized.map((e) => e.item_id)))})
       and size_id in (${paramList(sortedUnique(sized.map((e) => e.size_id)))})
  `);
  return new Set(priced.rows.map((r) => variantKey(r.item_id, r.size_id)));
}

// --- Gegen die Karte -------------------------------------------------------------------------------------------------

// Eine Kategorie, beim Anlegen mit ihrer Groesse (`null`: jede Variante, oder beim Aendern: schon geprueft), und
// Gerichte, die sie ausnimmt.
export async function checkExclusions(
  tx: Tx,
  categoryId: string,
  sizeId: string | null,
  excludedIds: readonly string[],
): Promise<SelectionCheck> {
  if (!(await lockCategories(tx, [categoryId]))) return NOT_FOUND;
  if (sizeId !== null) {
    const size = (await openSizes(tx, [sizeId])).get(sizeId);
    if (size === undefined) return NOT_FOUND;
    const foreign = sizeOutsideCategory(categoryId, size);
    if (foreign !== null) return foreign;
  }
  const excluded = sortedUnique(excludedIds);
  const items = await lockItems(tx, excluded);
  if (items.size < excluded.length) return NOT_FOUND;
  return exclusionsOutside(categoryId, excluded, items) ?? OK;
}

// Die Kategorien der Gerichte ohne Sperre, um sie vor den Gerichten zu sperren; danach gilt der Stand unter der Sperre.
// `undefined`: ein Gericht unbekannt, fremd oder entfernt.
export async function categoriesOfItems(
  tx: Tx,
  itemIds: readonly string[],
): Promise<readonly { readonly id: string; readonly category_id: string }[] | undefined> {
  if (itemIds.length === 0) return [];
  const first = await tx.execute<{ id: string; category_id: string }>(sql`
    select id, category_id from menu_items
     where tenant_id = ${TENANT} and id in (${paramList(itemIds)}) and archived_at is null
  `);
  return first.rows.length < itemIds.length ? undefined : first.rows;
}

// Ein Gericht, das zwischen Lesen und Sperren entfernt wurde oder die Kategorie wechselte: Beim naechsten Versuch gilt
// der neue Stand.
export function itemsUnchanged(
  first: readonly { readonly id: string; readonly category_id: string }[],
  items: ReadonlyMap<string, ItemRow>,
): boolean {
  return first.every((r) => items.get(r.id)?.category_id === r.category_id);
}

// Einzelne Gerichte, je Eintrag jede Groesse oder eine Groesse aus der Kategorie des Gerichts mit aktivem Preis.
export async function checkListEntries(
  tx: Tx,
  entries: readonly OfferDraftEntry[],
): Promise<SelectionCheck> {
  const itemIds = sortedUnique(entries.map((e) => e.item_id));
  if (itemIds.length === 0) return OK;
  const first = await categoriesOfItems(tx, itemIds);
  if (first === undefined) return NOT_FOUND;
  if (
    !(await lockCategories(
      tx,
      first.map((r) => r.category_id),
    ))
  )
    return NOT_FOUND;
  const items = await lockItems(tx, itemIds);
  if (items.size < itemIds.length || !itemsUnchanged(first, items)) return NOT_FOUND;

  const sized = sizedEntries(entries);
  if (sized.length === 0) return OK;
  const sizeIds = sortedUnique(sized.map((e) => e.size_id));
  const sizes = await openSizes(tx, sizeIds);
  if (sizes.size < sizeIds.length) return NOT_FOUND;
  const foreign = sizesOutsideCategory(sized, items, sizes);
  if (foreign !== null) return foreign;
  return unpricedEntries(sized, await pricedVariants(tx, sized)) ?? OK;
}
