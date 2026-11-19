import { assertMenuEditRole } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import {
  offerDraftOf,
  offerEntriesAfter,
  offerEntriesPatchOf,
  offerFieldsChangeOf,
  type OfferDraftInput,
  type StoredOfferEntry,
} from '../src/offer-maintenance-rule.js';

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
        holidays: false,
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

  // Feiertage (ADR 0065, Variante B): ohne Angabe nicht an Feiertagen; ohne Wochentag nur mit Feiertagen.
  it('takes holidays as given and without them as no holidays', () => {
    const plain = offerDraftOf(category([]));
    expect(plain.ok && plain.draft.holidays).toBe(false);
    const holidays = offerDraftOf({ ...category([]), holidays: true });
    expect(holidays.ok && holidays.draft.holidays).toBe(true);
  });

  it('accepts holidays only and rejects an offer without any day', () => {
    const holidaysOnly = offerDraftOf({ ...category([]), weekdays: [], holidays: true });
    expect(holidaysOnly.ok && holidaysOnly.draft.weekdays).toEqual([]);
    expect(offerDraftOf({ ...category([]), weekdays: [] })).toEqual({
      ok: false,
      error: 'no_days',
    });
    expect(offerDraftOf({ ...category([]), weekdays: [], holidays: false })).toEqual({
      ok: false,
      error: 'no_days',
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
        holidays: false,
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

// Aendern: Gerichte nur als Zugaenge und Abgaenge, geprueft gegen den gespeicherten Bestand plus Patch.
const ROW_1 = '77777777-7777-4777-8777-7777777777e1';
const ROW_2 = '77777777-7777-4777-8777-7777777777e2';
const ROW_3 = '77777777-7777-4777-8777-7777777777e3';

describe('offerEntriesPatchOf', () => {
  it('sorts additions and removals in small letters and takes the role from the fields', () => {
    expect(
      offerEntriesPatchOf({
        add_items: [
          { item_id: ITEM_B, size_id: null },
          { item_id: ITEM_A.toUpperCase(), size_id: SIZE_32.toUpperCase() },
        ],
        remove_items: [{ item_id: ITEM_C, size_id: SIZE_28 }],
      }),
    ).toEqual({
      ok: true,
      patch: {
        role: 'include',
        added: [
          { item_id: ITEM_A, size_id: SIZE_32, role: 'include' },
          { item_id: ITEM_B, size_id: null, role: 'include' },
        ],
        removed: [{ item_id: ITEM_C, size_id: SIZE_28, role: 'include' }],
      },
    });
    expect(offerEntriesPatchOf({ add_excluded_item_ids: [ITEM_B] })).toEqual({
      ok: true,
      patch: {
        role: 'exclude',
        added: [{ item_id: ITEM_B, size_id: null, role: 'exclude' }],
        removed: [],
      },
    });
    expect(offerEntriesPatchOf({})).toEqual({
      ok: true,
      patch: { role: null, added: [], removed: [] },
    });
  });

  it('rejects the same entry added and taken back as contradictory', () => {
    expect(
      offerEntriesPatchOf({
        add_excluded_item_ids: [ITEM_A],
        remove_excluded_item_ids: [ITEM_A.toUpperCase()],
      }),
    ).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('lets every size go and one size come for the same dish', () => {
    expect(
      offerEntriesPatchOf({
        remove_items: [{ item_id: ITEM_A, size_id: null }],
        add_items: [{ item_id: ITEM_A, size_id: SIZE_28 }],
      }),
    ).toMatchObject({ ok: true });
  });

  it('names the first fault: contradiction, then a removal twice, then an addition twice, then an overlap', () => {
    const removedTwice = [
      { item_id: ITEM_B, size_id: null },
      { item_id: ITEM_B, size_id: null },
    ];
    const addedTwice = [
      { item_id: ITEM_C, size_id: SIZE_28 },
      { item_id: ITEM_C, size_id: SIZE_28 },
    ];
    const overlapping = [
      { item_id: ITEM_A, size_id: null },
      { item_id: ITEM_A, size_id: SIZE_28 },
    ];
    expect(
      offerEntriesPatchOf({
        add_items: [...overlapping, ...addedTwice, { item_id: ITEM_B, size_id: null }],
        remove_items: removedTwice,
      }),
    ).toEqual({ ok: false, error: 'invalid_input' });
    expect(
      offerEntriesPatchOf({
        add_items: [...overlapping, ...addedTwice],
        remove_items: removedTwice,
      }),
    ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [ITEM_B] });
    expect(offerEntriesPatchOf({ add_items: [...overlapping, ...addedTwice] })).toEqual({
      ok: false,
      error: 'item_duplicate',
      item_ids: [ITEM_C],
    });
    expect(offerEntriesPatchOf({ add_items: overlapping })).toEqual({
      ok: false,
      error: 'overlapping_sizes',
      item_ids: [ITEM_A],
    });
  });
});

describe('offerEntriesAfter', () => {
  const stored: StoredOfferEntry[] = [
    { id: ROW_1, item_id: ITEM_A, size_id: SIZE_28, role: 'include' },
    { id: ROW_2, item_id: ITEM_B, size_id: null, role: 'include' },
  ];
  const patchOf = (input: Parameters<typeof offerEntriesPatchOf>[0]) => {
    const patched = offerEntriesPatchOf(input);
    if (!patched.ok) throw new Error(`test: patch rejected (${patched.error})`);
    return patched.patch;
  };

  it('archives the rows of the removals, sorted', () => {
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          remove_items: [
            { item_id: ITEM_B, size_id: null },
            { item_id: ITEM_A, size_id: SIZE_28 },
          ],
          add_items: [{ item_id: ITEM_C, size_id: null }],
        }),
        'include',
      ),
    ).toEqual({ ok: true, archive: [ROW_1, ROW_2] });
  });

  it('rejects every size next to a stored size, and a size next to a stored every size', () => {
    expect(
      offerEntriesAfter(
        stored,
        patchOf({ add_items: [{ item_id: ITEM_A, size_id: null }] }),
        'include',
      ),
    ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [ITEM_A] });
    expect(
      offerEntriesAfter(
        stored,
        patchOf({ add_items: [{ item_id: ITEM_B, size_id: SIZE_32 }] }),
        'include',
      ),
    ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [ITEM_B] });
  });

  it('accepts every size going and one size coming in the same patch', () => {
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          remove_items: [{ item_id: ITEM_B, size_id: null }],
          add_items: [{ item_id: ITEM_B, size_id: SIZE_32 }],
        }),
        'include',
      ),
    ).toEqual({ ok: true, archive: [ROW_2] });
  });

  it('keeps a list with one dish when the others go and one comes, and rejects an empty list', () => {
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          remove_items: [
            { item_id: ITEM_A, size_id: SIZE_28 },
            { item_id: ITEM_B, size_id: null },
          ],
          add_items: [{ item_id: ITEM_C, size_id: null }],
        }),
        'include',
      ),
    ).toEqual({ ok: true, archive: [ROW_1, ROW_2] });
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          remove_items: [
            { item_id: ITEM_A, size_id: SIZE_28 },
            { item_id: ITEM_B, size_id: null },
          ],
        }),
        'include',
      ),
    ).toEqual({ ok: false, error: 'no_items' });
    // Eine Kategorie ohne Ausnahmen ist ein gueltiges Angebot.
    expect(
      offerEntriesAfter(
        [{ id: ROW_3, item_id: ITEM_C, size_id: null, role: 'exclude' }],
        patchOf({ remove_excluded_item_ids: [ITEM_C] }),
        'exclude',
      ),
    ).toEqual({ ok: true, archive: [ROW_3] });
  });

  it('names the first fault: a missing removal, then an addition that stands, then an overlap', () => {
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          remove_items: [
            { item_id: ITEM_A, size_id: SIZE_28 },
            { item_id: ITEM_C, size_id: null },
          ],
          add_items: [{ item_id: ITEM_B, size_id: null }],
        }),
        'include',
      ),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          add_items: [
            { item_id: ITEM_B, size_id: null },
            { item_id: ITEM_A, size_id: null },
          ],
        }),
        'include',
      ),
    ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [ITEM_B] });
    expect(
      offerEntriesAfter(
        stored,
        patchOf({
          remove_items: [{ item_id: ITEM_B, size_id: null }],
          add_items: [{ item_id: ITEM_A, size_id: null }],
        }),
        'include',
      ),
    ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [ITEM_A] });
  });
});

describe('offerFieldsChangeOf', () => {
  const offer = {
    name: 'Pizzatag (erfunden)',
    price_cents: 700,
    weekdays: [1, 5],
    holidays: false,
    order_types: ['delivery', 'pickup', 'takeaway'],
  } as const;

  it('sees the same days and order types in another order as no change', () => {
    expect(
      offerFieldsChangeOf(offer, {
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [5, 1],
        order_types: ['takeaway', 'pickup', 'delivery'],
      }),
    ).toEqual({
      to: {
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [1, 5],
        holidays: false,
        order_types: ['delivery', 'pickup', 'takeaway'],
      },
      name_changed: false,
    });
  });

  it('names each changed value with before and after, sorted', () => {
    expect(
      offerFieldsChangeOf(offer, { price_cents: 650, weekdays: [3, 1], order_types: ['pickup'] }),
    ).toEqual({
      to: {
        name: 'Pizzatag (erfunden)',
        price_cents: 650,
        weekdays: [1, 3],
        holidays: false,
        order_types: ['pickup'],
      },
      name_changed: false,
      price_cents: { from: 700, to: 650 },
      weekdays: { from: [1, 5], to: [1, 3] },
      order_types: { from: ['delivery', 'pickup', 'takeaway'], to: ['pickup'] },
    });
    expect(offerFieldsChangeOf(offer, { name: 'Montagspizza (erfunden)' })).toMatchObject({
      name_changed: true,
      to: { name: 'Montagspizza (erfunden)' },
    });
  });

  it('names a change of the holidays with before and after, and the same value as no change', () => {
    expect(offerFieldsChangeOf(offer, { holidays: true, weekdays: [] })).toEqual({
      to: {
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [],
        holidays: true,
        order_types: ['delivery', 'pickup', 'takeaway'],
      },
      name_changed: false,
      weekdays: { from: [1, 5], to: [] },
      holidays: { from: false, to: true },
    });
    expect(offerFieldsChangeOf(offer, { holidays: false })).not.toHaveProperty('holidays');
  });
});
