import { describe, expect, it } from 'vitest';
// Eingabe-Schemas der Karten-Befehle (volle Validierung). Eine Definition je Datenform in
// `@fluvo/schemas`, Typen per z.infer; snake_case wie die uebrigen Schemas. `.strict()` lehnt
// unbekannte Felder ab.
import {
  CreateMenuItemInputSchema,
  SetAvailabilityInputSchema,
  UpdateMenuItemInputSchema,
} from '@fluvo/schemas';

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';

describe('CreateMenuItemInputSchema', () => {
  const valid = {
    role: 'owner',
    actor: OWNER,
    category_id: CATEGORY_ID,
    name: 'Pizza (erfunden)',
    tax_rate: 'standard',
    prices: [{ size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: 795 }],
  };

  it('accepts a valid create input (snake_case)', () => {
    expect(CreateMenuItemInputSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(CreateMenuItemInputSchema.safeParse({ ...valid, menuId: 'x' }).success).toBe(false);
  });

  it('rejects a negative price', () => {
    expect(
      CreateMenuItemInputSchema.safeParse({
        ...valid,
        prices: [{ size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: -1 }],
      }).success,
    ).toBe(false);
  });

  it('rejects an invalid role', () => {
    expect(CreateMenuItemInputSchema.safeParse({ ...valid, role: 'betreiber' }).success).toBe(
      false,
    );
  });

  it('rejects providing both size prices and default_price_cents (ambiguous price source)', () => {
    expect(
      CreateMenuItemInputSchema.safeParse({ ...valid, default_price_cents: 500 }).success,
    ).toBe(false);
  });

  it('rejects the same size twice, also in other letter case', () => {
    expect(
      CreateMenuItemInputSchema.safeParse({
        ...valid,
        prices: [
          { size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001', price_cents: 795 },
          { size_id: 'b0b0b0b0-b0b0-4b0b-8b0b-000000000001'.toUpperCase(), price_cents: 850 },
        ],
      }).success,
    ).toBe(false);
  });

  it('takes no price list at all for a dish with one price', () => {
    const { prices: _prices, ...single } = valid;
    expect(
      CreateMenuItemInputSchema.safeParse({ ...single, default_price_cents: 500 }).success,
    ).toBe(true);
  });
});

describe('SetAvailabilityInputSchema', () => {
  it('accepts a valid input and rejects a missing available flag', () => {
    expect(
      SetAvailabilityInputSchema.safeParse({
        role: 'annahme',
        actor: OWNER,
        item_id: ITEM_ID,
        available: false,
      }).success,
    ).toBe(true);
    expect(
      SetAvailabilityInputSchema.safeParse({ role: 'annahme', actor: OWNER, item_id: ITEM_ID })
        .success,
    ).toBe(false);
  });
});

describe('UpdateMenuItemInputSchema', () => {
  it('accepts price changes per size', () => {
    expect(
      UpdateMenuItemInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        variant_prices: [{ variant_id: VARIANT_ID, price_cents: 850 }],
      }).success,
    ).toBe(true);
  });

  // Allergene und Steuersatz haben genau einen Schreibweg: mit bestätigter Warnung (FA-12, ChangeMenuItemLegal).
  it.each([
    ['a tax rate', { tax_rate: 'reduced' }],
    ['allergens', { allergens: ['gluten'] }],
  ])('rejects %s, also next to a price', (_label, field) => {
    expect(
      UpdateMenuItemInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        variant_prices: [{ variant_id: VARIANT_ID, price_cents: 850 }],
        ...field,
      }).success,
    ).toBe(false);
  });

  it('rejects an empty update (no field to change)', () => {
    expect(
      UpdateMenuItemInputSchema.safeParse({ role: 'owner', actor: OWNER, item_id: ITEM_ID })
        .success,
    ).toBe(false);
    // auch ein leeres variant_prices-Array ist keine Änderung
    expect(
      UpdateMenuItemInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        variant_prices: [],
      }).success,
    ).toBe(false);
  });

  it('rejects duplicate variant_id in variant_prices', () => {
    expect(
      UpdateMenuItemInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        variant_prices: [
          { variant_id: VARIANT_ID, price_cents: 800 },
          { variant_id: VARIANT_ID, price_cents: 900 },
        ],
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown field and a negative variant price', () => {
    expect(
      UpdateMenuItemInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        surprise: 1,
      }).success,
    ).toBe(false);
    expect(
      UpdateMenuItemInputSchema.safeParse({
        role: 'owner',
        actor: OWNER,
        item_id: ITEM_ID,
        variant_prices: [{ variant_id: VARIANT_ID, price_cents: -1 }],
      }).success,
    ).toBe(false);
  });
});
