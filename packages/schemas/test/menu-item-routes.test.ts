import { describe, expect, it } from 'vitest';
import {
  ChangeMenuItemPricesBodySchema,
  CreateMenuItemBodySchema,
  CreateMenuItemInputSchema,
  CreateMenuItemResponseSchema,
  MAX_MENU_ITEM_NAME_LENGTH,
  MAX_MENU_ITEM_SIZES,
  MenuItemActionBodySchema,
  MenuItemCommandResponseSchema,
  MenuMaintenanceSchema,
  SetMenuItemAvailabilityBodySchema,
} from '@fluvo/schemas';

// Grenze der Kartenpflege über HTTP: Die Bodies sind aus den Kern-Eingaben abgeleitet, ohne Rolle und Akteur
// (die setzt der Server aus der Sitzung). Anlegen trägt einen Idempotenz-Schlüssel, damit eine Wiederholung nach
// verlorener Antwort kein zweites Gericht anlegt. Erfundene Testdaten.

const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_VARIANT_ID = '44444444-4444-4444-8444-444444444444';
const KEY = '5f0c6a3e-9d1b-4c2a-8e7f-1a2b3c4d5e6f';

describe('CreateMenuItemBodySchema', () => {
  const valid = {
    category_id: CATEGORY_ID,
    name: 'Pizza Spezial (erfunden)',
    tax_rate: 'reduced',
    prices: [{ size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: 850 }],
    idempotency_key: KEY,
  };

  it('accepts sizes with prices and a key', () => {
    expect(CreateMenuItemBodySchema.safeParse(valid).success).toBe(true);
  });

  it('accepts one price without sizes', () => {
    expect(
      CreateMenuItemBodySchema.safeParse({ ...valid, prices: [], default_price_cents: 950 })
        .success,
    ).toBe(true);
  });

  it('accepts no price at all, so the core can answer price_missing', () => {
    expect(CreateMenuItemBodySchema.safeParse({ ...valid, prices: [] }).success).toBe(true);
  });

  it('requires the idempotency key', () => {
    const { idempotency_key: _key, ...rest } = valid;
    expect(CreateMenuItemBodySchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ['role', { role: 'owner' }],
    ['actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000001' }],
    ['tenant_id', { tenant_id: '11111111-1111-4111-8111-111111111111' }],
  ])('rejects the foreign field %s', (_label, field) => {
    expect(CreateMenuItemBodySchema.safeParse({ ...valid, ...field }).success).toBe(false);
  });

  it('rejects sizes and a single price at once', () => {
    expect(CreateMenuItemBodySchema.safeParse({ ...valid, default_price_cents: 900 }).success).toBe(
      false,
    );
  });

  it('rejects the same size twice', () => {
    const twice = [
      { size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: 800 },
      { size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: 900 },
    ];
    expect(CreateMenuItemBodySchema.safeParse({ ...valid, prices: twice }).success).toBe(false);
  });

  it('rejects a size given by name instead of id (sizes belong to the category)', () => {
    expect(
      CreateMenuItemBodySchema.safeParse({
        ...valid,
        prices: [],
        variants: [{ name: 'klein', price_cents: 850 }],
      }).success,
    ).toBe(false);
  });

  it('trims the name and rejects one of only spaces', () => {
    const parsed = CreateMenuItemBodySchema.parse({ ...valid, name: '  Calzone (erfunden) ' });
    expect(parsed.name).toBe('Calzone (erfunden)');
    expect(CreateMenuItemBodySchema.safeParse({ ...valid, name: '   ' }).success).toBe(false);
  });

  it('rejects a name longer than the limit', () => {
    const name = 'x'.repeat(MAX_MENU_ITEM_NAME_LENGTH + 1);
    expect(CreateMenuItemBodySchema.safeParse({ ...valid, name }).success).toBe(false);
  });

  it.each([
    ['a fraction of a cent', 1.5],
    ['a negative price', -1],
    ['a price no column could hold', 3_000_000_000],
  ])('rejects %s', (_label, price) => {
    expect(
      CreateMenuItemBodySchema.safeParse({
        ...valid,
        prices: [{ size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: price }],
      }).success,
    ).toBe(false);
  });

  it('keeps the key optional for the core, which other callers use without one', () => {
    const { idempotency_key: _key, ...rest } = valid;
    expect(
      CreateMenuItemInputSchema.safeParse({
        ...rest,
        role: 'owner',
        actor: 'user:0a11ce00-0000-4000-8000-000000000001',
      }).success,
    ).toBe(true);
  });
});

describe('ChangeMenuItemPricesBodySchema', () => {
  it('accepts one or more new prices', () => {
    expect(
      ChangeMenuItemPricesBodySchema.safeParse({
        variant_prices: [
          { variant_id: VARIANT_ID, price_cents: 900 },
          { variant_id: OTHER_VARIANT_ID, price_cents: 0 },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects an empty change', () => {
    expect(ChangeMenuItemPricesBodySchema.safeParse({ variant_prices: [] }).success).toBe(false);
  });

  it('rejects the same size twice', () => {
    expect(
      ChangeMenuItemPricesBodySchema.safeParse({
        variant_prices: [
          { variant_id: VARIANT_ID, price_cents: 900 },
          { variant_id: VARIANT_ID, price_cents: 950 },
        ],
      }).success,
    ).toBe(false);
  });

  it.each([
    ['tax_rate', { tax_rate: 'standard' }],
    ['allergens', { allergens: [] }],
    ['role', { role: 'owner' }],
  ])('rejects %s, which this way does not change', (_label, field) => {
    expect(
      ChangeMenuItemPricesBodySchema.safeParse({
        variant_prices: [{ variant_id: VARIANT_ID, price_cents: 900 }],
        ...field,
      }).success,
    ).toBe(false);
  });
});

describe('SetMenuItemAvailabilityBodySchema and MenuItemActionBodySchema', () => {
  it('takes only the target state', () => {
    expect(SetMenuItemAvailabilityBodySchema.safeParse({ available: false }).success).toBe(true);
    expect(SetMenuItemAvailabilityBodySchema.safeParse({}).success).toBe(false);
    expect(
      SetMenuItemAvailabilityBodySchema.safeParse({ available: true, role: 'owner' }).success,
    ).toBe(false);
  });

  it('takes an empty body for archive and restore', () => {
    expect(MenuItemActionBodySchema.safeParse({}).success).toBe(true);
    expect(MenuItemActionBodySchema.safeParse({ item_id: VARIANT_ID }).success).toBe(false);
  });
});

describe('responses', () => {
  it('describe the created dish and the outcome of a change', () => {
    expect(
      CreateMenuItemResponseSchema.safeParse({
        ok: true,
        itemId: VARIANT_ID,
        variantIds: [OTHER_VARIANT_ID],
      }).success,
    ).toBe(true);
    expect(MenuItemCommandResponseSchema.safeParse({ ok: true, changed: false }).success).toBe(
      true,
    );
  });
});

describe('MenuMaintenanceSchema', () => {
  const archived = {
    id: VARIANT_ID,
    name: 'Pizza Hawaii (erfunden)',
    item_number: '31',
    category_id: CATEGORY_ID,
    archived_at: '2026-11-05T15:00:00.000Z',
    variants: [{ id: OTHER_VARIANT_ID, name: 'klein', price_cents: 800 }],
  };

  it('lists all categories and the dishes taken off the menu with sizes and prices in cents', () => {
    expect(
      MenuMaintenanceSchema.safeParse({
        categories: [{ id: CATEGORY_ID, name: 'Pizza (erfunden)' }],
        archived: [archived],
      }).success,
    ).toBe(true);
  });

  it('rejects a price that is no whole number of cents', () => {
    expect(
      MenuMaintenanceSchema.safeParse({
        categories: [],
        archived: [
          { ...archived, variants: [{ id: OTHER_VARIANT_ID, name: 'klein', price_cents: 7.5 }] },
        ],
      }).success,
    ).toBe(false);
  });

  it('carries no tax rate and no allergens', () => {
    expect(
      MenuMaintenanceSchema.safeParse({
        categories: [],
        archived: [{ ...archived, allergens: [] }],
      }).success,
    ).toBe(false);
  });
});

describe('limits at the boundary', () => {
  const base = {
    category_id: CATEGORY_ID,
    name: 'Pizza Spezial (erfunden)',
    tax_rate: 'reduced',
    prices: [{ size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: 850 }],
    idempotency_key: KEY,
  };

  it('allows spaces inside a name but rejects a NUL character in the name', () => {
    expect(CreateMenuItemBodySchema.safeParse({ ...base, name: 'Pizza mit Ei' }).success).toBe(
      true,
    );
    expect(CreateMenuItemBodySchema.safeParse({ ...base, name: 'Pizza\u0000Ei' }).success).toBe(
      false,
    );
  });

  const sizes = (count: number) =>
    Array.from({ length: count }, (_v, n) => ({
      size_id: `b0b0b0b0-b0b0-4b0b-8b0b-${String(n).padStart(12, '0')}`,
      price_cents: 100 + n,
    }));

  it(`accepts up to ${MAX_MENU_ITEM_SIZES} sizes and rejects one more`, () => {
    expect(
      CreateMenuItemBodySchema.safeParse({ ...base, prices: sizes(MAX_MENU_ITEM_SIZES) }).success,
    ).toBe(true);
    expect(
      CreateMenuItemBodySchema.safeParse({ ...base, prices: sizes(MAX_MENU_ITEM_SIZES + 1) })
        .success,
    ).toBe(false);
  });

  it(`accepts up to ${MAX_MENU_ITEM_SIZES} new prices and rejects one more`, () => {
    const prices = (count: number) =>
      Array.from({ length: count }, (_v, n) => ({
        variant_id: `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`,
        price_cents: 100,
      }));
    expect(
      ChangeMenuItemPricesBodySchema.safeParse({ variant_prices: prices(MAX_MENU_ITEM_SIZES) })
        .success,
    ).toBe(true);
    expect(
      ChangeMenuItemPricesBodySchema.safeParse({ variant_prices: prices(MAX_MENU_ITEM_SIZES + 1) })
        .success,
    ).toBe(false);
  });
});
