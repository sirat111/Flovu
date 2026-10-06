import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer die Speisekarten-Schemas (AP-018, K5). Der Preis liegt IMMER an der Variante
// (`menu_item_variants.price_cents`, Ganzzahl in Cent) — der Artikel traegt KEINEN Preis mehr
// (`base_price_cents` entfaellt, Runde 55, [FEST 9] „eine Speisekarte"). Steuersatz und Allergene
// sind typisierte Unions, nicht frei. Rot aus dem richtigen Grund, solange `@fluvo/schemas` die
// Schemas noch nicht exportiert (Phase 3).
import { MenuItemSchema, MenuItemVariantSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';

describe('MenuItemVariantSchema', () => {
  const valid = {
    id: VARIANT_ID,
    item_id: ITEM_ID,
    name: 'klein',
    price_cents: 795,
  };

  it('accepts a variant with an integer price in cents', () => {
    expect(MenuItemVariantSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects a non-integer price (cents are whole numbers)', () => {
    expect(MenuItemVariantSchema.safeParse({ ...valid, price_cents: 7.95 }).success).toBe(false);
  });

  it('rejects a negative price', () => {
    expect(MenuItemVariantSchema.safeParse({ ...valid, price_cents: -1 }).success).toBe(false);
  });

  it('rejects a variant without a price (no price, no variant)', () => {
    const { price_cents: _omitted, ...withoutPrice } = valid;
    expect(MenuItemVariantSchema.safeParse(withoutPrice).success).toBe(false);
  });
});

describe('MenuItemSchema', () => {
  const valid = {
    id: ITEM_ID,
    category_id: CATEGORY_ID,
    name: 'Pizza Margherita (erfunden)',
    tax_rate: 'standard',
    allergens: ['gluten', 'milk'],
    available: true,
    archived_at: null,
  };

  it('accepts a menu item with tax rate, allergens, availability and archived_at null', () => {
    expect(MenuItemSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an unknown field (strict — no silent extra data)', () => {
    expect(MenuItemSchema.safeParse({ ...valid, surprise: 1 }).success).toBe(false);
  });

  it('rejects a price field on the item itself (no second price truth, [FEST 9])', () => {
    expect(MenuItemSchema.safeParse({ ...valid, price_cents: 500 }).success).toBe(false);
    expect(MenuItemSchema.safeParse({ ...valid, base_price_cents: 500 }).success).toBe(false);
  });

  it('rejects an invalid tax rate', () => {
    expect(MenuItemSchema.safeParse({ ...valid, tax_rate: '16' }).success).toBe(false);
  });
});
