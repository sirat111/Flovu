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

type ItemRow = { id: string; category_id: string; archived_at: Date | null };

// Gerichte nach ID geteilt gesperrt. Nur nicht entfernte zaehlen als gefunden.
async function lockItems(tx: Tx, ids: readonly string[]): Promise<Map<string, ItemRow>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<ItemRow>(sql`
    select id, category_id, archived_at from menu_items
     where tenant_id = ${TENANT} and id in (${paramList(ids)})
     order by id
       for share
  `);
  return new Map(res.rows.filter((r) => r.archived_at === null).map((r) => [r.id, r]));
}

type SizeRow = { id: string; category_id: string };

// Nicht entfernte Groessen. Gesperrt werden sie nicht: Wer eine Groesse entfernt, sperrt zuerst ihre Kategorie, und die
// ist hier schon geteilt gesperrt — sonst gehoert die Groesse nicht zum Angebot und wird abgelehnt.
async function openSizes(tx: Tx, ids: readonly string[]): Promise<Map<string, SizeRow>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<SizeRow>(sql`
    select id, category_id from menu_category_sizes
     where tenant_id = ${TENANT} and id in (${paramList(ids)}) and archived_at is null
  `);
  return new Map(res.rows.map((r) => [r.id, r]));
}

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
    if (size.category_id !== categoryId) {
      return { ok: false, error: 'size_not_in_category', item_ids: [] };
    }
  }
  const excluded = sortedUnique(excludedIds);
  const items = await lockItems(tx, excluded);
  if (items.size < excluded.length) return NOT_FOUND;
  const outside = excluded.filter((id) => items.get(id)?.category_id !== categoryId);
  if (outside.length > 0) {
    return { ok: false, error: 'exclude_outside_category', item_ids: outside };
  }
  return OK;
}

// Einzelne Gerichte, je Eintrag jede Groesse oder eine Groesse aus der Kategorie des Gerichts mit aktivem Preis.
export async function checkListEntries(
  tx: Tx,
  entries: readonly OfferDraftEntry[],
): Promise<SelectionCheck> {
  const itemIds = sortedUnique(entries.map((e) => e.item_id));
  if (itemIds.length === 0) return OK;
  // Erst ohne Sperre die Kategorien lesen, um sie vor den Gerichten zu sperren; danach gilt der Stand unter der Sperre.
  const first = await tx.execute<{ id: string; category_id: string }>(sql`
    select id, category_id from menu_items
     where tenant_id = ${TENANT} and id in (${paramList(itemIds)}) and archived_at is null
  `);
  if (first.rows.length < itemIds.length) return NOT_FOUND;
  if (
    !(await lockCategories(
      tx,
      first.rows.map((r) => r.category_id),
    ))
  )
    return NOT_FOUND;
  const items = await lockItems(tx, itemIds);
  // Ein Gericht, das zwischen Lesen und Sperren entfernt wurde oder die Kategorie wechselte: Beim naechsten Versuch gilt
  // der neue Stand.
  const unchanged = first.rows.every((r) => items.get(r.id)?.category_id === r.category_id);
  if (items.size < itemIds.length || !unchanged) return NOT_FOUND;

  const sized = entries.filter(
    (e): e is typeof e & { readonly size_id: string } => e.size_id !== null,
  );
  if (sized.length === 0) return OK;
  const sizeIds = sortedUnique(sized.map((e) => e.size_id));
  const sizes = await openSizes(tx, sizeIds);
  if (sizes.size < sizeIds.length) return NOT_FOUND;

  const foreignSize = sized.filter(
    (e) => sizes.get(e.size_id)?.category_id !== items.get(e.item_id)?.category_id,
  );
  if (foreignSize.length > 0) {
    return {
      ok: false,
      error: 'size_not_in_category',
      item_ids: sortedUnique(foreignSize.map((e) => e.item_id)),
    };
  }

  const priced = await tx.execute<{ item_id: string; size_id: string }>(sql`
    select item_id, size_id from menu_item_variants
     where tenant_id = ${TENANT} and archived_at is null
       and item_id in (${paramList(sortedUnique(sized.map((e) => e.item_id)))})
       and size_id in (${paramList(sizeIds)})
  `);
  const has = new Set(priced.rows.map((r) => `${r.item_id}/${r.size_id}`));
  const unpriced = sized.filter((e) => !has.has(`${e.item_id}/${e.size_id}`));
  if (unpriced.length > 0) {
    return {
      ok: false,
      error: 'size_not_priced',
      item_ids: sortedUnique(unpriced.map((e) => e.item_id)),
    };
  }
  return OK;
}
