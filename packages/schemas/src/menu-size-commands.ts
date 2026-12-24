import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { MenuCategoryNameSchema, MAX_MENU_CATEGORY_POSITION } from './menu-category-commands.js';
import { MAX_MENU_ITEM_SIZES, SINGLE_PRICE_VARIANT_NAME } from './menu-commands.js';
import { MAX_MENU_OPTION_SURCHARGE_CENTS } from './menu-option-commands.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import { NonNegativeCentsSchema } from './money.js';
import { StoredIdSchema } from './http/read-shared.js';
import { UserRoleSchema } from './user-role.js';

// Groessen einer Kategorie und der Preis eines Gerichts je Groesse (ADR 0054), nur der Inhaber. Rolle und Akteur setzt
// die aufrufende Schicht aus der Sitzung, nie aus dem Body (siehe menu-commands.ts).

// Mehr Groessen hat keine Kategorie; dieselbe Grenze wie fuer die Groessen eines Gerichts.
export const MAX_CATEGORY_SIZES = MAX_MENU_ITEM_SIZES;

// Dieselbe Regel wie fuer den Namen einer Kategorie: vereinheitlicht, eindeutig je Kategorie ohne Gross/klein. „Standard“
// heisst der Einheitspreis eines Gerichts ohne Groessen; als Groesse waere er davon nicht zu unterscheiden (ADR 0054).
export const MenuSizeNameSchema = MenuCategoryNameSchema.refine(
  (name) => name.toLowerCase() !== SINGLE_PRICE_VARIANT_NAME.toLowerCase(),
  { message: 'Standard is the single price, not a size' },
);

const Who = { role: UserRoleSchema, actor: ActorSchema } as const;
const PositionSchema = z.number().int().min(0).max(MAX_MENU_CATEGORY_POSITION);
const PriceCentsSchema = NonNegativeCentsSchema.max(MAX_ORDER_TOTAL_CENTS);

export const CreateCategorySizeInputSchema = z
  .object({
    ...Who,
    category_id: z.uuid(),
    name: MenuSizeNameSchema,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateCategorySizeInput = z.infer<typeof CreateCategorySizeInputSchema>;

export const RenameCategorySizeInputSchema = z
  .object({ ...Who, size_id: z.uuid(), name: MenuSizeNameSchema })
  .strict();
export type RenameCategorySizeInput = z.infer<typeof RenameCategorySizeInputSchema>;

// `position`: der Platz ab 0 unter den Groessen der Kategorie; ein Platz hinter der letzten heisst „ganz unten".
export const MoveCategorySizeInputSchema = z
  .object({ ...Who, size_id: z.uuid(), position: PositionSchema })
  .strict();
export type MoveCategorySizeInput = z.infer<typeof MoveCategorySizeInputSchema>;

export const CategorySizeActionInputSchema = z.object({ ...Who, size_id: z.uuid() }).strict();
export type CategorySizeActionInput = z.infer<typeof CategorySizeActionInputSchema>;

// Aufpreis eines Extras fuer die Groesse, die einen Preis bekommt.
export const SizeSurchargeSchema = z
  .object({
    option_id: z.uuid(),
    surcharge_cents: NonNegativeCentsSchema.max(MAX_MENU_OPTION_SURCHARGE_CENTS),
  })
  .strict();
export type SizeSurcharge = z.infer<typeof SizeSurchargeSchema>;

// Je Extra hoechstens ein Aufpreis, verglichen klein geschrieben.
function uniqueOptionIds(surcharges: readonly { readonly option_id: string }[]): boolean {
  return new Set(surcharges.map((s) => s.option_id.toLowerCase())).size === surcharges.length;
}
const OPTION_IDS_MESSAGE = 'option_id must be unique in surcharges';

const SurchargesSchema = z
  .array(SizeSurchargeSchema)
  .max(100)
  .refine(uniqueOptionIds, { message: OPTION_IDS_MESSAGE });

// Preis eines Gerichts in einer Groesse seiner Kategorie. Fehlt der Preis noch, nennt der Aufruf die Aufpreise aller
// aktiven Extras fuer diese Groesse (sonst `price_missing`). Steht er schon, sind Aufpreise freiwillig; genannte
// gelten trotzdem (setzen oder aendern), nicht genannte bleiben, wie sie sind.
export const SizePriceFields = {
  size_id: z.uuid(),
  price_cents: PriceCentsSchema,
  surcharges: SurchargesSchema.optional(),
} as const;

export const SetMenuItemSizePriceInputSchema = z
  .object({ ...Who, item_id: z.uuid(), ...SizePriceFields })
  .strict();
export type SetMenuItemSizePriceInput = z.infer<typeof SetMenuItemSizePriceInputSchema>;

export const RemoveMenuItemSizePriceInputSchema = z
  .object({ ...Who, item_id: z.uuid(), size_id: z.uuid() })
  .strict();
export type RemoveMenuItemSizePriceInput = z.infer<typeof RemoveMenuItemSizePriceInputSchema>;

// Route-Bodies: Kategorie, Groesse bzw. Gericht im Pfad; Rolle und Akteur aus der Sitzung.
export const CreateCategorySizeBodySchema = z
  .object({ name: MenuSizeNameSchema, idempotency_key: IdempotencyKeySchema })
  .strict();
export type CreateCategorySizeBody = z.infer<typeof CreateCategorySizeBodySchema>;

export const RenameCategorySizeBodySchema = z.object({ name: MenuSizeNameSchema }).strict();
export type RenameCategorySizeBody = z.infer<typeof RenameCategorySizeBodySchema>;

export const MoveCategorySizeBodySchema = z.object({ position: PositionSchema }).strict();
export type MoveCategorySizeBody = z.infer<typeof MoveCategorySizeBodySchema>;

export const CategorySizeActionBodySchema = z.object({}).strict();
export type CategorySizeActionBody = z.infer<typeof CategorySizeActionBodySchema>;

export const SetMenuItemSizePriceBodySchema = z.object(SizePriceFields).strict();
export type SetMenuItemSizePriceBody = z.infer<typeof SetMenuItemSizePriceBodySchema>;

export const RemoveMenuItemSizePriceBodySchema = z.object({ size_id: z.uuid() }).strict();
export type RemoveMenuItemSizePriceBody = z.infer<typeof RemoveMenuItemSizePriceBodySchema>;

export const CreateCategorySizeResponseSchema = z
  .object({ ok: z.literal(true), sizeId: StoredIdSchema })
  .strict();
export type CreateCategorySizeResponse = z.infer<typeof CreateCategorySizeResponseSchema>;

// Antwort auf das Setzen eines Preises je Groesse: dazu die ID des Preises (Variante), auch wenn er neu entstand.
export const SetMenuItemSizePriceResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean(), variantId: StoredIdSchema })
  .strict();
export type SetMenuItemSizePriceResponse = z.infer<typeof SetMenuItemSizePriceResponseSchema>;

// `changed: false`: Der Zielzustand bestand schon.
export const MenuSizeCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type MenuSizeCommandResponse = z.infer<typeof MenuSizeCommandResponseSchema>;

// Ablehnung beim Entfernen einer Groesse: So viele Gerichte auf der Karte haetten danach keinen Preis mehr. Nur Anzahl
// und IDs; den Namen liest die Oberflaeche aus ihrer Karte.
export const SizeLeavesItemWithoutPriceSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('would_leave_item_without_price'),
    item_ids: z.array(StoredIdSchema).min(1),
  })
  .strict();
export type SizeLeavesItemWithoutPrice = z.infer<typeof SizeLeavesItemWithoutPriceSchema>;

// Ablehnung beim Umhaengen eines Gerichts in eine andere Kategorie: Die Bestaetigung passt nicht zum heutigen Stand.
// Genannt werden die Preise, die nach heutigem Stand wegfielen (auch keine); nur IDs.
export const DroppedPricesUnconfirmedSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('confirmation_stale'),
    dropped_variant_ids: z.array(StoredIdSchema),
  })
  .strict();
export type DroppedPricesUnconfirmed = z.infer<typeof DroppedPricesUnconfirmedSchema>;

// Lese-Formen der Payloads: nur IDs, Plaetze und Cent (ADR 0052).
export const CategorySizeRefPayloadSchema = z.object({
  category_id: z.uuid(),
  size_id: z.uuid(),
});
export type CategorySizeRefPayload = z.infer<typeof CategorySizeRefPayloadSchema>;

export const CategorySizeMovedPayloadSchema = z.object({
  category_id: z.uuid(),
  size_id: z.uuid(),
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
});
export type CategorySizeMovedPayload = z.infer<typeof CategorySizeMovedPayloadSchema>;

export const CategorySizeArchivedPayloadSchema = z.object({
  category_id: z.uuid(),
  size_id: z.uuid(),
  // Die Preise, die mit der Groesse wegfielen.
  variant_ids: z.array(z.uuid()),
});
export type CategorySizeArchivedPayload = z.infer<typeof CategorySizeArchivedPayloadSchema>;

export const MenuItemPriceRemovedPayloadSchema = z.object({
  item_id: z.uuid(),
  variant_id: z.uuid(),
});
export type MenuItemPriceRemovedPayload = z.infer<typeof MenuItemPriceRemovedPayloadSchema>;

// Ablehnung der Kartenpflege, wie die Oberflaeche sie liest: der Code, beim Entfernen einer Groesse dazu die Gerichte,
// die ohne Preis blieben, beim Umhaengen (`confirmation_stale`) die Preise, die nach heutigem Stand wegfielen (auch
// keine). Andere Felder werden ignoriert.
export const MenuConflictResponseSchema = z.object({
  error: z.string().min(1),
  item_ids: z.array(StoredIdSchema).min(1).optional(),
  dropped_variant_ids: z.array(StoredIdSchema).optional(),
});
export type MenuConflictResponse = z.infer<typeof MenuConflictResponseSchema>;

// --- Umwandeln und Bepreisen (ADR 0054 Nachtrag) ----------------------------------------------------------------------

// Der Einheitspreis eines Gerichts wird Preis einer Groesse seiner Kategorie; Zeile, Preis und Aufpreise bleiben.
export const AssignMenuItemPriceSizeInputSchema = z
  .object({ ...Who, item_id: z.uuid(), size_id: z.uuid() })
  .strict();
export type AssignMenuItemPriceSizeInput = z.infer<typeof AssignMenuItemPriceSizeInputSchema>;

export const AssignMenuItemPriceSizeBodySchema = z.object({ size_id: z.uuid() }).strict();
export type AssignMenuItemPriceSizeBody = z.infer<typeof AssignMenuItemPriceSizeBodySchema>;

// Einheitspreis fuer ein Gericht ohne jeden aktiven Preis (ein von der Karte genommenes). Wie beim Groessenpreis nennt
// der Aufruf die Aufpreise aller aktiven Extras (sonst `price_missing`).
export const SinglePriceFields = {
  price_cents: PriceCentsSchema,
  surcharges: SurchargesSchema.optional(),
} as const;

export const SetMenuItemSinglePriceInputSchema = z
  .object({ ...Who, item_id: z.uuid(), ...SinglePriceFields })
  .strict();
export type SetMenuItemSinglePriceInput = z.infer<typeof SetMenuItemSinglePriceInputSchema>;

export const SetMenuItemSinglePriceBodySchema = z.object(SinglePriceFields).strict();
export type SetMenuItemSinglePriceBody = z.infer<typeof SetMenuItemSinglePriceBodySchema>;

// Lese-Form von `menu_item.price_size_assigned`: nur IDs. `size_from: null` heisst „war der Einheitspreis“.
export const MenuItemPriceSizeAssignedPayloadSchema = z.object({
  item_id: z.uuid(),
  variant_id: z.uuid(),
  size_from: z.uuid().nullable(),
  size_to: z.uuid(),
});
export type MenuItemPriceSizeAssignedPayload = z.infer<
  typeof MenuItemPriceSizeAssignedPayloadSchema
>;

// Ein Preis, der beim Umhaengen mit dem Gericht in eine gleichnamige Groesse der neuen Kategorie wanderte.
export const VariantMovedSchema = z.object({
  variant_id: z.uuid(),
  size_from: z.uuid(),
  size_to: z.uuid(),
});
export type VariantMoved = z.infer<typeof VariantMovedSchema>;
