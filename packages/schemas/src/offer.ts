import { z } from 'zod';
import { PositiveCentsSchema } from './money.js';
import { WeekdaySchema } from './opening-hours.js';
import { OrderTypeSchema } from './order-type.js';

// Angebote (ADR 0065 Punkt 2), Teil der einen Karte. `tenant_id` ist eine reine DB-Spalte und steht hier nicht. Dieselben
// Regeln erzwingt die Datenbank per CHECK (Migration 0041).

// Heute nur der Tagespreis; die Kombi folgt mit eigenem Datenmodell.
export const OfferKindSchema = z.enum(['daily_price']);
export type OfferKind = z.infer<typeof OfferKindSchema>;

// `include` nimmt ein Gericht in die Liste einzelner Gerichte auf, `exclude` nimmt es aus der Kategorie heraus.
export const OfferItemRoleSchema = z.enum(['include', 'exclude']);
export type OfferItemRole = z.infer<typeof OfferItemRoleSchema>;

// Ein Name ist nicht leer, wenn er nicht nur aus Leerzeichen (U+0020) besteht — genau wie `btrim(name) <> ''` in der
// Datenbank (Migrationen 0041 und 0042). Schema und Datenbank muessen gleich urteilen: Ein Name, den die Datenbank
// annimmt, darf beim Lesen nicht als ungueltig gelten. Zugeschnitten wird nicht, damit eine Kopie wortgleich bleibt.
export const OfferNameSchema = z.string().regex(/[^ ]/, 'name is blank');

// Ein Angebot wirkt nur unter dem Kartenpreis (ADR 0065 Punkt 3), wie `order_items_offer_price_ck`.
export function isBelowListPrice(unitPriceCents: number, listPriceCents: number): boolean {
  return unitPriceCents < listPriceCents;
}

const hasNoDuplicates = (values: readonly unknown[]): boolean =>
  new Set(values).size === values.length;

// Geltung als Menge von Wochentagen (0 = Sonntag wie die Oeffnungszeiten); „taeglich" sind alle sieben.
const OfferWeekdaysSchema = z
  .array(WeekdaySchema)
  .min(1)
  .max(7)
  .refine(hasNoDuplicates, 'weekday listed twice')
  .readonly();

// Einschraenkung nur nach Bestellart, nie nach Kanal (Regel 3).
const OfferOrderTypesSchema = z
  .array(OrderTypeSchema)
  .min(1)
  .refine(hasNoDuplicates, 'order type listed twice')
  .readonly();

// Mit `category_id` gilt das Angebot fuer die Gerichte der Kategorie (mit `size_id` nur deren Groesse) ausser den
// `exclude`-Zeilen; ohne `category_id` fuer die `include`-Zeilen. Eine Groesse ohne Kategorie hat keine Bedeutung.
export const OfferSchema = z
  .object({
    id: z.uuid(),
    kind: OfferKindSchema,
    name: OfferNameSchema,
    price_cents: PositiveCentsSchema,
    weekdays: OfferWeekdaysSchema,
    order_types: OfferOrderTypesSchema,
    active: z.boolean(),
    category_id: z.uuid().nullable(),
    size_id: z.uuid().nullable(),
    archived_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
  })
  .strict()
  .refine((offer) => offer.size_id === null || offer.category_id !== null, {
    message: 'size needs a category',
    path: ['size_id'],
  });
export type Offer = z.infer<typeof OfferSchema>;

// Ein Gericht eines Angebots; `size_id` leer heisst: jede Groesse des Gerichts.
export const OfferItemSchema = z
  .object({
    id: z.uuid(),
    offer_id: z.uuid(),
    item_id: z.uuid(),
    size_id: z.uuid().nullable(),
    role: OfferItemRoleSchema,
    archived_at: z.iso.datetime().nullable(),
  })
  .strict();
export type OfferItem = z.infer<typeof OfferItemSchema>;
