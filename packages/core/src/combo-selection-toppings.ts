import { sql, type Tx } from '@fluvo/db';
import { ComboToppingsInputSchema, type ComboToppingsInput } from '@fluvo/schemas';
import {
  availableToppingsOf,
  menuRows,
  type OwnerComboExtra,
  type Topping,
} from './combo-owner-reads.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { selectionShapeOf } from './offer-maintenance-rule.js';
import { selectionCovers } from './offer-pricing.js';
import { paramList, sortedUnique } from './offer-selection.js';
import { TENANT } from './sql-helpers.js';

// Die Belaege zur Auswahl fuer einen Kombi-Bestandteil, der noch nicht gespeichert ist (ADR 0065, Nachtrag
// 2026-11-19): Waehrend der Inhaber Gerichte waehlt, zeigt die Seite die Extras dieser Gerichte als Chips. Gerechnet wird
// mit derselben Regel und demselben Code wie `available_toppings` der Kombi-Liste (`selectionCovers`,
// `availableToppingsOf`), damit die App die Auswahl-Logik nicht nachbaut. Nur lesend, ohne Sperren. Eine Kategorie,
// Groesse oder ein Gericht, das es im Restaurant nicht (mehr) gibt, ist `not_found` wie bei den Befehlen; Regeln der
// Auswahl (etwa doppelte Gerichte) prueft erst das Speichern.

export type SelectionToppingsResult =
  | { readonly ok: true; readonly available_toppings: readonly Topping[] }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' | 'not_found' };

// Wie viele der IDs es im eigenen Restaurant gibt, nicht entfernt. Der Tenant-Filter steht neben RLS (Regel 6).
async function countOpen(
  tx: Tx,
  table: 'categories' | 'sizes' | 'items',
  ids: readonly string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const list = paramList(ids);
  const res =
    table === 'categories'
      ? await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from menu_categories c
           where c.tenant_id = ${TENANT} and c.archived_at is null and c.id in (${list})`)
      : table === 'sizes'
        ? await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from menu_category_sizes s
             where s.tenant_id = ${TENANT} and s.archived_at is null and s.id in (${list})`)
        : await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from menu_items i
             where i.tenant_id = ${TENANT} and i.archived_at is null and i.id in (${list})`);
  return Number(res.rows[0]?.n ?? 0);
}

export async function readSelectionToppings(
  tx: Tx,
  input: ComboToppingsInput,
): Promise<SelectionToppingsResult> {
  const parsed = ComboToppingsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  if (!assertMenuEditRole(parsed.data.role, 'edit_offers').ok) {
    return { ok: false, error: 'forbidden' };
  }

  const shape = selectionShapeOf(parsed.data.selection);
  const categories = shape.category_id === null ? [] : [shape.category_id];
  const sizes = sortedUnique(
    [shape.size_id, ...shape.entries.map((e) => e.size_id)].flatMap((id) =>
      id === null ? [] : [id],
    ),
  );
  const items = sortedUnique(shape.entries.map((e) => e.item_id));
  if (
    (await countOpen(tx, 'categories', categories)) < categories.length ||
    (await countOpen(tx, 'sizes', sizes)) < sizes.length ||
    (await countOpen(tx, 'items', items)) < items.length
  ) {
    return { ok: false, error: 'not_found' };
  }

  const selection = {
    category_id: shape.category_id,
    size_id: shape.size_id,
    items: shape.entries.map((e) => ({ ...e, archived_at: null })),
  };
  const menu = await menuRows(tx);
  const extrasOf = new Map<string, OwnerComboExtra[]>();
  for (const extra of menu.extras) {
    const list = extrasOf.get(extra.variant_id) ?? [];
    list.push(extra);
    extrasOf.set(extra.variant_id, list);
  }
  const covered = menu.targets.filter((t) => selectionCovers(selection, t));
  return { ok: true, available_toppings: availableToppingsOf(covered, extrasOf) };
}
