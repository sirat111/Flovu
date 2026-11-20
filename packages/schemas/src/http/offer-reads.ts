import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { PositiveCentsSchema } from '../money.js';
import { OfferItemRoleSchema } from '../offer.js';
import { WeekdaySchema } from '../opening-hours.js';
import { OrderTypeSchema } from '../order-type.js';
import { StoredIdSchema } from './read-shared.js';

// Leseweg der Inhaber-Seite „Angebote“ (ADR 0065 Punkt 2): alle nicht entfernten Tagespreis-Angebote, auch
// ausgeschaltete, mit dem, worauf sie zeigen, und den Hinweisen der Rechnung. Werte wie gespeichert: Ein Angebot, das
// die Pruefung der Rechnung nicht besteht, soll hier trotzdem lesbar bleiben, damit der Inhaber es repariert oder
// entfernt. Deshalb pruefen Name, Wochentage und Bestellarten nur die Form, nicht die Regeln des Anlegens.

// Kategorie oder Groesse, auf die ein Angebot zeigt; `archived`: inzwischen von der Karte entfernt.
const OwnerOfferRefSchema = z
  .object({ id: StoredIdSchema, name: z.string(), archived: z.boolean() })
  .strict();

// Ein Gericht eines Eintrags; `archived`: von der Karte genommen.
const OwnerOfferDishSchema = z
  .object({
    id: StoredIdSchema,
    name: z.string(),
    item_number: z.string().nullable(),
    archived: z.boolean(),
  })
  .strict();

// Ein aktiver Eintrag: in der Liste ein aufgenommenes Gericht, in der Kategorie eine Ausnahme. `size` leer heisst
// jede Groesse. Dieselbe Form hat ein Eintrag eines Kombi-Bestandteils (offer-combo-reads.ts).
export const OwnerOfferEntrySchema = z
  .object({
    item: OwnerOfferDishSchema,
    size: OwnerOfferRefSchema.nullable(),
    role: OfferItemRoleSchema,
  })
  .strict();

// Ein Gericht der Karte von heute, fuer das ein Angebot nicht wirkt: mit Nummer und Namen, damit die Seite es nennen
// kann, ohne die Karte zu laden — auch wenn es in keinem Eintrag steht (ein Gericht der Kategorie).
const OwnerOfferNotCheaperSchema = z
  .object({ id: StoredIdSchema, item_number: z.string().nullable(), name: z.string() })
  .strict();

// Kategorie (mit Groesse oder jeder Variante) oder Liste einzelner Gerichte; ebenso die Auswahl eines
// Kombi-Bestandteils.
export const OwnerOfferSelectionSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('category'),
      category: OwnerOfferRefSchema,
      size: OwnerOfferRefSchema.nullable(),
    })
    .strict(),
  z.object({ mode: z.literal('items') }).strict(),
]);

export const OwnerOfferSchema = z
  .object({
    id: StoredIdSchema,
    name: z.string(),
    price_cents: PositiveCentsSchema,
    weekdays: z.array(WeekdaySchema).readonly(),
    // Gilt zusaetzlich an den eingetragenen Feiertagen des Restaurants (ADR 0065, Variante B).
    holidays: z.boolean(),
    order_types: z.array(OrderTypeSchema).readonly(),
    active: z.boolean(),
    selection: OwnerOfferSelectionSchema,
    entries: z.array(OwnerOfferEntrySchema).readonly(),
    // Wie viele Gerichte der Karte von heute das Angebot auswaehlt, unabhaengig von Tag, Bestellart und an/aus.
    matched_item_count: z.number().int().nonnegative(),
    // Ausgewaehlte Gerichte, bei denen der Angebotspreis in mindestens einer Groesse nicht unter dem Kartenpreis
    // liegt: Dort wirkt das Angebot nicht (ADR 0065 Punkt 3). Feste Reihenfolge, damit dieselben Daten dieselbe
    // Antwort geben: mit Nummer zuerst, nach Nummer als Text verglichen („10“ vor „2“), dann nach Name, dann nach ID.
    // Für die Anzeige ordnet die App selbst.
    not_cheaper_items: z.array(OwnerOfferNotCheaperSchema).readonly(),
    // Ob das Angebot am laufenden Geschaeftstag des Restaurants gilt (ADR 0065 Punkt 5): Der Tag gehoert zu seinen
    // Wochentagen, oder es gilt an Feiertagen und der Tag ist als Feiertag eingetragen. Nur der Tag, unabhaengig von
    // Bestellart und an/aus; ein Angebot, das die Pruefung der Rechnung nicht besteht, gilt an keinem Tag. Der Server
    // sagt es, damit die App keinen Wochentag aus der Uhr des Geraets rechnet.
    applies_today: z.boolean(),
  })
  .strict();
export type OwnerOffer = z.infer<typeof OwnerOfferSchema>;

// Was an einem Angebot nicht stimmt; je Angebot und Art hoechstens einmal, nur IDs, nie Namen oder Preise.
const OwnerOfferProblemSchema = z.enum([
  // Besteht die Pruefung der Rechnung oder die Lese-Form nicht; die Rechnung laesst es still weg.
  'invalid_offer',
  'category_archived',
  // Die Groesse des Angebots oder eines Eintrags ist entfernt.
  'size_archived',
  // Ein aufgenommenes Gericht ist von der Karte genommen.
  'item_archived',
  // Die Groesse eines Eintrags gehoert nicht mehr zur Kategorie des Gerichts (das Gericht wurde umgehaengt).
  'size_not_in_item_category',
  // Trifft heute kein Gericht der Karte: die Liste ohne wirksamen Eintrag, die Kategorie leer, alle ausgenommen oder
  // keins mit Preis in der Groesse. Nennt schon eine genauere Art den Grund (`category_archived`, `size_archived`,
  // `item_archived`, `size_not_in_item_category`), steht nur die.
  'no_effective_item',
  // Es waehlt Gerichte aus, ist aber fuer keines guenstiger als die Karte.
  'never_cheaper',
  // Es gilt nur an Feiertagen, aber ab dem laufenden Geschaeftstag ist keiner eingetragen.
  'no_upcoming_holiday',
]);
export type OwnerOfferProblem = z.infer<typeof OwnerOfferProblemSchema>;

const OwnerOfferIssueSchema = z
  .object({ offer_id: StoredIdSchema, problem: OwnerOfferProblemSchema })
  .strict();
export type OwnerOfferIssue = z.infer<typeof OwnerOfferIssueSchema>;

// Ein eingetragener Feiertag (ADR 0065, Variante B); `label` leer heisst ohne Bezeichnung.
export const OwnerOfferHolidaySchema = z
  .object({ id: StoredIdSchema, holiday_date: BusinessDateSchema, label: z.string().nullable() })
  .strict();
export type OwnerOfferHoliday = z.infer<typeof OwnerOfferHolidaySchema>;

export const OwnerOffersResponseSchema = z
  .object({
    offers: z.array(OwnerOfferSchema).readonly(),
    // Die nicht entfernten Feiertage ab dem laufenden Geschaeftstag, nach Datum.
    upcoming_holidays: z.array(OwnerOfferHolidaySchema).readonly(),
    incomplete: z.array(OwnerOfferIssueSchema).readonly(),
  })
  .strict();
export type OwnerOffersResponse = z.infer<typeof OwnerOffersResponseSchema>;
