import { describe, expect, it } from 'vitest';
// AP-032, Schritt 2: optionale Artikelnummer `item_number` — TEXT (der Pilot nutzt Buchstaben:
// „23a", „P12"), 1–16 Zeichen, getrimmt nicht leer. Eine Definition je Datenform (K5): die Nummer
// steht in `MenuItemSchema` (Leseform) UND `CreateMenuItemInputSchema` (Anlage-Eingabe). Optional,
// weil nicht jeder Artikel eine Nummer bekommt.
//
// Eindeutigkeit (ohne Gross/klein) und „item_number_taken" sind Domaenenregeln des Kern-Befehls und
// werden in create-menu-item-number.db.test.ts gegen echtes Postgres geprueft; hier nur die Form.
import { MenuItemSchema, CreateMenuItemInputSchema } from '@fluvo/schemas';

const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';

const validItem = {
  id: ITEM_ID,
  category_id: CATEGORY_ID,
  name: 'Pizza Salami (erfunden)',
  tax_rate: 'standard',
  allergens: ['gluten'],
  available: true,
  archived_at: null,
} as const;

const validCreate = {
  role: 'owner',
  actor: 'user:0a11ce00-0000-4000-8000-000000000001',
  category_id: CATEGORY_ID,
  name: 'Pizza Salami (erfunden)',
  tax_rate: 'standard',
  variants: [{ name: 'klein', price_cents: 795 }],
} as const;

describe('MenuItemSchema — optional item_number (text, 1–16)', () => {
  it('accepts an item without an item_number (optional)', () => {
    expect(MenuItemSchema.safeParse(validItem).success).toBe(true);
  });

  it('accepts a text item_number with letters (23a, P12)', () => {
    expect(MenuItemSchema.safeParse({ ...validItem, item_number: '23a' }).success).toBe(true);
    expect(MenuItemSchema.safeParse({ ...validItem, item_number: 'P12' }).success).toBe(true);
  });

  it('accepts 16 chars but rejects 17', () => {
    expect(MenuItemSchema.safeParse({ ...validItem, item_number: 'a'.repeat(16) }).success).toBe(
      true,
    );
    expect(MenuItemSchema.safeParse({ ...validItem, item_number: 'a'.repeat(17) }).success).toBe(
      false,
    );
  });

  it('rejects an empty or whitespace-only item_number (trimmed must be non-empty)', () => {
    expect(MenuItemSchema.safeParse({ ...validItem, item_number: '' }).success).toBe(false);
    expect(MenuItemSchema.safeParse({ ...validItem, item_number: '   ' }).success).toBe(false);
  });
});

describe('CreateMenuItemInputSchema — optional item_number (text, 1–16)', () => {
  it('accepts creation without an item_number', () => {
    expect(CreateMenuItemInputSchema.safeParse(validCreate).success).toBe(true);
  });

  it('accepts creation with a text item_number', () => {
    expect(
      CreateMenuItemInputSchema.safeParse({ ...validCreate, item_number: '23a' }).success,
    ).toBe(true);
  });

  it('rejects an item_number over 16 chars and a whitespace-only one', () => {
    expect(
      CreateMenuItemInputSchema.safeParse({ ...validCreate, item_number: 'a'.repeat(17) }).success,
    ).toBe(false);
    expect(
      CreateMenuItemInputSchema.safeParse({ ...validCreate, item_number: '   ' }).success,
    ).toBe(false);
  });
});
