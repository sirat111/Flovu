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
// Name des Einheitspreises eines Gerichts ohne Größen (ADR 0054). Angezeigt wird er nie; als Größenname ist er gesperrt.
export const SINGLE_PRICE_VARIANT_NAME = 'Standard';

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

// Preis in einer Groesse der Kategorie (ADR 0054); den Namen der Groesse kennt nur die Kategorie.
export const SizePriceSchema = z
  .object({ size_id: z.uuid(), price_cents: MenuPriceCentsSchema })
  .strict();
export type SizePrice = z.infer<typeof SizePriceSchema>;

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
  // Preise je Groesse der Kategorie, oder ein Einheitspreis (`default_price_cents`), nie beides (ADR 0054).
  prices: z.array(SizePriceSchema).max(MAX_MENU_ITEM_SIZES).default([]),
  default_price_cents: MenuPriceCentsSchema.nullable().optional(),
  // Macht die Anlage wiederholbar: Derselbe Schluessel liefert dasselbe Gericht statt eines zweiten. Optional, weil
  // Aufrufer ohne Netz dazwischen (Seed, Tests) keinen brauchen; die Route verlangt ihn.
  idempotency_key: IdempotencyKeySchema.optional(),
} as const;

type CreateMenuItemShape = {
  readonly prices: readonly { readonly size_id: string }[];
  readonly default_price_cents?: number | null | undefined;
};

// Nicht Groessenpreise und Einheitspreis zugleich, das waere mehrdeutig (ADR 0054). „Keins von beiden" bleibt bewusst
// erlaubt: der Kern meldet es als `price_missing`, damit die Oberflaeche „Preis fehlt" zeigen kann statt eines
// Schemafehlers (FA-12).
export function notSizesAndSinglePrice(d: CreateMenuItemShape): boolean {
  return !(
    d.prices.length > 0 &&
    d.default_price_cents !== null &&
    d.default_price_cents !== undefined
  );
}
export const SIZES_AND_SINGLE_PRICE_MESSAGE =
  'provide either prices or default_price_cents, not both';

// Je Groesse hoechstens ein Preis; verglichen klein geschrieben, wie die Datenbank die UUID liefert.
export function uniqueSizeIds(d: CreateMenuItemShape): boolean {
  return new Set(d.prices.map((p) => p.size_id.toLowerCase())).size === d.prices.length;
}
export const SIZE_IDS_MESSAGE = 'size_id must be unique in prices';

export const CreateMenuItemInputSchema = z
  .object(CreateMenuItemFields)
  .strict()
  .refine(notSizesAndSinglePrice, { message: SIZES_AND_SINGLE_PRICE_MESSAGE })
  .refine(uniqueSizeIds, { message: SIZE_IDS_MESSAGE });
export type CreateMenuItemInput = z.input<typeof CreateMenuItemInputSchema>;

// Name, Nummer und Kategorie eines Gerichts (FA-12): nur der Inhaber. `item_number: null` nimmt die Nummer weg.
// `dropped_variant_ids`: beim Umhaengen die Preise, deren Groesse in der neuen Kategorie kein Gegenstueck hat und die
// der Inhaber wegfallen laesst (ADR 0054 Nachtrag); der Kern vergleicht sie mit dem Stand unter der Sperre.
export const MenuItemDetailsFields = {
  name: CreateMenuItemFields.name.optional(),
  item_number: ItemNumberSchema.nullable().optional(),
  category_id: z.uuid().optional(),
  dropped_variant_ids: z.array(z.uuid()).max(MAX_MENU_ITEM_SIZES).optional(),
} as const;

type MenuItemDetailsShape = {
  readonly name?: string | undefined;
  readonly item_number?: string | null | undefined;
  readonly category_id?: string | undefined;
  readonly dropped_variant_ids?: readonly string[] | undefined;
};

export function changesDetails(d: MenuItemDetailsShape): boolean {
  return d.name !== undefined || d.item_number !== undefined || d.category_id !== undefined;
}
export const DETAILS_REQUIRED_MESSAGE =
  'at least one of name, item_number or category_id is required';

// Wegfallende Preise gibt es nur beim Wechsel der Kategorie, jeden hoechstens einmal (klein geschrieben verglichen).
export function droppedWithCategory(d: MenuItemDetailsShape): boolean {
  const dropped = d.dropped_variant_ids;
  if (dropped === undefined) return true;
  return (
    d.category_id !== undefined &&
    new Set(dropped.map((id) => id.toLowerCase())).size === dropped.length
  );
}
export const DROPPED_VARIANTS_MESSAGE =
  'dropped_variant_ids needs category_id and each id only once';

export const ChangeMenuItemDetailsInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, item_id: z.uuid(), ...MenuItemDetailsFields })
  .strict()
  .refine(changesDetails, { message: DETAILS_REQUIRED_MESSAGE })
  .refine(droppedWithCategory, { message: DROPPED_VARIANTS_MESSAGE });
export type ChangeMenuItemDetailsInput = z.infer<typeof ChangeMenuItemDetailsInputSchema>;

// Allergene und Steuersatz nur nach bestaetigter Warnung (FA-12, Q17). Die Bestaetigung nennt den Stand, den die
// Warnung als „bisher" gezeigt hat, genau fuer die Felder, die sich aendern sollen. Der Kern vergleicht ihn mit dem
// gespeicherten Stand: Hat inzwischen jemand anderes geaendert, gilt die Bestaetigung nicht (`confirmation_stale`).
// So gilt nie eine Bestaetigung fuer etwas anderes, als die Warnung gezeigt hat.
export const LegalWarningSchema = z
  .object({
    confirmed: z.literal(true),
    allergens_before: AllergensSchema.optional(),
    tax_rate_before: TaxRateSchema.optional(),
  })
  .strict();
export type LegalWarning = z.infer<typeof LegalWarningSchema>;

export const MenuItemLegalFields = {
  allergens: AllergensSchema.optional(),
  tax_rate: TaxRateSchema.optional(),
  warning: LegalWarningSchema,
} as const;

type MenuItemLegalShape = {
  readonly allergens?: readonly string[] | undefined;
  readonly tax_rate?: string | undefined;
  readonly warning: {
    readonly allergens_before?: readonly string[] | undefined;
    readonly tax_rate_before?: string | undefined;
  };
};

export function changesLegal(d: MenuItemLegalShape): boolean {
  return d.allergens !== undefined || d.tax_rate !== undefined;
}
export const LEGAL_REQUIRED_MESSAGE = 'at least one of allergens or tax_rate is required';

// Je zu aenderndem Feld genau ein bestaetigter Vorher-Stand, fuer andere Felder keiner.
export function warningNamesTheChange(d: MenuItemLegalShape): boolean {
  return (
    (d.allergens !== undefined) === (d.warning.allergens_before !== undefined) &&
    (d.tax_rate !== undefined) === (d.warning.tax_rate_before !== undefined)
  );
}
export const WARNING_MISMATCH_MESSAGE = 'the warning must name the stand before for each change';

export const ChangeMenuItemLegalInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, item_id: z.uuid(), ...MenuItemLegalFields })
  .strict()
  .refine(changesLegal, { message: LEGAL_REQUIRED_MESSAGE })
  .refine(warningNamesTheChange, { message: WARNING_MISMATCH_MESSAGE });
export type ChangeMenuItemLegalInput = z.infer<typeof ChangeMenuItemLegalInputSchema>;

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

// Nur der Preis je Groesse. Steuersatz und Allergene haben genau einen Schreibweg, mit bestaetigter Warnung
// (`ChangeMenuItemLegalInputSchema`, FA-12); hier sind sie Fremdfelder.
export const UpdateMenuItemInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
    // Ein leeres variant_prices ist keine Aenderung und wird als ungueltige Eingabe abgelehnt.
    variant_prices: z.array(VariantPriceChangeSchema).min(1).max(MAX_MENU_ITEM_SIZES),
  })
  .strict()
  // Dieselbe Variante darf nicht zweimal im selben Aufruf stehen (sonst mehrdeutiges from/to).
  .refine((d) => uniqueVariantIds(d.variant_prices), { message: VARIANT_IDS_MESSAGE });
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
