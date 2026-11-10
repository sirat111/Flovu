import { describe, expect, it } from 'vitest';
import {
  AllergensSchema,
  ChangeMenuItemDetailsBodySchema,
  ChangeMenuItemDetailsInputSchema,
  ChangeMenuItemLegalBodySchema,
  ChangeMenuItemLegalInputSchema,
  MAX_ITEM_NUMBER_LENGTH,
  MAX_MENU_ITEM_NAME_LENGTH,
  MenuMaintenanceSchema,
  OrderEventTypeSchema,
} from '@fluvo/schemas';

// Name, Nummer und Kategorie eines Gerichts sowie Allergene und Steuersatz an der Grenze (FA-12). Allergene und
// Steuersatz gehen nur mit bestätigter Warnung durch: Der Body nennt den Stand, den die Warnung als „bisher“ gezeigt
// hat, und zwar genau für die Felder, die sich ändern sollen. Rolle und Akteur setzt der Server. Erfundene Testdaten.

const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const ITEM_ID = '33333333-3333-4333-8333-333333333333';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';

describe('ChangeMenuItemDetailsBodySchema', () => {
  it.each([
    ['a name', { name: 'Pizza Funghi (erfunden)' }],
    ['a number', { item_number: '23a' }],
    ['no number any more', { item_number: null }],
    ['a category', { category_id: CATEGORY_ID }],
    ['all three', { name: 'Pizza (erfunden)', item_number: '7', category_id: CATEGORY_ID }],
  ])('accepts %s', (_label, body) => {
    expect(ChangeMenuItemDetailsBodySchema.safeParse(body).success).toBe(true);
  });

  it('trims the name and the number', () => {
    expect(
      ChangeMenuItemDetailsBodySchema.parse({ name: '  Pizza (erfunden) ', item_number: ' 7 ' }),
    ).toEqual({ name: 'Pizza (erfunden)', item_number: '7' });
  });

  it.each([
    ['nothing to change', {}],
    ['an empty name', { name: '   ' }],
    ['a name that is too long', { name: 'x'.repeat(MAX_MENU_ITEM_NAME_LENGTH + 1) }],
    ['a NUL character in the name', { name: 'Pizza\u0000Ei' }],
    ['an empty number (null removes it)', { item_number: ' ' }],
    ['a number that is too long', { item_number: '1'.repeat(MAX_ITEM_NUMBER_LENGTH + 1) }],
    ['a category that is no id', { category_id: 'pizza' }],
    ['a role', { name: 'Pizza (erfunden)', role: 'owner' }],
    ['an actor', { name: 'Pizza (erfunden)', actor: OWNER }],
    ['an item id', { name: 'Pizza (erfunden)', item_id: ITEM_ID }],
    ['allergens, which have their own way', { allergens: ['gluten'] }],
  ])('rejects %s', (_label, body) => {
    expect(ChangeMenuItemDetailsBodySchema.safeParse(body).success).toBe(false);
  });

  it('is the core input without role, actor and item', () => {
    expect(
      ChangeMenuItemDetailsInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        name: 'Pizza (erfunden)',
      }).success,
    ).toBe(true);
    expect(
      ChangeMenuItemDetailsInputSchema.safeParse({ role: 'owner', actor: OWNER, item_id: ITEM_ID })
        .success,
    ).toBe(false);
  });
});

describe('ChangeMenuItemLegalBodySchema', () => {
  const confirmed = (before: Record<string, unknown>) => ({ confirmed: true, ...before });

  it('accepts new allergens with the confirmed warning naming the allergens before', () => {
    expect(
      ChangeMenuItemLegalBodySchema.safeParse({
        allergens: ['gluten', 'milk', 'mustard'],
        warning: confirmed({ allergens_before: ['gluten', 'milk'] }),
      }).success,
    ).toBe(true);
  });

  it('accepts a new tax rate, and both together', () => {
    expect(
      ChangeMenuItemLegalBodySchema.safeParse({
        tax_rate: 'standard',
        warning: confirmed({ tax_rate_before: 'reduced' }),
      }).success,
    ).toBe(true);
    expect(
      ChangeMenuItemLegalBodySchema.safeParse({
        allergens: [],
        tax_rate: 'standard',
        warning: confirmed({ allergens_before: ['milk'], tax_rate_before: 'reduced' }),
      }).success,
    ).toBe(true);
  });

  it.each([
    ['no warning at all', { allergens: ['gluten'] }],
    [
      'a warning that is not confirmed',
      { allergens: ['gluten'], warning: { confirmed: false, allergens_before: [] } },
    ],
    [
      'a warning without the allergens before',
      { allergens: ['gluten'], warning: { confirmed: true } },
    ],
    [
      'a warning without the tax rate before',
      { tax_rate: 'standard', warning: { confirmed: true, allergens_before: [] } },
    ],
    [
      'a before value for a field that does not change',
      {
        allergens: ['gluten'],
        warning: { confirmed: true, allergens_before: [], tax_rate_before: 'reduced' },
      },
    ],
    ['nothing to change', { warning: { confirmed: true } }],
    [
      'an allergen outside the list of 14',
      { allergens: ['nightshade'], warning: { confirmed: true, allergens_before: [] } },
    ],
    [
      'an allergen twice',
      { allergens: ['milk', 'milk'], warning: { confirmed: true, allergens_before: [] } },
    ],
    [
      'an unknown tax rate',
      { tax_rate: 'zero', warning: { confirmed: true, tax_rate_before: 'reduced' } },
    ],
    [
      'a role',
      {
        tax_rate: 'standard',
        warning: { confirmed: true, tax_rate_before: 'reduced' },
        role: 'owner',
      },
    ],
    [
      'a foreign field in the warning',
      { tax_rate: 'standard', warning: { confirmed: true, tax_rate_before: 'reduced', by: 'x' } },
    ],
  ])('rejects %s', (_label, body) => {
    expect(ChangeMenuItemLegalBodySchema.safeParse(body).success).toBe(false);
  });

  it('is the core input without role, actor and item, with the same rules', () => {
    const base = { role: 'owner', actor: OWNER, item_id: ITEM_ID };
    expect(
      ChangeMenuItemLegalInputSchema.safeParse({
        ...base,
        tax_rate: 'standard',
        warning: { confirmed: true, tax_rate_before: 'reduced' },
      }).success,
    ).toBe(true);
    expect(
      ChangeMenuItemLegalInputSchema.safeParse({ ...base, tax_rate: 'standard' }).success,
    ).toBe(false);
  });
});

describe('AllergensSchema', () => {
  it('takes all 14 allergens and no list longer than that', () => {
    const all = [
      'gluten',
      'crustaceans',
      'eggs',
      'fish',
      'peanuts',
      'soybeans',
      'milk',
      'nuts',
      'celery',
      'mustard',
      'sesame',
      'sulphites',
      'lupin',
      'molluscs',
    ];
    expect(AllergensSchema.safeParse(all).success).toBe(true);
    expect(AllergensSchema.safeParse([...all, 'gluten']).success).toBe(false);
  });
});

describe('MenuMaintenanceSchema with tax rate and allergens of the dishes on the menu', () => {
  it('carries tax rate and allergens per dish on the menu', () => {
    const read = MenuMaintenanceSchema.parse({
      categories: [],
      archived: [],
      items: [{ id: ITEM_ID, tax_rate: 'reduced', allergens: ['gluten', 'milk'] }],
    });
    // Ohne Liste der entfernten Extras und der Groessenpreise (aelterer Server) ist keines bekannt.
    expect(read.items).toEqual([
      {
        id: ITEM_ID,
        tax_rate: 'reduced',
        allergens: ['gluten', 'milk'],
        removed_options: [],
      },
    ]);
  });

  it('reads an answer without the list as no known dishes', () => {
    expect(MenuMaintenanceSchema.parse({ categories: [], archived: [] }).items).toEqual([]);
  });

  it('rejects an unknown allergen or a name in the entry', () => {
    expect(
      MenuMaintenanceSchema.safeParse({
        categories: [],
        archived: [],
        items: [{ id: ITEM_ID, tax_rate: 'reduced', allergens: ['nightshade'] }],
      }).success,
    ).toBe(false);
    expect(
      MenuMaintenanceSchema.safeParse({
        categories: [],
        archived: [],
        items: [{ id: ITEM_ID, tax_rate: 'reduced', allergens: [], name: 'Pizza (erfunden)' }],
      }).success,
    ).toBe(false);
  });
});

describe('event type for name, number and category', () => {
  it('knows menu_item.details_changed', () => {
    expect(OrderEventTypeSchema.safeParse('menu_item.details_changed').success).toBe(true);
  });
});
