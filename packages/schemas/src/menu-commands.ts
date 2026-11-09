import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { AllergensSchema } from './allergen.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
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

export const MAX_MENU_ITEM_NAME_LENGTH = 100;
export const MAX_MENU_VARIANT_NAME_LENGTH = 50;
// Mehr Groessen hat kein Gericht; die Grenze haelt Bodies und Sperrschleifen klein.
export const MAX_MENU_ITEM_SIZES = 20;

// Getrimmt, damit Leerzeichen weder einen leeren Namen noch eine zweite gleichnamige Groesse ergeben. Ein
// Nullbyte kann PostgreSQL in `text` nicht speichern.
const MenuTextSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !text.includes('\u0000'));

// Mehr als eine ganze Bestellung kostet kein Gericht; die `integer`-Spalte haelt das sicher.
const MenuPriceCentsSchema = NonNegativeCentsSchema.max(MAX_ORDER_TOTAL_CENTS);

const VariantInputSchema = z
  .object({ name: MenuTextSchema(MAX_MENU_VARIANT_NAME_LENGTH), price_cents: MenuPriceCentsSchema })
  .strict();

// Felder der Anlage ohne Verfeinerung: Zod 4 erlaubt `.omit()` nicht auf verfeinerten Objekten, Kern-Eingabe und
// Route-Body bauen deshalb auf denselben Feldern und denselben Regeln auf.
export const CreateMenuItemFields = {
  role: UserRoleSchema,
  actor: ActorSchema,
  category_id: z.uuid(),
  name: MenuTextSchema(MAX_MENU_ITEM_NAME_LENGTH),
  item_number: ItemNumberSchema.optional(),
  tax_rate: TaxRateSchema,
  allergens: AllergensSchema.optional(),
  variants: z.array(VariantInputSchema).max(MAX_MENU_ITEM_SIZES),
  default_price_cents: MenuPriceCentsSchema.nullable().optional(),
  // Macht die Anlage wiederholbar: Derselbe Schluessel liefert dasselbe Gericht statt eines zweiten. Optional, weil
  // Aufrufer ohne Netz dazwischen (Seed, Tests) keinen brauchen; die Route verlangt ihn.
  idempotency_key: IdempotencyKeySchema.optional(),
} as const;

type CreateMenuItemShape = {
  readonly variants: readonly { readonly name: string }[];
  readonly default_price_cents?: number | null | undefined;
};

// Nicht Groessen und Standardpreis zugleich, das waere mehrdeutig. „Keins von beiden" bleibt bewusst erlaubt: der
// Kern meldet es als `price_missing`, damit die Oberflaeche „Preis fehlt" zeigen kann statt eines Schemafehlers
// (FA-12).
export function notSizesAndSinglePrice(d: CreateMenuItemShape): boolean {
  return !(
    d.variants.length > 0 &&
    d.default_price_cents !== null &&
    d.default_price_cents !== undefined
  );
}
export const SIZES_AND_SINGLE_PRICE_MESSAGE =
  'provide either variants or default_price_cents, not both';

// Variantennamen je Artikel eindeutig (keine zwei „klein").
export function uniqueVariantNames(d: CreateMenuItemShape): boolean {
  return new Set(d.variants.map((v) => v.name)).size === d.variants.length;
}
export const VARIANT_NAMES_MESSAGE = 'variant names must be unique';

export const CreateMenuItemInputSchema = z
  .object(CreateMenuItemFields)
  .strict()
  .refine(notSizesAndSinglePrice, { message: SIZES_AND_SINGLE_PRICE_MESSAGE })
  .refine(uniqueVariantNames, { message: VARIANT_NAMES_MESSAGE });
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

export const VariantPriceChangeSchema = z
  .object({ variant_id: z.uuid(), price_cents: MenuPriceCentsSchema })
  .strict();

export function uniqueVariantIds(prices: readonly { readonly variant_id: string }[]): boolean {
  return new Set(prices.map((v) => v.variant_id)).size === prices.length;
}
export const VARIANT_IDS_MESSAGE = 'variant_id must be unique in variant_prices';

export const UpdateMenuItemInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
    tax_rate: TaxRateSchema.optional(),
    allergens: AllergensSchema.optional(),
    variant_prices: z.array(VariantPriceChangeSchema).max(MAX_MENU_ITEM_SIZES).optional(),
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
  .refine((d) => d.variant_prices === undefined || uniqueVariantIds(d.variant_prices), {
    message: VARIANT_IDS_MESSAGE,
  });
export type UpdateMenuItemInput = z.infer<typeof UpdateMenuItemInputSchema>;

// Antwort auf das Anlegen: Die Oberflaeche braucht die neue ID, um das Gericht danach zu finden.
export const CreateMenuItemResponseSchema = z
  .object({ ok: z.literal(true), itemId: z.uuid(), variantIds: z.array(z.uuid()).min(1) })
  .strict();
export type CreateMenuItemResponse = z.infer<typeof CreateMenuItemResponseSchema>;

// Antwort auf Preis, „momentan aus", Von-der-Karte-nehmen und Wiederherstellen. `changed: false`: Der Zielzustand
// bestand schon, etwa nach einer verlorenen Antwort.
export const MenuItemCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type MenuItemCommandResponse = z.infer<typeof MenuItemCommandResponseSchema>;

// Lese-Form der Payload von `menu_item.created`, soweit eine wiederholte Anlage sie braucht: welches Gericht mit
// welchen Groessen entstand. Weitere Felder (Steuersatz, Allergene) werden ignoriert.
export const MenuItemCreatedPayloadSchema = z.object({
  item_id: z.uuid(),
  variant_ids: z.array(z.uuid()).min(1),
});
export type MenuItemCreatedPayload = z.infer<typeof MenuItemCreatedPayloadSchema>;
