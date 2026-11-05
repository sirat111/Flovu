import { z } from 'zod';
import { AllergensSchema } from './allergen.js';
import { NonNegativeCentsSchema } from './money.js';
import { TaxRateSchema } from './tax-rate.js';

export const MenuCategorySchema = z
  .object({
    id: z.uuid(),
    menu_id: z.uuid(),
    name: z.string().min(1),
    sort_order: z.number().int().optional(),
  })
  .strict();
export type MenuCategory = z.infer<typeof MenuCategorySchema>;

// Der Preis kommt immer aus der Variante; der Artikel selbst traegt keinen, damit es keine zweite
// Preis-Wahrheit gibt.
export const MenuItemVariantSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    name: z.string().min(1),
    price_cents: NonNegativeCentsSchema,
    sort_order: z.number().int().optional(),
  })
  .strict();
export type MenuItemVariant = z.infer<typeof MenuItemVariantSchema>;

// Kein Preisfeld am Extra: der Aufpreis haengt an der Groesse und steht je Paar (Extra × Variante) in
// `MenuOptionVariantPriceSchema`. Entfernen heisst archivieren (`archived_at`, null = aktiv).
export const MenuOptionSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    name: z.string().min(1),
    // Pflicht, weil die Spalte NOT NULL ist und die deterministische Snapshot-Ordnung daran haengt.
    sort_order: z.number().int(),
    archived_at: z.iso.datetime().nullable(),
  })
  .strict();
export type MenuOption = z.infer<typeof MenuOptionSchema>;

// Ein direkter Wert je Paar (Extra, Variante), kein Faktor und keine Staffel. `item_id` wird
// mitgefuehrt, damit Extra und Variante per dreispaltigem FK an denselben Artikel gebunden sind.
export const MenuOptionVariantPriceSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    option_id: z.uuid(),
    variant_id: z.uuid(),
    surcharge_cents: NonNegativeCentsSchema,
  })
  .strict();
export type MenuOptionVariantPrice = z.infer<typeof MenuOptionVariantPriceSchema>;

// Zutat eines Gerichts, die sich weglassen laesst (ADR 0049). `credit_cents` ist der Ausgleich je Gericht und
// Zutat, ein flacher Wert ohne Bindung an Groesse oder Extra, auch 0. Entfernen heisst archivieren.
export const MenuItemIngredientSchema = z
  .object({
    id: z.uuid(),
    item_id: z.uuid(),
    name: z.string().min(1),
    credit_cents: NonNegativeCentsSchema,
    sort_order: z.number().int(),
    archived_at: z.iso.datetime().nullable(),
  })
  .strict();
export type MenuItemIngredient = z.infer<typeof MenuItemIngredientSchema>;

// Artikelnummer der Karte: Text, weil Nummern Buchstaben tragen („23a", „P12"). Getrimmt nicht
// leer. Optional, weil nicht jeder Artikel eine Nummer hat. Eindeutig je Tenant ohne Gross/klein —
// das erzwingen Kern und Unique-Index, nicht das Schema.
export const MAX_ITEM_NUMBER_LENGTH = 16;
export const ItemNumberSchema = z.string().trim().min(1).max(MAX_ITEM_NUMBER_LENGTH);

// Kein Preisfeld am Artikel (siehe Variante). `available=false` heisst „momentan aus", `archived_at`
// heisst entfernt (null = aktiv).
export const MenuItemSchema = z
  .object({
    id: z.uuid(),
    category_id: z.uuid(),
    name: z.string().min(1),
    item_number: ItemNumberSchema.optional(),
    description: z.string().optional(),
    tax_rate: TaxRateSchema,
    allergens: AllergensSchema,
    available: z.boolean(),
    archived_at: z.iso.datetime().nullable(),
    sort_order: z.number().int().optional(),
  })
  .strict();
export type MenuItem = z.infer<typeof MenuItemSchema>;
