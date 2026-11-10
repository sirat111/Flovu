import { describe, expect, it } from 'vitest';
import {
  CategorySizeArchivedPayloadSchema,
  CreateCategorySizeBodySchema,
  CreateCategorySizeResponseSchema,
  MenuConflictResponseSchema,
  SetMenuItemSizePriceResponseSchema,
  MaintenanceCategorySchema,
  MaintenanceItemSchema,
  MenuItemPricePayloadSchema,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogEntrySchema,
  RemoveMenuItemSizePriceBodySchema,
  SetMenuItemSizePriceBodySchema,
  SizeLeavesItemWithoutPriceSchema,
} from '@fluvo/schemas';

// Groessen der Kategorie und Preis je Groesse (ADR 0054): Name vereinheitlicht, Rolle und Akteur nie aus dem Body,
// Aufpreise je Extra hoechstens einmal, Protokoll nur mit IDs und Cent.

const ID = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const OTHER = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';

describe('size bodies', () => {
  it('normalises the name of a new size and needs a key', () => {
    expect(
      CreateCategorySizeBodySchema.parse({ name: '  Party   Pizza ', idempotency_key: 'k-1' }).name,
    ).toBe('Party Pizza');
    expect(CreateCategorySizeBodySchema.safeParse({ name: 'Party' }).success).toBe(false);
    expect(
      CreateCategorySizeBodySchema.safeParse({ name: 'Party', idempotency_key: 'k', role: 'owner' })
        .success,
    ).toBe(false);
  });

  it('refuses „Standard“ as a size name in any spelling: that is the single price', () => {
    for (const name of ['Standard', ' standard ', 'STANDARD']) {
      expect(CreateCategorySizeBodySchema.safeParse({ name, idempotency_key: 'k-1' }).success).toBe(
        false,
      );
    }
    expect(
      CreateCategorySizeBodySchema.safeParse({ name: 'Standardpizza', idempotency_key: 'k-1' })
        .success,
    ).toBe(true);
  });

  it('takes a price in cents with at most one surcharge per extra', () => {
    const body = {
      size_id: ID,
      price_cents: 1890,
      surcharges: [{ option_id: OTHER, surcharge_cents: 0 }],
    };
    expect(SetMenuItemSizePriceBodySchema.safeParse(body).success).toBe(true);
    expect(
      SetMenuItemSizePriceBodySchema.safeParse({ size_id: ID, price_cents: 1890 }).success,
    ).toBe(true);
    expect(SetMenuItemSizePriceBodySchema.safeParse({ ...body, price_cents: 1.5 }).success).toBe(
      false,
    );
    expect(
      SetMenuItemSizePriceBodySchema.safeParse({
        ...body,
        surcharges: [
          { option_id: OTHER, surcharge_cents: 1 },
          { option_id: OTHER.toUpperCase(), surcharge_cents: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(SetMenuItemSizePriceBodySchema.safeParse({ ...body, item_id: ID }).success).toBe(false);
    expect(RemoveMenuItemSizePriceBodySchema.safeParse({ size_id: ID }).success).toBe(true);
  });

  // Gelesene IDs pruefen nur die Form, nicht Version und Variante: Was gespeichert ist, kommt so zurueck.
  it('reads every stored id in answers, also one that is not a random uuid', () => {
    const stored = '11111111-1111-1111-1111-111111111111';
    expect(CreateCategorySizeResponseSchema.safeParse({ ok: true, sizeId: stored }).success).toBe(
      true,
    );
    expect(
      SetMenuItemSizePriceResponseSchema.safeParse({ ok: true, changed: true, variantId: stored })
        .success,
    ).toBe(true);
    expect(
      SizeLeavesItemWithoutPriceSchema.safeParse({
        ok: false,
        error: 'would_leave_item_without_price',
        item_ids: [stored],
      }).success,
    ).toBe(true);
    expect(
      MenuConflictResponseSchema.safeParse({
        error: 'would_leave_item_without_price',
        item_ids: [stored],
      }).success,
    ).toBe(true);
  });

  it('names the dishes that would lose their last price', () => {
    expect(
      SizeLeavesItemWithoutPriceSchema.safeParse({
        ok: false,
        error: 'would_leave_item_without_price',
        item_ids: [ID],
      }).success,
    ).toBe(true);
  });
});

describe('maintenance read with sizes', () => {
  it('lists the sizes of a category and which price is which size', () => {
    expect(
      MaintenanceCategorySchema.parse({
        id: ID,
        name: 'Pizza',
        sizes: [{ id: OTHER, name: 'Party', priced_items: 0, sole_items: 0 }],
      }).sizes,
    ).toEqual([{ id: OTHER, name: 'Party', priced_items: 0, sole_items: 0 }]);
    expect(
      MaintenanceItemSchema.parse({
        id: ID,
        tax_rate: 'reduced',
        allergens: [],
        sizes: [{ variant_id: OTHER, size_id: ID }],
      }).sizes,
    ).toEqual([{ variant_id: OTHER, size_id: ID }]);
  });
});

describe('size events', () => {
  it.each([
    'menu_category_size.created',
    'menu_category_size.renamed',
    'menu_category_size.moved',
    'menu_category_size.archived',
    'menu_item.price_removed',
  ] as const)('knows %s under menu', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
    expect(OWNER_LOG_AREA[type]).toBe('menu');
  });

  it('reads a price set for the first time and an archived size with its prices', () => {
    expect(
      MenuItemPricePayloadSchema.safeParse({ item_id: ID, variant_id: OTHER, from: null, to: 1890 })
        .success,
    ).toBe(true);
    expect(
      CategorySizeArchivedPayloadSchema.safeParse({
        category_id: ID,
        size_id: OTHER,
        variant_ids: [ID],
      }).success,
    ).toBe(true);
  });

  it('reads owner log entries of sizes and prices', () => {
    const entry = {
      id: ID,
      at: '2026-11-10T10:00:00.000Z',
      area: 'menu',
      actor: { kind: 'staff', name: 'Inhaberin (erfunden)', role: 'owner' },
      warning_confirmed: false,
    };
    const changes = [
      { type: 'menu_category_size.created', category: 'Pizza', size: 'Party' },
      { type: 'menu_category_size.archived', category: null, size: null },
      {
        type: 'menu_category_size.moved',
        category: 'Pizza',
        size: 'Party',
        from_position: 3,
        to_position: 0,
      },
      { type: 'menu_item.price_removed', item: 'Pizza Salami', variant: 'Party' },
      {
        type: 'menu_item.price_changed',
        item: 'Pizza Salami',
        variant: 'Party',
        from_cents: null,
        to_cents: 1890,
      },
    ];
    for (const change of changes) {
      expect(OwnerLogEntrySchema.safeParse({ ...entry, change }).success).toBe(true);
    }
  });
});
