import { z } from 'zod';
import { PositiveCentsSchema } from './money.js';
import { WeekdaySchema } from './opening-hours.js';
import { OrderTypeSchema } from './order-type.js';

// Angebote (ADR 0065 Punkt 2), Teil der einen Karte. `tenant_id` ist eine reine DB-Spalte und steht hier nicht. Dieselben
// Regeln erzwingt die Datenbank per CHECK (Migration 0041).

// Tagespreis (ADR 0065 Punkt 3) und Kombi (Punkte 6-7, Nachtrag 2026-11-19). Bei der Kombi ist `price_cents` der
// Kombipreis; ihre Auswahl steht je Bestandteil (offer-combo.ts), nicht am Angebot.
export const OfferKindSchema = z.enum(['daily_price', 'combo']);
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

// Geltung als Menge von Wochentagen (0 = Sonntag wie die Oeffnungszeiten); „taeglich" sind alle sieben. Gespeichert
// darf sie leer sein, wenn das Angebot allein an Feiertagen gilt (`offers_days_ck`); die Regel dafuer steht am Objekt.
export const OfferWeekdaysSchema = z
  .array(WeekdaySchema)
  .max(7)
  .refine(hasNoDuplicates, 'weekday listed twice')
  .readonly();

// Einschraenkung nur nach Bestellart, nie nach Kanal (Regel 3). Hoechstens jede Bestellart einmal, wie die Wochentage.
export const OfferOrderTypesSchema = z
  .array(OrderTypeSchema)
  .min(1)
  .max(OrderTypeSchema.options.length)
  .refine(hasNoDuplicates, 'order type listed twice')
  .readonly();

// Mit `category_id` gilt das Angebot fuer die Gerichte der Kategorie (mit `size_id` nur deren Groesse) ausser den
// `exclude`-Zeilen; ohne `category_id` fuer die `include`-Zeilen. Eine Groesse ohne Kategorie hat keine Bedeutung.
// Die Objektform steht ohne Verfeinerung fuer sich, weil Zod 4 auf einem verfeinerten Objekt kein `.pick` erlaubt; auch die
// Lese-Form der Kombi (offer-combo.ts) nimmt ihre Felder daraus.
export const OfferObjectSchema = z
  .object({
    id: z.uuid(),
    kind: OfferKindSchema,
    name: OfferNameSchema,
    price_cents: PositiveCentsSchema,
    weekdays: OfferWeekdaysSchema,
    // Gilt zusaetzlich an den eingetragenen Feiertagen des Restaurants (ADR 0065, Variante B).
    holidays: z.boolean(),
    order_types: OfferOrderTypesSchema,
    active: z.boolean(),
    category_id: z.uuid().nullable(),
    size_id: z.uuid().nullable(),
    archived_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
  })
  .strict();

const sizeNeedsCategory = (offer: {
  readonly category_id: string | null;
  readonly size_id: string | null;
}): boolean => offer.size_id === null || offer.category_id !== null;
const SIZE_NEEDS_CATEGORY = { message: 'size needs a category', path: ['size_id'] };

// Eine Kombi waehlt je Bestandteil aus, nie am Angebot, wie `offers_combo_selection_ck`.
const comboHasNoSelection = (offer: {
  readonly kind: OfferKind;
  readonly category_id: string | null;
  readonly size_id: string | null;
}): boolean => offer.kind !== 'combo' || (offer.category_id === null && offer.size_id === null);
const COMBO_HAS_NO_SELECTION = { message: 'combo selects per component', path: ['category_id'] };

// Ein Angebot gilt an mindestens einem Tag: an einem Wochentag oder an Feiertagen, wie `offers_days_ck`. Dieselbe Regel
// fuer die Lese-Formen und fuer Anlegen und Aendern im Kern.
export const hasSomeDay = (offer: {
  readonly weekdays: readonly unknown[];
  readonly holidays: boolean;
}): boolean => offer.weekdays.length > 0 || offer.holidays;
const SOME_DAY = { message: 'no weekday and no holidays', path: ['weekdays'] };

export const OfferSchema = OfferObjectSchema.refine(sizeNeedsCategory, SIZE_NEEDS_CATEGORY)
  .refine(hasSomeDay, SOME_DAY)
  .refine(comboHasNoSelection, COMBO_HAS_NO_SELECTION);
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

// Ein Tagespreis-Angebot, wie die Rechnung es liest (ADR 0065 Punkt 3): ohne Anlegezeit, mit seinen Gerichten. Nur die
// Art Tagespreis passt hinein; eine spaetere andere Art laesst sich gar nicht erst uebergeben.
export const DailyPriceOfferSchema = OfferObjectSchema.pick({
  id: true,
  name: true,
  price_cents: true,
  weekdays: true,
  holidays: true,
  order_types: true,
  active: true,
  category_id: true,
  size_id: true,
  archived_at: true,
})
  .extend({
    kind: OfferKindSchema.extract(['daily_price']),
    items: z
      .array(
        OfferItemSchema.pick({ item_id: true, size_id: true, role: true, archived_at: true })
          .strict()
          .readonly(),
      )
      .readonly(),
  })
  .strict()
  .refine(sizeNeedsCategory, SIZE_NEEDS_CATEGORY)
  .refine(hasSomeDay, SOME_DAY)
  .readonly();
export type DailyPriceOffer = z.infer<typeof DailyPriceOfferSchema>;
