import { z } from 'zod';
import { NonNegativeCentsSchema, PositiveCentsSchema } from '../money.js';
import { ComboComponentIndexSchema } from '../offer-combo.js';
import { OfferSelectionSchema } from '../offer-commands.js';
import { WeekdaySchema } from '../opening-hours.js';
import { OrderTypeSchema } from '../order-type.js';
import { UserRoleSchema } from '../user-role.js';
import { OwnerOfferEntrySchema, OwnerOfferSelectionSchema } from './offer-reads.js';
import { StoredIdSchema } from './read-shared.js';

// Leseweg der Kombis auf der Inhaber-Seite „Angebote“ (ADR 0065, Nachtrag 2026-11-19): alle nicht entfernten Kombis,
// auch ausgeschaltete, mit ihren Bestandteilen, den Namen dessen, was sie auswaehlen, und den Warnungen der Pflege.
// Werte wie gespeichert und nur in ihrer Form geprueft, nicht nach den Regeln des Anlegens: Eine Kombi, die die
// Rechnung nicht nutzen kann, bleibt lesbar, damit der Inhaber sie repariert oder entfernt. Neben `GET /offers`, das
// unveraendert nur Tagespreise liefert.

// Ein inklusiver Belag, wie gespeichert (normalisiert). `offered`: Er ist bei mindestens einem Gericht, das der
// Bestandteil heute auswaehlt, ein Extra; sonst wird er nie gratis.
const OwnerComboIncludedToppingSchema = z
  .object({ name: z.string(), offered: z.boolean() })
  .strict();

// Ein Extra der Gerichte, die der Bestandteil heute auswaehlt: `key` in der Form, in der ein inklusiver Belag
// gespeichert und verglichen wird (`normalizeToppingName`), `name` zur Anzeige. Je `key` einmal, nach `key` geordnet.
const OwnerComboAvailableToppingSchema = z.object({ key: z.string(), name: z.string() }).strict();

const OwnerComboComponentSchema = z
  .object({
    quantity: z.number().int().min(1),
    included_topping_count: z.number().int().nonnegative(),
    selection: OwnerOfferSelectionSchema,
    entries: z.array(OwnerOfferEntrySchema).readonly(),
    // Wie viele Gerichte der Karte von heute der Bestandteil auswaehlt, unabhaengig von Tag, Bestellart und an/aus.
    matched_item_count: z.number().int().nonnegative(),
    included_toppings: z.array(OwnerComboIncludedToppingSchema).readonly(),
    available_toppings: z.array(OwnerComboAvailableToppingSchema).readonly(),
  })
  .strict();

// Eine Warnung: ohne Stelle betrifft sie die ganze Kombi, mit Stelle einen Bestandteil.
const OwnerComboWarningSchema = z.union([
  z
    .object({
      code: z.enum([
        // Besteht die Pruefung der Rechnung nicht (etwa ohne Bestandteil); die Rechnung laesst sie still weg.
        'invalid_offer',
        // Der Kombipreis liegt nicht unter der Summe der guenstigsten Kartenpreise der Bestandteile: Fuer die
        // guenstigste Wahl wirkt die Kombi nicht.
        'not_cheaper',
        // Sie gilt nur an Feiertagen, aber ab dem laufenden Geschaeftstag ist keiner eingetragen.
        'no_upcoming_holiday',
      ]),
      component_index: z.null(),
    })
    .strict(),
  z
    .object({
      code: z.enum([
        'category_archived',
        // Die Groesse des Bestandteils oder eines Eintrags ist entfernt.
        'size_archived',
        // Ein aufgenommenes Gericht ist von der Karte genommen.
        'item_archived',
        // Die Groesse eines Eintrags gehoert nicht mehr zur Kategorie des Gerichts.
        'size_not_in_item_category',
        // Trifft heute kein Gericht der Karte; nennt schon eine der Arten oben den Grund, steht nur die.
        'no_effective_item',
        // Weniger Belag-Namen als inklusive Belaege je Stueck.
        'toppings_fewer_than_included',
        // Belag-Namen, aber kein Belag inklusive.
        'toppings_without_included',
        // Ein Belag-Name ist bei keinem ausgewaehlten Gericht ein Extra, etwa nach dem Umbenennen des Extras.
        'topping_not_offered',
      ]),
      component_index: ComboComponentIndexSchema,
    })
    .strict(),
]);
export type OwnerComboWarning = z.infer<typeof OwnerComboWarningSchema>;

export const OwnerComboSchema = z
  .object({
    id: StoredIdSchema,
    name: z.string(),
    price_cents: PositiveCentsSchema,
    weekdays: z.array(WeekdaySchema).readonly(),
    holidays: z.boolean(),
    order_types: z.array(OrderTypeSchema).readonly(),
    active: z.boolean(),
    // In ihrer Reihenfolge in der Kombi.
    components: z.array(OwnerComboComponentSchema).readonly(),
    // Summe der guenstigsten Kartenpreise je Stueck ueber alle Bestandteile (ohne Wahl und Extras); leer, wenn ein
    // Bestandteil heute nichts auswaehlt.
    cheapest_list_price_sum_cents: NonNegativeCentsSchema.nullable(),
    // Ob die Kombi am laufenden Geschaeftstag gilt, nur nach dem Tag wie beim Tagespreis (`applies_today`).
    applies_today: z.boolean(),
    // Erst die Warnungen der Kombi, dann je Bestandteil in seiner Reihenfolge; je Art und Stelle hoechstens einmal.
    warnings: z.array(OwnerComboWarningSchema).readonly(),
  })
  .strict();
export type OwnerCombo = z.infer<typeof OwnerComboSchema>;

export const OwnerCombosResponseSchema = z
  .object({
    // Nach Name (Code-Einheiten), dann ID.
    combos: z.array(OwnerComboSchema).readonly(),
    // Kombis, die sich nicht einmal in dieser Form lesen lassen: nur ihre ID, nach ID.
    unreadable: z.array(StoredIdSchema).readonly(),
  })
  .strict();
export type OwnerCombosResponse = z.infer<typeof OwnerCombosResponseSchema>;

// Die Belaege zur Auswahl fuer eine noch nicht gespeicherte Auswahl eines Bestandteils (`POST /offers/combos/toppings`):
// die Auswahl in derselben Form wie beim Anlegen, die Antwort in derselben Form wie `available_toppings` der Liste.
export const ComboToppingsBodySchema = z.object({ selection: OfferSelectionSchema }).strict();
export type ComboToppingsBody = z.infer<typeof ComboToppingsBodySchema>;

// Eingabe des Kerns: dazu die Rolle aus der Sitzung, nie aus dem Body.
export const ComboToppingsInputSchema = z
  .object({ role: UserRoleSchema, selection: OfferSelectionSchema })
  .strict();
export type ComboToppingsInput = z.infer<typeof ComboToppingsInputSchema>;

export const ComboToppingsResponseSchema = z
  .object({ available_toppings: z.array(OwnerComboAvailableToppingSchema).readonly() })
  .strict();
export type ComboToppingsResponse = z.infer<typeof ComboToppingsResponseSchema>;
