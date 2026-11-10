import { describe, expect, it } from 'vitest';
import {
  CreateMenuCategoryBodySchema,
  CreateMenuCategoryInputSchema,
  CreateMenuCategoryResponseSchema,
  MAX_MENU_CATEGORY_NAME_LENGTH,
  MaintenanceCategorySchema,
  MenuCategoryActionBodySchema,
  MenuCategoryActionInputSchema,
  MenuCategoryCommandResponseSchema,
  MenuCategoryMovedPayloadSchema,
  MenuCategoryNameSchema,
  MenuCategoryRefPayloadSchema,
  MoveMenuCategoryBodySchema,
  MoveMenuCategoryInputSchema,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogEntrySchema,
  ownerLogTypesOf,
  RenameMenuCategoryBodySchema,
  RenameMenuCategoryInputSchema,
} from '@fluvo/schemas';

// Kategorien der Karte (FA-12): Name normalisiert, Rolle und Akteur nie aus dem Body, Position ab 0, Protokoll nur mit
// IDs und Plaetzen.

const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000301';
const CATEGORY_ID = '5c0a1e00-0000-4000-8000-000000000301';
const KEY = 'device-1:cat-1';

describe('MenuCategoryNameSchema', () => {
  it('trims, folds inner whitespace to one space and composes umlauts', () => {
    expect(MenuCategoryNameSchema.parse('  Dessert   und  Eis ')).toBe('Dessert und Eis');
    // „Getränke" mit zerlegtem „ä" (a + U+0308) wird zur zusammengesetzten Form.
    expect(MenuCategoryNameSchema.parse('Getränke')).toBe('Getränke');
  });

  it('rejects an empty name, control characters and overlong names', () => {
    expect(MenuCategoryNameSchema.safeParse('   ').success).toBe(false);
    expect(MenuCategoryNameSchema.safeParse('Des\u0000sert').success).toBe(false);
    expect(MenuCategoryNameSchema.safeParse('Des\nsert').success).toBe(false);
    expect(
      MenuCategoryNameSchema.safeParse('x'.repeat(MAX_MENU_CATEGORY_NAME_LENGTH)).success,
    ).toBe(true);
    expect(
      MenuCategoryNameSchema.safeParse('x'.repeat(MAX_MENU_CATEGORY_NAME_LENGTH + 1)).success,
    ).toBe(false);
  });
});

describe('category inputs', () => {
  const who = { role: 'owner', actor: ACTOR };

  it('takes role and actor in the core input', () => {
    expect(CreateMenuCategoryInputSchema.safeParse({ ...who, name: 'Dessert' }).success).toBe(true);
    expect(
      CreateMenuCategoryInputSchema.safeParse({ ...who, name: 'Dessert', idempotency_key: KEY })
        .success,
    ).toBe(true);
    expect(
      RenameMenuCategoryInputSchema.safeParse({ ...who, category_id: CATEGORY_ID, name: 'Eis' })
        .success,
    ).toBe(true);
    expect(
      MoveMenuCategoryInputSchema.safeParse({ ...who, category_id: CATEGORY_ID, position: 0 })
        .success,
    ).toBe(true);
    expect(
      MenuCategoryActionInputSchema.safeParse({ ...who, category_id: CATEGORY_ID }).success,
    ).toBe(true);
  });

  it('accepts a position from 0 only as a whole number', () => {
    const base = { ...who, category_id: CATEGORY_ID };
    expect(MoveMenuCategoryInputSchema.safeParse({ ...base, position: -1 }).success).toBe(false);
    expect(MoveMenuCategoryInputSchema.safeParse({ ...base, position: 1.5 }).success).toBe(false);
  });

  it('never takes role or actor from a route body, and creating needs a key', () => {
    expect(
      CreateMenuCategoryBodySchema.safeParse({ name: 'Dessert', idempotency_key: KEY }),
    ).toEqual({ success: true, data: { name: 'Dessert', idempotency_key: KEY } });
    expect(CreateMenuCategoryBodySchema.safeParse({ name: 'Dessert' }).success).toBe(false);
    expect(
      CreateMenuCategoryBodySchema.safeParse({
        name: 'Dessert',
        idempotency_key: KEY,
        role: 'owner',
      }).success,
    ).toBe(false);
    expect(RenameMenuCategoryBodySchema.safeParse({ name: 'Eis' }).success).toBe(true);
    expect(RenameMenuCategoryBodySchema.safeParse({ name: 'Eis', actor: ACTOR }).success).toBe(
      false,
    );
    expect(MoveMenuCategoryBodySchema.safeParse({ position: 2 }).success).toBe(true);
    expect(MoveMenuCategoryBodySchema.safeParse({ position: 2, role: 'owner' }).success).toBe(
      false,
    );
    expect(MenuCategoryActionBodySchema.safeParse({}).success).toBe(true);
    expect(MenuCategoryActionBodySchema.safeParse({ category_id: CATEGORY_ID }).success).toBe(
      false,
    );
  });

  it('answers with the new id or with changed', () => {
    expect(
      CreateMenuCategoryResponseSchema.safeParse({ ok: true, categoryId: CATEGORY_ID }).success,
    ).toBe(true);
    expect(MenuCategoryCommandResponseSchema.safeParse({ ok: true, changed: false }).success).toBe(
      true,
    );
  });
});

describe('MaintenanceCategorySchema', () => {
  it('counts the dishes of a category, those taken off the menu included', () => {
    expect(
      MaintenanceCategorySchema.parse({ id: CATEGORY_ID, name: 'Pizza', item_count: 3 }),
    ).toEqual({ id: CATEGORY_ID, name: 'Pizza', item_count: 3 });
    expect(
      MaintenanceCategorySchema.safeParse({ id: CATEGORY_ID, name: 'Pizza', item_count: -1 })
        .success,
    ).toBe(false);
  });

  it('knows no count from an older server instead of claiming the category is empty', () => {
    expect(MaintenanceCategorySchema.parse({ id: CATEGORY_ID, name: 'Pizza' }).item_count).toBe(
      undefined,
    );
  });
});

describe('category events', () => {
  const TYPES = [
    'menu_category.created',
    'menu_category.renamed',
    'menu_category.moved',
    'menu_category.archived',
  ] as const;

  it.each(TYPES)('knows %s and shows it in the owner log under menu', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
    expect(OWNER_LOG_AREA[type]).toBe('menu');
    expect(ownerLogTypesOf('menu')).toContain(type);
  });

  it('reads the payloads with ids and places only', () => {
    expect(MenuCategoryRefPayloadSchema.safeParse({ category_id: CATEGORY_ID }).success).toBe(true);
    expect(
      MenuCategoryMovedPayloadSchema.safeParse({ category_id: CATEGORY_ID, from: 3, to: 0 })
        .success,
    ).toBe(true);
    expect(
      MenuCategoryMovedPayloadSchema.safeParse({ category_id: CATEGORY_ID, from: -1, to: 0 })
        .success,
    ).toBe(false);
  });

  it('reads an owner log entry of a category with its name and places', () => {
    const entry = {
      id: CATEGORY_ID,
      at: '2026-11-10T10:00:00.000Z',
      area: 'menu',
      actor: { kind: 'staff', name: 'Inhaberin (erfunden)', role: 'owner' },
      warning_confirmed: false,
    };
    const changes = [
      { type: 'menu_category.created', category: 'Dessert' },
      { type: 'menu_category.renamed', category: 'Nachtisch' },
      { type: 'menu_category.archived', category: null },
      { type: 'menu_category.moved', category: 'Dessert', from_position: 3, to_position: 0 },
    ];
    for (const change of changes) {
      expect(OwnerLogEntrySchema.safeParse({ ...entry, change }).success).toBe(true);
    }
  });
});
