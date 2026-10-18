import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { AllergensSchema } from './allergen.js';
import { ItemNumberSchema } from './menu.js';
import { NonNegativeCentsSchema } from './money.js';
import { TaxRateSchema } from './tax-rate.js';
import { UserRoleSchema } from './user-role.js';

// Rolle und Akteur sind getrennt: `role` steuert die Rechte, `actor` ist die reine Audit-ID.
//
// SICHERHEIT: `role` und `actor` sind keine Client-Angaben. Die aufrufende Schicht (API, Voice, Job)
// leitet sie aus der authentifizierten Sitzung bzw. dem Geraet ab, nie aus dem Request-Body — sonst
// setzt ein Client `role: "owner"` und umgeht die Rechtepruefung. Der Kern prueft Rechte nur ueber
// die hereingereichte Rolle, er authentifiziert nicht (ADR 0020).

const VariantInputSchema = z
  .object({ name: z.string().min(1), price_cents: NonNegativeCentsSchema })
  .strict();

export const CreateMenuItemInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    category_id: z.uuid(),
    name: z.string().min(1),
    item_number: ItemNumberSchema.optional(),
    tax_rate: TaxRateSchema,
    allergens: AllergensSchema.optional(),
    variants: z.array(VariantInputSchema),
    default_price_cents: NonNegativeCentsSchema.nullable().optional(),
  })
  .strict()
  // Nicht Groessen und Standardpreis zugleich, das waere mehrdeutig. „Keins von beiden" bleibt bewusst
  // erlaubt: der Kern meldet es als `price_missing`, damit die Oberflaeche „Preis fehlt" zeigen kann
  // statt eines Schemafehlers (FA-12).
  .refine(
    (d) =>
      !(
        d.variants.length > 0 &&
        d.default_price_cents !== null &&
        d.default_price_cents !== undefined
      ),
    { message: 'provide either variants or default_price_cents, not both' },
  )
  // Variantennamen je Artikel eindeutig (keine zwei „klein").
  .refine((d) => new Set(d.variants.map((v) => v.name)).size === d.variants.length, {
    message: 'variant names must be unique',
  });
export type CreateMenuItemInput = z.infer<typeof CreateMenuItemInputSchema>;

export const MenuItemActionInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
  })
  .strict();
export type MenuItemActionInput = z.infer<typeof MenuItemActionInputSchema>;

export const SetAvailabilityInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
    available: z.boolean(),
  })
  .strict();
export type SetAvailabilityInput = z.infer<typeof SetAvailabilityInputSchema>;

const VariantPriceChangeSchema = z
  .object({ variant_id: z.uuid(), price_cents: NonNegativeCentsSchema })
  .strict();

export const UpdateMenuItemInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
    tax_rate: TaxRateSchema.optional(),
    allergens: AllergensSchema.optional(),
    variant_prices: z.array(VariantPriceChangeSchema).optional(),
  })
  .strict()
  // Mindestens eine Aenderung ist verlangt — ein leerer Aufruf (keine Felder bzw. leeres
  // variant_prices) ist keine Aenderung und wird als ungueltige Eingabe abgelehnt.
  .refine(
    (d) =>
      d.tax_rate !== undefined ||
      d.allergens !== undefined ||
      (d.variant_prices !== undefined && d.variant_prices.length > 0),
    { message: 'at least one of tax_rate, allergens or variant_prices is required' },
  )
  // Dieselbe Variante darf nicht zweimal im selben Aufruf stehen (sonst mehrdeutiges from/to).
  .refine(
    (d) =>
      d.variant_prices === undefined ||
      new Set(d.variant_prices.map((v) => v.variant_id)).size === d.variant_prices.length,
    { message: 'variant_id must be unique in variant_prices' },
  );
export type UpdateMenuItemInput = z.infer<typeof UpdateMenuItemInputSchema>;
