import { assertMenuEditRole } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { offerDraftOf, type OfferDraftInput } from '../src/offer-maintenance-rule.js';

// Reine Pflegeregel der Tagespreis-Angebote (ADR 0065 Punkt 2): Was gespeichert wird, ist eindeutig und sortiert. Die
// Kategorie-Auswahl schreibt Ausnahmen (`exclude`), die Liste einzelne Gerichte (`include`). Ein Gericht steht nicht
// zugleich mit „jede Groesse“ und einer bestimmten Groesse, und nichts steht doppelt. Ohne DB, ohne Uhr.

const CATEGORY = '77777777-7777-4777-8777-777777777701';
const SIZE_28 = '77777777-7777-4777-8777-777777777702';
const SIZE_32 = '77777777-7777-4777-8777-777777777703';
const ITEM_A = '77777777-7777-4777-8777-77777777770a';
const ITEM_B = '77777777-7777-4777-8777-77777777770b';
const ITEM_C = '77777777-7777-4777-8777-77777777770c';

const BASE = {
  name: 'Pizzatag (erfunden)',
  price_cents: 700,
  weekdays: [5, 1, 3],
  order_types: ['takeaway', 'delivery'],
  active: true,
} as const;

function category(excluded: readonly string[], size: string | null = SIZE_28): OfferDraftInput {
  return {
    ...BASE,
    selection: {
      mode: 'category',
      category_id: CATEGORY,
      size_id: size,
      excluded_item_ids: excluded,
    },
  };
}

function list(
  items: readonly { readonly item_id: string; readonly size_id: string | null }[],
): OfferDraftInput {
  return { ...BASE, selection: { mode: 'items', items } };
}

describe('offerDraftOf', () => {
  it('sorts weekdays ascending and order types in the order of the schema', () => {
    const result = offerDraftOf(category([]));
    expect(result.ok && result.draft.weekdays).toEqual([1, 3, 5]);
    expect(result.ok && result.draft.order_types).toEqual(['delivery', 'takeaway']);
    const all = offerDraftOf({ ...category([]), order_types: ['takeaway', 'pickup', 'delivery'] });
    expect(all.ok && all.draft.order_types).toEqual(['delivery', 'pickup', 'takeaway']);
  });

  it('writes a category selection as exceptions of whole dishes', () => {
    expect(offerDraftOf(category([ITEM_B, ITEM_A]))).toEqual({
      ok: true,
      draft: {
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [1, 3, 5],
        order_types: ['delivery', 'takeaway'],
        active: true,
        category_id: CATEGORY,
        size_id: SIZE_28,
        entries: [
          { item_id: ITEM_A, size_id: null, role: 'exclude' },
          { item_id: ITEM_B, size_id: null, role: 'exclude' },
        ],
      },
    });
  });

  it('keeps a category without a size as every variant', () => {
    const result = offerDraftOf(category([], null));
    expect(result.ok && result.draft).toMatchObject({
      category_id: CATEGORY,
      size_id: null,
      entries: [],
    });
  });

  it('writes a list as included dishes, several sizes of one dish as several entries', () => {
    const result = offerDraftOf(
      list([
        { item_id: ITEM_B, size_id: SIZE_32 },
        { item_id: ITEM_C, size_id: null },
        { item_id: ITEM_B, size_id: SIZE_28 },
      ]),
    );
    expect(result).toEqual({
      ok: true,
      draft: {
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [1, 3, 5],
        order_types: ['delivery', 'takeaway'],
        active: true,
        category_id: null,
        size_id: null,
        entries: [
          { item_id: ITEM_B, size_id: SIZE_28, role: 'include' },
          { item_id: ITEM_B, size_id: SIZE_32, role: 'include' },
          { item_id: ITEM_C, size_id: null, role: 'include' },
        ],
      },
    });
  });

  it('compares ids without regard to case and stores them in small letters', () => {
    const result = offerDraftOf(
      list([{ item_id: ITEM_A.toUpperCase(), size_id: SIZE_28.toUpperCase() }]),
    );
    expect(result.ok && result.draft.entries).toEqual([
      { item_id: ITEM_A, size_id: SIZE_28, role: 'include' },
    ]);
    const cat = offerDraftOf({
      ...category([ITEM_A.toUpperCase()]),
      selection: {
        mode: 'category',
        category_id: CATEGORY.toUpperCase(),
        size_id: SIZE_28.toUpperCase(),
        excluded_item_ids: [ITEM_A.toUpperCase()],
      },
    });
    expect(cat.ok && [cat.draft.category_id, cat.draft.size_id]).toEqual([CATEGORY, SIZE_28]);
    expect(
      offerDraftOf(
        list([
          { item_id: ITEM_A, size_id: null },
          { item_id: ITEM_A.toUpperCase(), size_id: null },
        ]),
      ),
    ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [ITEM_A] });
  });

  it('rejects a list without a dish', () => {
    expect(offerDraftOf(list([]))).toEqual({ ok: false, error: 'no_items' });
  });

  it('rejects a dish with every size and a certain size, naming the dishes', () => {
    expect(
      offerDraftOf(
        list([
          { item_id: ITEM_C, size_id: SIZE_28 },
          { item_id: ITEM_A, size_id: SIZE_28 },
          { item_id: ITEM_C, size_id: null },
          { item_id: ITEM_A, size_id: null },
          { item_id: ITEM_B, size_id: SIZE_28 },
        ]),
      ),
    ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [ITEM_A, ITEM_C] });
  });

  it('rejects the same entry twice, in a list and among the exceptions', () => {
    expect(
      offerDraftOf(
        list([
          { item_id: ITEM_B, size_id: SIZE_28 },
          { item_id: ITEM_B, size_id: SIZE_28 },
        ]),
      ),
    ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [ITEM_B] });
    expect(offerDraftOf(category([ITEM_C, ITEM_A, ITEM_C]))).toEqual({
      ok: false,
      error: 'item_duplicate',
      item_ids: [ITEM_C],
    });
  });

  it('keeps the name as the schema trimmed it', () => {
    const result = offerDraftOf({ ...category([]), name: 'Pizza Montag' });
    expect(result.ok && result.draft.name).toBe('Pizza Montag');
  });
});

describe('who may maintain offers', () => {
  it('lets the owner and not the order desk', () => {
    expect(assertMenuEditRole('owner', 'edit_offers')).toEqual({ ok: true });
    expect(assertMenuEditRole('annahme', 'edit_offers')).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
