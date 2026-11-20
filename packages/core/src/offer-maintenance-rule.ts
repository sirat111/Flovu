import {
  hasSomeDay,
  OrderTypeSchema,
  type CreateOfferInput,
  type Offer,
  type OfferItem,
  type OfferItemRole,
  type OrderType,
  type UpdateOfferInput,
} from '@fluvo/schemas';
import { compareText } from './compare-text.js';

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
  'name' | 'price_cents' | 'weekdays' | 'holidays' | 'order_types' | 'active' | 'selection'
>;

export type OfferDraftEntry = Pick<OfferItem, 'item_id' | 'size_id' | 'role'>;

export type OfferDraft = Pick<
  Offer,
  | 'name'
  | 'price_cents'
  | 'weekdays'
  | 'holidays'
  | 'order_types'
  | 'active'
  | 'category_id'
  | 'size_id'
> & { readonly entries: readonly OfferDraftEntry[] };

type EntriesRejection = {
  readonly ok: false;
  readonly error: 'overlapping_sizes' | 'item_duplicate';
  readonly item_ids: readonly string[];
};

export type OfferDraftResult =
  | { readonly ok: true; readonly draft: OfferDraft }
  | { readonly ok: false; readonly error: 'no_items' | 'no_days' }
  | EntriesRejection;

const lower = (id: string) => id.toLowerCase();

const ORDER_TYPE_RANK = new Map(OrderTypeSchema.options.map((type, rank) => [type, rank]));

// Nach Gericht, „jede Groesse“ zuerst, dann nach Groesse.
export function compareEntries(a: OfferDraftEntry, b: OfferDraftEntry): number {
  if (a.item_id !== b.item_id) return compareText(a.item_id, b.item_id);
  if (a.size_id === b.size_id) return 0;
  if (a.size_id === null) return -1;
  if (b.size_id === null) return 1;
  return compareText(a.size_id, b.size_id);
}

function sortedIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort(compareText);
}

export function sortedWeekdays(weekdays: readonly number[]): number[] {
  return [...weekdays].sort((a, b) => a - b);
}

export function sortedOrderTypes(types: readonly OrderType[]): OrderType[] {
  return [...types].sort((a, b) => (ORDER_TYPE_RANK.get(a) ?? 0) - (ORDER_TYPE_RANK.get(b) ?? 0));
}

const entryKey = (e: OfferDraftEntry): string => `${e.item_id}/${e.size_id ?? ''}/${e.role}`;

// Gerichte, deren Eintrag in der sortierten Folge mehrfach steht; gleiche stehen nebeneinander.
function duplicateItems(sorted: readonly OfferDraftEntry[]): string[] {
  const duplicates = new Set<string>();
  sorted.forEach((entry, index) => {
    const previous = sorted[index - 1];
    if (previous !== undefined && compareEntries(previous, entry) === 0) {
      duplicates.add(entry.item_id);
    }
  });
  return sortedIds(duplicates);
}

// Gerichte mit „jede Groesse“ und zugleich einer bestimmten Groesse.
function overlappingItems(entries: readonly OfferDraftEntry[]): string[] {
  const anySize = new Set(entries.filter((e) => e.size_id === null).map((e) => e.item_id));
  return sortedIds(
    entries.filter((e) => e.size_id !== null && anySize.has(e.item_id)).map((e) => e.item_id),
  );
}

// Doppelte, dann Ueberlappung — dieselbe Reihenfolge beim Anlegen und bei den Zugaengen eines Patches.
function itemsRejectionOf(sorted: readonly OfferDraftEntry[]): EntriesRejection | null {
  const duplicates = duplicateItems(sorted);
  if (duplicates.length > 0) return { ok: false, error: 'item_duplicate', item_ids: duplicates };
  const overlapping = overlappingItems(sorted);
  if (overlapping.length > 0) {
    return { ok: false, error: 'overlapping_sizes', item_ids: overlapping };
  }
  return null;
}

// Die Auswahl, wie sie gespeichert wird: Kategorie und Groesse (beide `null` bei einer Liste) und die Eintraege. Dieselbe
// Form hat die Auswahl eines Kombi-Bestandteils (ADR 0065, Nachtrag 2026-11-19).
export type SelectionDraft = Pick<OfferDraft, 'category_id' | 'size_id' | 'entries'>;

export type SelectionDraftResult =
  | { readonly ok: true; readonly selection: SelectionDraft }
  | { readonly ok: false; readonly error: 'no_items' }
  | EntriesRejection;

// Die Auswahl der Eingabe in der gespeicherten Form, ohne Regelpruefung: IDs klein, Eintraege sortiert. Auch die
// Belaege zur Auswahl eines noch nicht gespeicherten Kombi-Bestandteils lesen sie so (`readSelectionToppings`).
export function selectionShapeOf(selection: OfferDraftInput['selection']): SelectionDraft {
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
  return {
    category_id: selection.mode === 'category' ? lower(selection.category_id) : null,
    size_id:
      selection.mode === 'category' && selection.size_id !== null ? lower(selection.size_id) : null,
    entries: entries.sort(compareEntries),
  };
}

export function selectionDraftOf(selection: OfferDraftInput['selection']): SelectionDraftResult {
  const shape = selectionShapeOf(selection);
  if (selection.mode === 'items' && shape.entries.length === 0) {
    return { ok: false, error: 'no_items' };
  }
  const rejection = itemsRejectionOf(shape.entries);
  if (rejection !== null) return rejection;
  return { ok: true, selection: shape };
}

export function offerDraftOf(input: OfferDraftInput): OfferDraftResult {
  // Ohne Angabe gilt ein Angebot nicht an Feiertagen.
  const holidays = input.holidays ?? false;
  if (!hasSomeDay({ weekdays: input.weekdays, holidays })) return { ok: false, error: 'no_days' };
  const drafted = selectionDraftOf(input.selection);
  if (!drafted.ok) return drafted;
  return {
    ok: true,
    draft: {
      name: input.name,
      price_cents: input.price_cents,
      weekdays: sortedWeekdays(input.weekdays),
      holidays,
      order_types: sortedOrderTypes(input.order_types),
      active: input.active,
      ...drafted.selection,
    },
  };
}

// --- Aendern -----------------------------------------------------------------------------------------------------
// Gerichte aendern sich nur als Zugaenge und Abgaenge. Die Liste nimmt Gerichte auf (`include`), die Kategorie nimmt
// sie aus (`exclude`); welche Rolle ein Patch traegt, folgt allein seinen Feldern, ob sie zum Angebot passt, prueft der
// Befehl. Derselbe Eintrag als Zugang und Abgang zugleich ist ein widerspruechlicher Auftrag und `invalid_input`: Kein
// Bestand macht das eine oder das andere richtig, und `item_duplicate` hiesse „gibt es schon“.

export type OfferEntriesPatchInput = Pick<
  UpdateOfferInput,
  'add_items' | 'remove_items' | 'add_excluded_item_ids' | 'remove_excluded_item_ids'
>;

export interface OfferEntriesPatch {
  // `null`: Der Patch nennt keine Gerichte.
  readonly role: OfferItemRole | null;
  readonly added: readonly OfferDraftEntry[];
  readonly removed: readonly OfferDraftEntry[];
}

export type OfferEntriesPatchResult =
  | { readonly ok: true; readonly patch: OfferEntriesPatch }
  | { readonly ok: false; readonly error: 'invalid_input' }
  | EntriesRejection;

type ListEntryInput = { readonly item_id: string; readonly size_id: string | null };

function entriesOf(role: OfferItemRole, list: readonly ListEntryInput[]): OfferDraftEntry[] {
  return list
    .map((e) => ({
      item_id: lower(e.item_id),
      size_id: e.size_id === null ? null : lower(e.size_id),
      role,
    }))
    .sort(compareEntries);
}

const wholeDishes = (ids: readonly string[] = []): ListEntryInput[] =>
  ids.map((id) => ({ item_id: id, size_id: null }));

// Listen-Felder und Ausnahmen zugleich schliesst schon das Schema aus (`UpdateOfferInputSchema`).
export function offerEntriesPatchOf(input: OfferEntriesPatchInput): OfferEntriesPatchResult {
  const listNamed = input.add_items !== undefined || input.remove_items !== undefined;
  const exceptionsNamed =
    input.add_excluded_item_ids !== undefined || input.remove_excluded_item_ids !== undefined;
  const added = listNamed
    ? entriesOf('include', input.add_items ?? [])
    : entriesOf('exclude', wholeDishes(input.add_excluded_item_ids));
  const removed = listNamed
    ? entriesOf('include', input.remove_items ?? [])
    : entriesOf('exclude', wholeDishes(input.remove_excluded_item_ids));

  const removing = new Set(removed.map(entryKey));
  if (added.some((e) => removing.has(entryKey(e)))) return { ok: false, error: 'invalid_input' };
  const twice = duplicateItems(removed);
  if (twice.length > 0) return { ok: false, error: 'item_duplicate', item_ids: twice };
  const rejection = itemsRejectionOf(added);
  if (rejection !== null) return rejection;
  const role: OfferItemRole | null = listNamed ? 'include' : exceptionsNamed ? 'exclude' : null;
  return { ok: true, patch: { role, added, removed } };
}

export type StoredOfferEntry = OfferDraftEntry & { readonly id: string };

export type OfferEntriesAfterResult =
  | { readonly ok: true; readonly archive: readonly string[] }
  | { readonly ok: false; readonly error: 'not_found' | 'no_items' }
  | EntriesRejection;

// Der Patch gegen den gespeicherten Bestand (nur aktive Eintraege): Ein Abgang muss aktiv dastehen, ein Zugang darf es
// nicht; danach steht kein neu aufgenommenes Gericht mit „jede Groesse“ neben einer bestimmten, und eine Liste behaelt
// ein Gericht. Geliefert werden die IDs der zu archivierenden Zeilen; die Zugaenge werden neue Zeilen.
export function offerEntriesAfter(
  stored: readonly StoredOfferEntry[],
  patch: OfferEntriesPatch,
  role: OfferItemRole,
): OfferEntriesAfterResult {
  const byKey = new Map(stored.map((e) => [entryKey(e), e]));
  const archive: string[] = [];
  for (const entry of patch.removed) {
    const hit = byKey.get(entryKey(entry));
    if (hit === undefined) return { ok: false, error: 'not_found' };
    archive.push(hit.id);
  }
  const present = patch.added.filter((e) => byKey.has(entryKey(e)));
  if (present.length > 0) {
    return {
      ok: false,
      error: 'item_duplicate',
      item_ids: sortedIds(present.map((e) => e.item_id)),
    };
  }
  const archived = new Set(archive);
  const after = [...stored.filter((e) => !archived.has(e.id)), ...patch.added];
  // Nur Gerichte, die der Patch aufnimmt: Ein aelterer Bestand blockiert keine andere Aenderung.
  const touched = new Set(patch.added.map((e) => e.item_id));
  const overlapping = overlappingItems(after).filter((id) => touched.has(id));
  if (overlapping.length > 0) {
    return { ok: false, error: 'overlapping_sizes', item_ids: overlapping };
  }
  if (role === 'include' && after.length === 0) return { ok: false, error: 'no_items' };
  return { ok: true, archive: archive.sort(compareText) };
}

export type OfferFields = Pick<
  Offer,
  'name' | 'price_cents' | 'weekdays' | 'holidays' | 'order_types'
>;

type FromTo<T> = { readonly from: T; readonly to: T };

export interface OfferFieldsChange {
  readonly to: {
    readonly name: string;
    readonly price_cents: number;
    readonly weekdays: readonly number[];
    readonly holidays: boolean;
    readonly order_types: readonly OrderType[];
  };
  readonly name_changed: boolean;
  readonly price_cents?: FromTo<number>;
  readonly weekdays?: FromTo<number[]>;
  readonly holidays?: FromTo<boolean>;
  readonly order_types?: FromTo<OrderType[]>;
}

const sameList = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

// Name, Preis und Geltung nach dem Patch, dazu was sich davon aenderte. Den Namen hat das Schema zugeschnitten.
export function offerFieldsChangeOf(
  stored: OfferFields,
  input: {
    readonly name?: string | undefined;
    readonly price_cents?: number | undefined;
    readonly weekdays?: readonly number[] | undefined;
    readonly holidays?: boolean | undefined;
    readonly order_types?: readonly OrderType[] | undefined;
  },
): OfferFieldsChange {
  const name = input.name ?? stored.name;
  const price = input.price_cents ?? stored.price_cents;
  const weekdays =
    input.weekdays === undefined ? [...stored.weekdays] : sortedWeekdays(input.weekdays);
  const holidays = input.holidays ?? stored.holidays;
  const orderTypes =
    input.order_types === undefined ? [...stored.order_types] : sortedOrderTypes(input.order_types);
  return {
    to: { name, price_cents: price, weekdays, holidays, order_types: orderTypes },
    name_changed: name !== stored.name,
    ...(price === stored.price_cents
      ? {}
      : { price_cents: { from: stored.price_cents, to: price } }),
    ...(sameList(weekdays, stored.weekdays)
      ? {}
      : { weekdays: { from: [...stored.weekdays], to: weekdays } }),
    ...(holidays === stored.holidays ? {} : { holidays: { from: stored.holidays, to: holidays } }),
    ...(sameList(orderTypes, stored.order_types)
      ? {}
      : { order_types: { from: [...stored.order_types], to: orderTypes } }),
  };
}
