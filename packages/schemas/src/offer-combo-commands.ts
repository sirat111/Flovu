import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { MAX_MENU_OPTION_NAME_LENGTH } from './menu-option-commands.js';
import {
  IncludedToppingNameSchema,
  MAX_COMBO_PIECES,
  normalizeToppingName,
} from './offer-combo.js';
import {
  MAX_OFFER_ENTRIES,
  OfferCreatedPayloadSchema,
  OfferEntryPayloadSchema,
  OfferInputNameSchema,
  OfferPriceSchema,
  OfferSelectionSchema,
  OfferUpdatedPayloadSchema,
} from './offer-commands.js';
import { OfferKindSchema, OfferOrderTypesSchema, OfferWeekdaysSchema } from './offer.js';
import { CONTROL_OR_FORMAT } from './text-rules.js';
import { UserRoleSchema } from './user-role.js';

// Kombi-Angebote pflegen (ADR 0065, Nachtrag 2026-11-19), nur der Inhaber, wie den Tagespreis (offer-commands.ts).
// Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body. Name, Kombipreis, Geltung und
// Bestellarten folgen denselben Regeln wie beim Tagespreis; je Bestandteil kommen Stueckzahl, inklusive Belaege und
// die Auswahl in der Form des Tagespreises dazu. Die Reihenfolge der Liste ist die Reihenfolge der Bestandteile.

// Mehr inklusive Belaege je Stueck hat keine Pizza; die Grenze haelt die Eingabe klein.
export const MAX_INCLUDED_TOPPINGS = 20;

// Ein inklusiver Belag verweist ueber den Namen auf ein Extra der Karte, darum dieselbe Laenge wie dessen Name. Gespeichert
// wird die Form, in der die Rechnung vergleicht (`normalizeToppingName`); ein Name, der danach leer ist oder Steuer- und
// Formatzeichen traegt, ist kein Belag.
export const ComboToppingInputNameSchema = z
  .string()
  .max(MAX_MENU_OPTION_NAME_LENGTH * 4)
  .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
  .transform(normalizeToppingName)
  .pipe(IncludedToppingNameSchema.max(MAX_MENU_OPTION_NAME_LENGTH));

// Ein Bestandteil: `quantity` Stueck („2 Pizzen" = 2), je Stueck `included_topping_count` Belaege inklusive, welche
// Extras als Belag zaehlen, und welche Gerichte passen. Eine Liste ohne Gericht geht hier durch; der Befehl lehnt sie
// typisiert ab (`no_items`), wie beim Tagespreis.
export const ComboComponentInputSchema = z
  .object({
    quantity: z.number().int().min(1).max(MAX_COMBO_PIECES),
    included_topping_count: z.number().int().min(0).max(MAX_INCLUDED_TOPPINGS),
    included_toppings: z.array(ComboToppingInputNameSchema).max(MAX_OFFER_ENTRIES).readonly(),
    selection: OfferSelectionSchema,
  })
  .strict();
export type ComboComponentInput = z.infer<typeof ComboComponentInputSchema>;

// Ohne Bestandteil und mit mehr Stuecken als `MAX_COMBO_PIECES` lehnt der Befehl typisiert ab (`no_components`,
// `too_many_pieces`), damit die Seite es sagen kann. Die Laenge der Liste begrenzt das Schema nur als Schutz vor
// uebergrossen Eingaben: Mehr Bestandteile als `MAX_COMBO_PIECES` haetten auch mehr Stuecke (jeder mindestens eines)
// und sind `invalid_input`; bis zu dieser Laenge entscheidet die Stueckzahl (`too_many_pieces`).
const ComboComponentsInputSchema = z
  .array(ComboComponentInputSchema)
  .max(MAX_COMBO_PIECES)
  .readonly();

export const CreateComboOfferInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    name: OfferInputNameSchema,
    price_cents: OfferPriceSchema,
    weekdays: OfferWeekdaysSchema,
    holidays: z.boolean().optional(),
    order_types: OfferOrderTypesSchema,
    active: z.boolean(),
    components: ComboComponentsInputSchema,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateComboOfferInput = z.infer<typeof CreateComboOfferInputSchema>;

// Aendern: jedes Feld optional, mit denselben Regeln wie beim Anlegen. `components` ersetzt alle Bestandteile als
// Ganzes, in der neuen Reihenfolge; die alten werden archiviert, nicht ueberschrieben. Ein- und Ausschalten laeuft wie
// beim Tagespreis ueber `setOfferActive`.
const ComboChangeShape = {
  name: OfferInputNameSchema.optional(),
  price_cents: OfferPriceSchema.optional(),
  weekdays: OfferWeekdaysSchema.optional(),
  holidays: z.boolean().optional(),
  order_types: OfferOrderTypesSchema.optional(),
  components: ComboComponentsInputSchema.optional(),
} as const;

const COMBO_CHANGE_FIELDS: readonly string[] = Object.keys(ComboChangeShape);

export const UpdateComboOfferInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    offer_id: z.uuid(),
    ...ComboChangeShape,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict()
  .refine(
    (change) =>
      Object.entries(change).some(
        ([field, value]) => COMBO_CHANGE_FIELDS.includes(field) && value !== undefined,
      ),
    { message: 'at least one value of the combo is required' },
  );
export type UpdateComboOfferInput = z.infer<typeof UpdateComboOfferInputSchema>;

// --- Ereignisse -----------------------------------------------------------------------------------------------------
// Dieselben Arten wie beim Tagespreis (`menu_offer.created`, `menu_offer.updated`), unterschieden durch `kind`. Nur IDs
// und Zahlen (ADR 0052): weder der Name der Kombi noch die Namen der Belaege, von ihnen nur Anzahl und Pruefsumme.

const ComboKindSchema = OfferKindSchema.extract(['combo']);

export const ComboComponentPayloadSchema = z
  .object({
    quantity: z.number().int().min(1),
    included_topping_count: z.number().int().nonnegative(),
    included_topping_name_count: z.number().int().nonnegative(),
    // SHA-256 (hex) der normalisierten, sortierten Belag-Namen als JSON-Liste: Die Namen bestimmen den Preis, eine
    // Wiederholung mit anderen Namen ist eine andere Anfrage. Die Namen selbst stehen nie im Ereignis.
    included_toppings_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    category_id: z.uuid().nullable(),
    size_id: z.uuid().nullable(),
    items: z.array(OfferEntryPayloadSchema),
  })
  .strict();
export type ComboComponentPayload = z.infer<typeof ComboComponentPayloadSchema>;

// Payload von `menu_offer.created` fuer eine Kombi: der ganze Anfangsstand in gespeicherter Reihenfolge. An ihm erkennt
// der Befehl eine Wiederholung.
export const ComboOfferCreatedPayloadSchema = OfferCreatedPayloadSchema.pick({
  offer_id: true,
  price_cents: true,
  weekdays: true,
  holidays: true,
  order_types: true,
  active: true,
})
  .extend({ kind: ComboKindSchema, components: z.array(ComboComponentPayloadSchema) })
  .strict();
export type ComboOfferCreatedPayload = z.infer<typeof ComboOfferCreatedPayloadSchema>;

// Payload von `menu_offer.updated` fuer eine Kombi: wie beim Tagespreis Name (nur ob geaendert), Preis und Geltung
// vorher und nachher, dazu ob die Bestandteile ersetzt wurden. `requested` nennt die angefragten Werte, auch solche,
// die nichts aenderten, und die angefragten Bestandteile; daran erkennt der Befehl eine Wiederholung.
export const ComboOfferUpdatedPayloadSchema = OfferUpdatedPayloadSchema.pick({
  offer_id: true,
  name_changed: true,
  price_cents: true,
  weekdays: true,
  holidays: true,
  order_types: true,
})
  .extend({
    kind: ComboKindSchema,
    components_replaced: z.boolean(),
    requested: OfferUpdatedPayloadSchema.shape.requested
      .extend({ components: z.array(ComboComponentPayloadSchema).optional() })
      .strict(),
  })
  .strict();
export type ComboOfferUpdatedPayload = z.infer<typeof ComboOfferUpdatedPayloadSchema>;
