import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { PositiveCentsSchema } from './money.js';
import {
  OfferItemRoleSchema,
  OfferNameSchema,
  OfferOrderTypesSchema,
  OfferWeekdaysSchema,
} from './offer.js';
import { WeekdaySchema } from './opening-hours.js';
import { OrderTypeSchema } from './order-type.js';
import { CONTROL_OR_FORMAT } from './text-rules.js';
import { UserRoleSchema } from './user-role.js';

// Tagespreis-Angebote pflegen (ADR 0065 Punkt 2), nur der Inhaber. Rolle und Akteur setzt die aufrufende Schicht aus
// der Sitzung, nie aus dem Body (siehe menu-commands.ts).

// Der Name steht auf jedem Bon; laenger passt er dort nicht in eine Zeile.
export const MAX_OFFER_NAME_LENGTH = 40;
// Mehr Ausnahmen oder einzelne Gerichte hat kein Angebot; die Grenze haelt Eingabe und Sperren klein.
export const MAX_OFFER_ENTRIES = 200;

// Wie der Name einer Kategorie vereinheitlicht: Leerraum am Rand weg (auch geschuetzte Leerzeichen), innen ein
// Leerzeichen, NFC. Danach urteilt er wie `OfferNameSchema` und wie `btrim(name) <> ''` in der Datenbank: Was hier
// durchgeht, enthaelt ein Zeichen, das weder Leerraum noch Steuerzeichen ist.
export const OfferInputNameSchema = z
  .string()
  .max(MAX_OFFER_NAME_LENGTH * 4)
  .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
  .transform((raw) => raw.normalize('NFC').trim().replace(/\s+/g, ' '))
  .pipe(OfferNameSchema.min(1).max(MAX_OFFER_NAME_LENGTH));

const OfferPriceSchema = PositiveCentsSchema.max(MAX_ORDER_TOTAL_CENTS);

// Kategorie: jedes Gericht der Kategorie, mit `size_id` nur in dieser Groesse, `null` heisst jede Variante (auch eine
// Kategorie ohne Groessen). Ausgenommen werden ganze Gerichte.
const CategorySelectionSchema = z
  .object({
    mode: z.literal('category'),
    category_id: z.uuid(),
    size_id: z.uuid().nullable(),
    excluded_item_ids: z.array(z.uuid()).max(MAX_OFFER_ENTRIES).readonly(),
  })
  .strict();

// Ein Gericht der Liste; `size_id` `null` heisst jede Groesse. Mehrere Groessen eines Gerichts sind mehrere Eintraege.
const ListEntrySchema = z.object({ item_id: z.uuid(), size_id: z.uuid().nullable() }).strict();

// Eine leere Liste geht hier durch; der Befehl lehnt sie typisiert ab (`no_items`), damit die Seite es sagen kann.
const ListSelectionSchema = z
  .object({
    mode: z.literal('items'),
    items: z.array(ListEntrySchema).max(MAX_OFFER_ENTRIES).readonly(),
  })
  .strict();

export const OfferSelectionSchema = z.discriminatedUnion('mode', [
  CategorySelectionSchema,
  ListSelectionSchema,
]);
export type OfferSelection = z.infer<typeof OfferSelectionSchema>;

// Geltung nur nach Wochentag und Bestellart, nie nach Kanal (Regel 3).
const OfferFields = {
  name: OfferInputNameSchema,
  price_cents: OfferPriceSchema,
  weekdays: OfferWeekdaysSchema,
  order_types: OfferOrderTypesSchema,
  active: z.boolean(),
  selection: OfferSelectionSchema,
} as const;

export const CreateOfferInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    ...OfferFields,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateOfferInput = z.infer<typeof CreateOfferInputSchema>;

// Route-Body: Anlegen verlangt den Schluessel, eine verlorene Antwort darf beim Wiederholen kein zweites Angebot anlegen.
export const CreateOfferBodySchema = z
  .object({ ...OfferFields, idempotency_key: IdempotencyKeySchema })
  .strict();
export type CreateOfferBody = z.infer<typeof CreateOfferBodySchema>;

// Payload von `menu_offer.created`: der ganze Anfangsstand des Angebots in der gespeicherten, sortierten Reihenfolge,
// aber nur IDs und Zahlen, nie der Name (ADR 0052, er kommt beim Lesen aus `offers`). `.strict()`: Ein Feld mehr, etwa
// ein Name, ist kein gueltiges Ereignis. An ihm erkennt der Befehl eine Wiederholung.
export const OfferCreatedPayloadSchema = z
  .object({
    offer_id: z.uuid(),
    category_id: z.uuid().nullable(),
    size_id: z.uuid().nullable(),
    price_cents: PositiveCentsSchema,
    weekdays: z.array(WeekdaySchema),
    order_types: z.array(OrderTypeSchema),
    active: z.boolean(),
    items: z.array(
      z
        .object({ item_id: z.uuid(), size_id: z.uuid().nullable(), role: OfferItemRoleSchema })
        .strict(),
    ),
  })
  .strict();
export type OfferCreatedPayload = z.infer<typeof OfferCreatedPayloadSchema>;
