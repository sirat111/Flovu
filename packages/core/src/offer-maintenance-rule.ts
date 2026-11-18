import { OrderTypeSchema, type CreateOfferInput, type Offer, type OfferItem } from '@fluvo/schemas';

// Reine Pflegeregel der Tagespreis-Angebote (ADR 0065 Punkt 2), ohne DB und ohne Uhr: aus einer schon gepruften
// Eingabe das, was gespeichert wird. Den Namen hat das Schema schon zugeschnitten (`OfferInputNameSchema`).
//  - Wochentage aufsteigend, Bestellarten in der Reihenfolge des Schemas: Gleiche Geltung steht gleich da.
//  - Die Kategorie-Auswahl schreibt ihre Ausnahmen als `exclude` (ganze Gerichte), die Liste ihre Gerichte als
//    `include` — die Rolle folgt allein dem Modus.
//  - Ein Gericht steht nicht zugleich mit „jede Groesse“ und einer bestimmten Groesse; die Datenbank kann das ohne
//    Unterabfrage nicht erzwingen (Migration 0041). Derselbe Eintrag steht nicht zweimal.
// IDs werden klein geschrieben verglichen und gespeichert, wie die Datenbank sie liefert.

export type OfferDraftInput = Pick<
  CreateOfferInput,
  'name' | 'price_cents' | 'weekdays' | 'order_types' | 'active' | 'selection'
>;

export type OfferDraftEntry = Pick<OfferItem, 'item_id' | 'size_id' | 'role'>;

export type OfferDraft = Pick<
  Offer,
  'name' | 'price_cents' | 'weekdays' | 'order_types' | 'active' | 'category_id' | 'size_id'
> & { readonly entries: readonly OfferDraftEntry[] };

export type OfferDraftResult =
  | { readonly ok: true; readonly draft: OfferDraft }
  | { readonly ok: false; readonly error: 'no_items' }
  | {
      readonly ok: false;
      readonly error: 'overlapping_sizes' | 'item_duplicate';
      readonly item_ids: readonly string[];
    };

const lower = (id: string) => id.toLowerCase();

const ORDER_TYPE_RANK = new Map(OrderTypeSchema.options.map((type, rank) => [type, rank]));

// Code-Unit-Ordnung wie `compareOffers`: auf jedem Rechner gleich.
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Nach Gericht, „jede Groesse“ zuerst, dann nach Groesse.
function compareEntries(a: OfferDraftEntry, b: OfferDraftEntry): number {
  if (a.item_id !== b.item_id) return compareText(a.item_id, b.item_id);
  if (a.size_id === b.size_id) return 0;
  if (a.size_id === null) return -1;
  if (b.size_id === null) return 1;
  return compareText(a.size_id, b.size_id);
}

function sortedIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort(compareText);
}

export function offerDraftOf(input: OfferDraftInput): OfferDraftResult {
  const { selection } = input;
  const entries: OfferDraftEntry[] =
    selection.mode === 'category'
      ? selection.excluded_item_ids.map((id) => ({
          item_id: lower(id),
          size_id: null,
          role: 'exclude',
        }))
      : selection.items.map((entry) => ({
          item_id: lower(entry.item_id),
          size_id: entry.size_id === null ? null : lower(entry.size_id),
          role: 'include',
        }));
  if (selection.mode === 'items' && entries.length === 0) return { ok: false, error: 'no_items' };
  entries.sort(compareEntries);

  // Sortiert stehen gleiche Eintraege nebeneinander.
  const duplicates = new Set<string>();
  entries.forEach((entry, index) => {
    const previous = entries[index - 1];
    if (previous !== undefined && compareEntries(previous, entry) === 0) {
      duplicates.add(entry.item_id);
    }
  });
  if (duplicates.size > 0) {
    return { ok: false, error: 'item_duplicate', item_ids: sortedIds(duplicates) };
  }

  const anySize = new Set(entries.filter((e) => e.size_id === null).map((e) => e.item_id));
  const overlapping = entries.filter((e) => e.size_id !== null && anySize.has(e.item_id));
  if (overlapping.length > 0) {
    return {
      ok: false,
      error: 'overlapping_sizes',
      item_ids: sortedIds(overlapping.map((e) => e.item_id)),
    };
  }

  return {
    ok: true,
    draft: {
      name: input.name,
      price_cents: input.price_cents,
      weekdays: [...input.weekdays].sort((a, b) => a - b),
      order_types: [...input.order_types].sort(
        (a, b) => (ORDER_TYPE_RANK.get(a) ?? 0) - (ORDER_TYPE_RANK.get(b) ?? 0),
      ),
      active: input.active,
      category_id: selection.mode === 'category' ? lower(selection.category_id) : null,
      size_id:
        selection.mode === 'category' && selection.size_id !== null
          ? lower(selection.size_id)
          : null,
      entries,
    },
  };
}
