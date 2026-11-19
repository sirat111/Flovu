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
import { StoredIdSchema } from './http/read-shared.js';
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

export const OfferPriceSchema = PositiveCentsSchema.max(MAX_ORDER_TOTAL_CENTS);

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

// Geltung nur nach Wochentag, Feiertag und Bestellart, nie nach Kanal (Regel 3). Die Wochentage duerfen leer sein,
// wenn das Angebot an Feiertagen gilt; ohne beides lehnt der Befehl typisiert ab (`no_days`), damit die Seite es sagen
// kann. `holidays` ist freiwillig und heisst ohne Angabe „nicht an Feiertagen“: So bleiben Koerper gueltig, die vor den
// Feiertagen entstanden, etwa in der Warteschlange eines Geraets ohne Netz.
const OfferFields = {
  name: OfferInputNameSchema,
  price_cents: OfferPriceSchema,
  weekdays: OfferWeekdaysSchema,
  holidays: z.boolean().optional(),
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

// Aendern: jedes Feld optional, mit denselben Regeln wie beim Anlegen. Art der Auswahl, Kategorie und Groesse sind
// fest (Migration 0043): Der Koerper kennt sie nicht, `.strict()` lehnt sie ab. Gerichte aendern sich nur als Zugaenge
// und Abgaenge, nie als volle Menge — so ueberschreiben sich zwei Geraete nicht gegenseitig Eintraege. Die Liste kennt
// Gerichte (je jede Groesse oder eine bestimmte), die Kategorie nur ihre Ausnahmen; welche Felder passen, entscheidet
// der Befehl am gespeicherten Angebot.
const OfferEntryIdsSchema = z.array(z.uuid()).max(MAX_OFFER_ENTRIES).readonly();
const OfferListEntriesSchema = z.array(ListEntrySchema).max(MAX_OFFER_ENTRIES).readonly();

const OfferChangeShape = {
  name: OfferInputNameSchema.optional(),
  price_cents: OfferPriceSchema.optional(),
  weekdays: OfferWeekdaysSchema.optional(),
  holidays: z.boolean().optional(),
  order_types: OfferOrderTypesSchema.optional(),
  add_items: OfferListEntriesSchema.optional(),
  remove_items: OfferListEntriesSchema.optional(),
  add_excluded_item_ids: OfferEntryIdsSchema.optional(),
  remove_excluded_item_ids: OfferEntryIdsSchema.optional(),
} as const;

const CHANGE_FIELDS: readonly string[] = Object.keys(OfferChangeShape);

const changesSomething = (change: Readonly<Record<string, unknown>>): boolean =>
  Object.entries(change).some(
    ([field, value]) => CHANGE_FIELDS.includes(field) && value !== undefined,
  );

// Ein Angebot ist entweder Liste oder Kategorie; ein Patch fuer beides passt zu keinem.
const oneMode = (change: {
  readonly add_items?: unknown;
  readonly remove_items?: unknown;
  readonly add_excluded_item_ids?: unknown;
  readonly remove_excluded_item_ids?: unknown;
}): boolean =>
  !(
    (change.add_items !== undefined || change.remove_items !== undefined) &&
    (change.add_excluded_item_ids !== undefined || change.remove_excluded_item_ids !== undefined)
  );

const OFFER_CHANGE_REQUIRED = { message: 'at least one value of the offer is required' };
const OFFER_CHANGE_ONE_MODE = { message: 'list entries and exceptions exclude each other' };

export const UpdateOfferInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    offer_id: z.uuid(),
    ...OfferChangeShape,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict()
  .refine(changesSomething, OFFER_CHANGE_REQUIRED)
  .refine(oneMode, OFFER_CHANGE_ONE_MODE);
export type UpdateOfferInput = z.infer<typeof UpdateOfferInputSchema>;

// Route-Body: Die ID kommt aus dem Pfad. Der Schluessel ist Pflicht: Eine verlorene Antwort darf einen Zugang beim
// Wiederholen nicht als „gibt es schon“ ablehnen.
export const UpdateOfferBodySchema = z
  .object({ ...OfferChangeShape, idempotency_key: IdempotencyKeySchema })
  .strict()
  .refine(changesSomething, OFFER_CHANGE_REQUIRED)
  .refine(oneMode, OFFER_CHANGE_ONE_MODE);
export type UpdateOfferBody = z.infer<typeof UpdateOfferBodySchema>;

// Ein- und Ausschalten ist idempotent ueber den Zustand, wie bei der Verfuegbarkeit eines Gerichts.
export const SetOfferActiveInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, offer_id: z.uuid(), active: z.boolean() })
  .strict();
export type SetOfferActiveInput = z.infer<typeof SetOfferActiveInputSchema>;

export const SetOfferActiveBodySchema = z.object({ active: z.boolean() }).strict();
export type SetOfferActiveBody = z.infer<typeof SetOfferActiveBodySchema>;

// Entfernen heisst archivieren; der Koerper ist leer (`EmptyCommandBodySchema`).
export const ArchiveOfferInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, offer_id: z.uuid() })
  .strict();
export type ArchiveOfferInput = z.infer<typeof ArchiveOfferInputSchema>;

// --- Antworten der Routen -------------------------------------------------------------------------------------------

export const CreateOfferResponseSchema = z
  .object({ ok: z.literal(true), offerId: StoredIdSchema })
  .strict();
export type CreateOfferResponse = z.infer<typeof CreateOfferResponseSchema>;

// `changed: false`: Der Zielzustand bestand schon, etwa nach einer verlorenen Antwort.
export const OfferCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type OfferCommandResponse = z.infer<typeof OfferCommandResponseSchema>;

// Fachliche Ablehnungen (409), nur Codes und IDs. `request_in_progress`: Derselbe Schluessel lief im selben Augenblick
// in einer zweiten Anfrage. Eine Wiederholung mit demselben Schluessel wird gegen den dann gespeicherten Stand
// entschieden: Galt er derselben Aktion, bekommt sie deren Antwort; galt er einer anderen, `idempotency_key_reused`.
export const OfferRejectionResponseSchema = z.union([
  z
    .object({
      ok: z.literal(false),
      // `no_days`: weder Wochentag noch Feiertag, beim Anlegen oder nach dem Aendern.
      error: z.enum(['no_items', 'no_days', 'idempotency_key_reused', 'request_in_progress']),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.enum([
        'size_not_in_category',
        'size_not_priced',
        'exclude_outside_category',
        'overlapping_sizes',
        'item_duplicate',
      ]),
      item_ids: z.array(StoredIdSchema).readonly(),
    })
    .strict(),
]);
export type OfferRejectionResponse = z.infer<typeof OfferRejectionResponseSchema>;

// Ein Eintrag in den Ereignissen: Gericht, Groesse (`null` = jede) und Rolle, nie ein Name.
export const OfferEntryPayloadSchema = z
  .object({ item_id: z.uuid(), size_id: z.uuid().nullable(), role: OfferItemRoleSchema })
  .strict();

// Vorher und nachher je Feld ausgeschrieben statt ueber einen generischen Helfer `<T extends z.ZodType>`: Dessen
// abgeleiteter Rueckgabetyp liess den Typpruefer bei `.optional()` tief vergleichen, das sprengte den Speicher des
// typbewussten Lint-Laufs.
const PriceChangeSchema = z.object({ from: PositiveCentsSchema, to: PositiveCentsSchema }).strict();
const WeekdaysChangeSchema = z
  .object({ from: z.array(WeekdaySchema), to: z.array(WeekdaySchema) })
  .strict();
const OrderTypesChangeSchema = z
  .object({ from: z.array(OrderTypeSchema), to: z.array(OrderTypeSchema) })
  .strict();
const HolidaysChangeSchema = z.object({ from: z.boolean(), to: z.boolean() }).strict();

// Was die Anfrage verlangte, auch wenn es nichts aenderte: Preis, Wochentage und Bestellarten als Zielwert in
// gespeicherter Reihenfolge, nur wenn genannt; vom Namen nur, ob einer genannt war (er selbst nie, ADR 0052). Daran
// erkennt der Befehl eine Wiederholung mit anderer Eingabe.
const OfferUpdateRequestSchema = z
  .object({
    name: z.boolean(),
    price_cents: PositiveCentsSchema.optional(),
    weekdays: z.array(WeekdaySchema).optional(),
    holidays: z.boolean().optional(),
    order_types: z.array(OrderTypeSchema).optional(),
  })
  .strict();

// Payload von `menu_offer.updated`: ob sich der Name aenderte, Preis, Wochentage und Bestellarten nur, wenn sie sich
// aenderten, jeweils vorher und nachher in gespeicherter Reihenfolge, die archivierten und neu angelegten Eintraege,
// sortiert, und die angefragten Werte.
export const OfferUpdatedPayloadSchema = z
  .object({
    offer_id: z.uuid(),
    name_changed: z.boolean(),
    price_cents: PriceChangeSchema.optional(),
    weekdays: WeekdaysChangeSchema.optional(),
    holidays: HolidaysChangeSchema.optional(),
    order_types: OrderTypesChangeSchema.optional(),
    items_added: z.array(OfferEntryPayloadSchema),
    items_removed: z.array(OfferEntryPayloadSchema),
    requested: OfferUpdateRequestSchema,
  })
  .strict();
export type OfferUpdatedPayload = z.infer<typeof OfferUpdatedPayloadSchema>;

export const OfferActiveChangedPayloadSchema = z
  .object({ offer_id: z.uuid(), active: z.boolean() })
  .strict();
export type OfferActiveChangedPayload = z.infer<typeof OfferActiveChangedPayloadSchema>;

export const OfferArchivedPayloadSchema = z.object({ offer_id: z.uuid() }).strict();
export type OfferArchivedPayload = z.infer<typeof OfferArchivedPayloadSchema>;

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
    // Ein Anfangsstand von vor den Feiertagen nennt sie nicht; er galt nicht an Feiertagen. Mit der Vorgabe vergleicht
    // eine Wiederholung alte und neue Ereignisse in derselben Form.
    holidays: z.boolean().default(false),
    order_types: z.array(OrderTypeSchema),
    active: z.boolean(),
    items: z.array(OfferEntryPayloadSchema),
  })
  .strict();
export type OfferCreatedPayload = z.infer<typeof OfferCreatedPayloadSchema>;
