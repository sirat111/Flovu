import { describe, expect, it } from 'vitest';
import {
  ArchivedMenuItemSchema,
  AssignMenuItemPriceSizeBodySchema,
  AssignMenuItemPriceSizeInputSchema,
  ChangeMenuItemDetailsBodySchema,
  ChangeMenuItemDetailsInputSchema,
  MenuConflictResponseSchema,
  MenuItemDetailsPayloadSchema,
  MenuItemPriceSizeAssignedPayloadSchema,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogEntrySchema,
  SetMenuItemSinglePriceBodySchema,
  SetMenuItemSinglePriceInputSchema,
} from '@fluvo/schemas';

// Umhaengen, Umwandeln und Bepreisen (ADR 0054, Nachtrag): Die Rueckfrage nennt die wegfallenden Preise als IDs, das
// Umwandeln nur die Groesse, das Bepreisen Preis und Aufpreise. Rolle und Akteur nie aus dem Body. Das Protokoll liest
// aeltere Ereignisse ohne die neuen Felder als „nichts gewandert“. Erfundene IDs.

const ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const OTHER = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const THIRD = '0c0c0c0c-0c0c-4c0c-8c0c-000000000003';
const owner = { role: 'owner', actor: 'user:0c0c0c0c-0c0c-4c0c-8c0c-000000000009' } as const;

describe('moving a dish with its size prices', () => {
  it('takes the confirmed prices that fall away, only together with a category', () => {
    expect(
      ChangeMenuItemDetailsBodySchema.parse({ category_id: ID, dropped_variant_ids: [OTHER] })
        .dropped_variant_ids,
    ).toEqual([OTHER]);
    expect(
      ChangeMenuItemDetailsBodySchema.safeParse({ name: 'Pizza', dropped_variant_ids: [OTHER] })
        .success,
    ).toBe(false);
    expect(
      ChangeMenuItemDetailsInputSchema.safeParse({
        ...owner,
        item_id: ID,
        category_id: OTHER,
        dropped_variant_ids: [THIRD, THIRD.toUpperCase()],
      }).success,
    ).toBe(false);
  });

  it('reads the prices that would fall away from a refused move, also none', () => {
    expect(
      MenuConflictResponseSchema.parse({
        ok: false,
        error: 'confirmation_stale',
        dropped_variant_ids: [OTHER],
      }),
    ).toEqual({ error: 'confirmation_stale', dropped_variant_ids: [OTHER] });
    expect(
      MenuConflictResponseSchema.parse({ error: 'confirmation_stale', dropped_variant_ids: [] })
        .dropped_variant_ids,
    ).toEqual([]);
  });

  it('reads an older details event as nothing moved and nothing dropped', () => {
    expect(
      MenuItemDetailsPayloadSchema.parse({
        item_id: ID,
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
      }),
    ).toMatchObject({ variants_moved: [], variants_archived: [] });
    expect(
      MenuItemDetailsPayloadSchema.parse({
        item_id: ID,
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
        variants_moved: [{ variant_id: OTHER, size_from: ID, size_to: THIRD }],
        variants_archived: [THIRD],
      }),
    ).toMatchObject({
      variants_moved: [{ variant_id: OTHER, size_from: ID, size_to: THIRD }],
      variants_archived: [THIRD],
    });
  });
});

describe('turning the single price into a size', () => {
  it('names only the size; role and actor never come from the body', () => {
    expect(AssignMenuItemPriceSizeBodySchema.parse({ size_id: ID })).toEqual({ size_id: ID });
    expect(AssignMenuItemPriceSizeBodySchema.safeParse({ size_id: ID, ...owner }).success).toBe(
      false,
    );
    expect(
      AssignMenuItemPriceSizeInputSchema.safeParse({ ...owner, item_id: ID, size_id: OTHER })
        .success,
    ).toBe(true);
  });

  it('is its own event under menu, carrying only IDs', () => {
    expect(OrderEventTypeSchema.safeParse('menu_item.price_size_assigned').success).toBe(true);
    expect(OWNER_LOG_AREA['menu_item.price_size_assigned']).toBe('menu');
    expect(
      MenuItemPriceSizeAssignedPayloadSchema.safeParse({
        item_id: ID,
        variant_id: OTHER,
        size_from: null,
        size_to: THIRD,
      }).success,
    ).toBe(true);
    expect(
      MenuItemPriceSizeAssignedPayloadSchema.safeParse({
        item_id: ID,
        variant_id: OTHER,
        size_from: null,
        size_to: 'Party',
      }).success,
    ).toBe(false);
  });
});

describe('pricing a dish taken off the menu', () => {
  it('takes a single price with the surcharges of its extras', () => {
    expect(
      SetMenuItemSinglePriceBodySchema.parse({
        price_cents: 990,
        surcharges: [{ option_id: ID, surcharge_cents: 100 }],
      }),
    ).toEqual({ price_cents: 990, surcharges: [{ option_id: ID, surcharge_cents: 100 }] });
    expect(SetMenuItemSinglePriceBodySchema.safeParse({ price_cents: 9.5 }).success).toBe(false);
    expect(
      SetMenuItemSinglePriceInputSchema.safeParse({
        ...owner,
        item_id: ID,
        price_cents: 990,
        surcharges: [
          { option_id: ID, surcharge_cents: 100 },
          { option_id: ID, surcharge_cents: 200 },
        ],
      }).success,
    ).toBe(false);
  });

  it('lists the active extras of a dish taken off the menu', () => {
    expect(
      ArchivedMenuItemSchema.parse({
        id: ID,
        name: 'Pizza Funghi (erfunden)',
        item_number: null,
        category_id: OTHER,
        archived_at: '2026-11-11T10:00:00.000Z',
        variants: [],
        options: [{ id: THIRD, name: 'Käse (erfunden)' }],
      }).options,
    ).toEqual([{ id: THIRD, name: 'Käse (erfunden)' }]);
  });
});

describe('owner log of moved and assigned prices', () => {
  const entry = {
    id: ID,
    at: '2026-11-11T10:00:00.000Z',
    area: 'menu',
    actor: { kind: 'staff', name: 'Inhaberin (erfunden)', role: 'owner' },
    warning_confirmed: false,
  };

  it('names the sizes that fell away and the size a single price became', () => {
    for (const change of [
      {
        type: 'menu_item.details_changed',
        item: 'Pizza Salami',
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
        dropped_sizes: ['Party', null],
      },
      { type: 'menu_item.price_size_assigned', item: 'Pizza Salami', size: 'groß' },
      { type: 'menu_item.price_size_assigned', item: null, size: null },
    ]) {
      expect(OwnerLogEntrySchema.safeParse({ ...entry, change }).success).toBe(true);
    }
  });
});
