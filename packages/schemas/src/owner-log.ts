import { z } from 'zod';
import { HistoryActorKindSchema } from './actor.js';
import { AllergenSchema, AllergensSchema } from './allergen.js';
import { BusinessDateSchema } from './business-date.js';
import { DeliveryZoneAreaSchema } from './delivery-zone.js';
import { AnyDeviceKindSchema } from './device.js';
import { NonNegativeCentsSchema, PositiveCentsSchema } from './money.js';
import { ClosureKindSchema, TimeOfDaySchema, WeekdaySchema } from './opening-hours.js';
import { OrderDetailSchema } from './http/order-reads.js';
import { OrderHistoryEntrySchema, type OrderHistoryEntry } from './http/history-reads.js';
import { OpeningWindowEventSchema } from './opening-hours-commands.js';
import { CancelReasonSchema, EndedUnpaidReasonSchema } from './order-end-reason.js';
import { ManualTotalClearedSchema, OrderEventTypeSchema } from './order-event.js';
import { TaxRateSchema } from './tax-rate.js';
import { UserRoleSchema } from './user-role.js';
import { VariantMovedSchema } from './menu-size-commands.js';
import { MenuImportCountsSchema } from './menu-import.js';
import { OrderTypeSchema } from './order-type.js';
import { ReopenReasonSchema } from './reopen-business-day.js';
import { RetentionMonthsChangeSchema } from './retention.js';
import { TenantContactChangedPayloadSchema } from './tenant-contact.js';

// Protokoll des Inhabers (FA-12, FA-13, FA-17, FA-18, FA-23): wer wann was an Karte, Zeiten, Zonen und Personen
// geaendert hat, und was an Bestellungen geschah, das der Inhaber nachsehen will: Storno, Aenderung, „nicht
// abgeholt“ (ohne Uebergabe beendet), ein Gesamtpreis von Hand (ADR 0048) und das „Gesehen“ des Inhabers an einer
// unvollstaendig gespeicherten Bestellung (ADR 0041). Nie, dass das eigene Personal quittiert, liefert, uebergibt
// oder schlicht anlegt; nie Anmeldungen, Einladungen oder Kassen-Ereignisse. Der Tagesabschluss traegt kein Geld (ADR
// 0033) und steht darin, ebenso sein Wieder-Oeffnen (ADR 0082). Vom Betreiber dagegen steht alles darin
// (ADR 0075 Punkt 4): Beginn und Ende jedes Zugriffs und jede Handlung im Betrieb. Hier steht die eine Zuordnung
// Ereignisart → Bereich.

export const OwnerLogAreaSchema = z.enum([
  'orders',
  'menu',
  'hours_zones',
  'ki_stop',
  // Tagesabschluss und sein Wieder-Oeffnen (ADR 0082).
  'business_day',
  'people',
  // Wann der Betreiber im Betrieb war (ADR 0075 Punkt 4): nur Beginn und Ende eines Zugriffs.
  'operator_access',
]);
export type OwnerLogArea = z.infer<typeof OwnerLogAreaSchema>;

// Schritte an einer Bestellung, die nur dann im Protokoll stehen, wenn der Betreiber sie getan hat. Vom eigenen Personal
// kommen sie bei jeder Bestellung vor und verdeckten dort, was der Inhaber nachsehen will.
export const OwnerLogOperatorStepSchema = OrderEventTypeSchema.extract([
  'order.acknowledged',
  'order.delivered',
  'order.handed_over',
  'order.note_changed',
  'order.time_changed',
  'order.delivery_address_completed',
  'order.reprint_decision',
  'order.reprinted',
  'order.changed_bon_requested',
  'consent.recorded',
]);
export type OwnerLogOperatorStep = z.infer<typeof OwnerLogOperatorStepSchema>;

// Fehlt hier eine Ereignisart, kann der Betreiber sie nicht schreiben (`appendOrderEvent`): Er handelt nie, ohne dass
// der Inhaber es sieht.
export const OwnerLogEventTypeSchema = OrderEventTypeSchema.extract([
  'order.cancelled',
  'order.amended',
  'order.ended_unpaid',
  // Von Personal und Telefon-KI nur mit Gesamtpreis von Hand (`manual_total: true` in der Payload), vom Betreiber jede.
  'order.created',
  // Der Inhaber hat den Hinweis auf eine unvollstaendig gespeicherte Bestellung als gesehen markiert (ADR 0041).
  'order.incomplete_reviewed',
  ...OwnerLogOperatorStepSchema.options,
  'menu_item.created',
  'menu_item.archived',
  'menu_item.restored',
  'menu_item.price_changed',
  'menu_item.allergens_changed',
  'menu_item.tax_rate_changed',
  'menu_item.availability_changed',
  'menu_item.details_changed',
  'menu_ingredient.created',
  'menu_ingredient.updated',
  'menu_ingredient.archived',
  'menu_option.created',
  'menu_option.price_changed',
  'menu_option.archived',
  'menu_option.restored',
  'menu_category.created',
  'menu_category.renamed',
  'menu_category.moved',
  'menu_category.archived',
  'menu_category_size.created',
  'menu_category_size.renamed',
  'menu_category_size.moved',
  'menu_category_size.archived',
  'menu_item.price_removed',
  'menu_choice_group.created',
  'menu_choice_group.renamed',
  'menu_choice_group.archived',
  'menu_choice.created',
  'menu_choice.updated',
  'menu_choice.archived',
  'delivery_zone.created',
  'delivery_zone.updated',
  'delivery_zone.archived',
  'delivery_zone.area_added',
  'delivery_zone.area_removed',
  'pickup_time.changed',
  'opening_hours.changed',
  'closure.added',
  'closure.removed',
  'staff.created',
  'staff.pin_set',
  'staff.deactivated',
  'device.registered',
  'device.revoked',
  'menu_item.price_size_assigned',
  'menu.imported',
  'menu_offer.created',
  'menu_offer.updated',
  'menu_offer.active_changed',
  'menu_offer.archived',
  'offer_holiday.added',
  'offer_holiday.removed',
  // Loeschfristen geaendert (ADR 0066 Abschnitt 6): nur alte und neue Monate.
  'tenant.retention_changed',
  // Adresse oder Telefon des Restaurants geaendert: nur welche Felder.
  'tenant.contact_changed',
  // Der Betreiber geht in den Betrieb oder verlaesst ihn (ADR 0075 Punkt 4, Entscheidung 6).
  'operator.entered',
  'operator.left',
  // KI-Annahme ein- oder ausgeschaltet (FA-13): nur alter und neuer Wert.
  'voice_intake.switched',
  // Tag abgeschlossen oder wieder geoeffnet (ADR 0082). Der Betreiber darf beides nicht; das sperren Route und Kern.
  'business_day.closed',
  'business_day.reopened',
]);
export type OwnerLogEventType = z.infer<typeof OwnerLogEventTypeSchema>;

export const OWNER_LOG_AREA: Readonly<Record<OwnerLogEventType, OwnerLogArea>> = {
  'order.cancelled': 'orders',
  'order.amended': 'orders',
  'order.ended_unpaid': 'orders',
  'order.created': 'orders',
  'order.incomplete_reviewed': 'orders',
  'order.acknowledged': 'orders',
  'order.delivered': 'orders',
  'order.handed_over': 'orders',
  'order.note_changed': 'orders',
  'order.time_changed': 'orders',
  'order.delivery_address_completed': 'orders',
  'order.reprint_decision': 'orders',
  'order.reprinted': 'orders',
  'order.changed_bon_requested': 'orders',
  'consent.recorded': 'orders',
  'menu_item.created': 'menu',
  'menu_item.archived': 'menu',
  'menu_item.restored': 'menu',
  'menu_item.price_changed': 'menu',
  'menu_item.allergens_changed': 'menu',
  'menu_item.tax_rate_changed': 'menu',
  'menu_item.availability_changed': 'menu',
  'menu_item.details_changed': 'menu',
  'menu_ingredient.created': 'menu',
  'menu_ingredient.updated': 'menu',
  'menu_ingredient.archived': 'menu',
  'menu_option.created': 'menu',
  'menu_option.price_changed': 'menu',
  'menu_option.archived': 'menu',
  'menu_option.restored': 'menu',
  'menu_category.created': 'menu',
  'menu_category.renamed': 'menu',
  'menu_category.moved': 'menu',
  'menu_category.archived': 'menu',
  'menu_category_size.created': 'menu',
  'menu_category_size.renamed': 'menu',
  'menu_category_size.moved': 'menu',
  'menu_category_size.archived': 'menu',
  'menu_item.price_removed': 'menu',
  'menu_choice_group.created': 'menu',
  'menu_choice_group.renamed': 'menu',
  'menu_choice_group.archived': 'menu',
  'menu_choice.created': 'menu',
  'menu_choice.updated': 'menu',
  'menu_choice.archived': 'menu',
  'delivery_zone.created': 'hours_zones',
  'delivery_zone.updated': 'hours_zones',
  'delivery_zone.archived': 'hours_zones',
  'delivery_zone.area_added': 'hours_zones',
  'delivery_zone.area_removed': 'hours_zones',
  'pickup_time.changed': 'hours_zones',
  'opening_hours.changed': 'hours_zones',
  'closure.added': 'hours_zones',
  'closure.removed': 'hours_zones',
  'staff.created': 'people',
  'staff.pin_set': 'people',
  'staff.deactivated': 'people',
  'device.registered': 'people',
  'device.revoked': 'people',
  'menu_item.price_size_assigned': 'menu',
  'menu.imported': 'menu',
  'menu_offer.created': 'menu',
  'menu_offer.updated': 'menu',
  'menu_offer.active_changed': 'menu',
  'menu_offer.archived': 'menu',
  // Feiertage pflegt der Inhaber auf der Seite der Angebote.
  'offer_holiday.added': 'menu',
  'offer_holiday.removed': 'menu',
  // Eine Frist ist eine Zeitangabe wie Abholzeit und Oeffnungszeiten.
  'tenant.retention_changed': 'hours_zones',
  'tenant.contact_changed': 'hours_zones',
  'operator.entered': 'operator_access',
  'operator.left': 'operator_access',
  'voice_intake.switched': 'ki_stop',
  'business_day.closed': 'business_day',
  'business_day.reopened': 'business_day',
};

// Die Arten eines Bereichs; ohne Bereich alle Arten des Protokolls.
export function ownerLogTypesOf(area?: OwnerLogArea): OwnerLogEventType[] {
  return OwnerLogEventTypeSchema.options.filter(
    (type) => area === undefined || OWNER_LOG_AREA[type] === area,
  );
}

// Wonach sich das Protokoll auf einen Handelnden einschraenken laesst: heute nur der Betreiber.
export const OwnerLogActorFilterSchema = HistoryActorKindSchema.extract(['operator']);
export type OwnerLogActorFilter = z.infer<typeof OwnerLogActorFilterSchema>;

// Feste Obergrenze je Seite; die Uebersicht fragt weniger.
export const OWNER_LOG_PAGE_LIMIT = 50;

// --- Lese-Formen der Payloads, soweit eine Zeile sie braucht --------------------------------------------------------
// Andere Felder werden ignoriert. Eine Payload, die nicht passt, faellt einzeln heraus (das Protokoll ist
// unveraenderlich, ein Fehler darf nicht die ganze Seite kosten). Wo der Schreiber schon eine Form hat, gilt sie.

export const MenuItemRefPayloadSchema = z.object({ item_id: z.uuid() });

export const MenuItemAvailabilityPayloadSchema = z.object({
  item_id: z.uuid(),
  available: z.boolean(),
});

// `from: null`: Fuer diese Groesse gab es noch keinen Preis (ADR 0054).
export const MenuItemPricePayloadSchema = z.object({
  item_id: z.uuid(),
  variant_id: z.uuid(),
  from: NonNegativeCentsSchema.nullable(),
  to: NonNegativeCentsSchema,
});

export const MenuItemAllergensPayloadSchema = z.object({
  item_id: z.uuid(),
  from: AllergensSchema,
  to: AllergensSchema,
  warning_confirmed: z.boolean().default(false),
});

export const MenuItemTaxRatePayloadSchema = z.object({
  item_id: z.uuid(),
  from: TaxRateSchema,
  to: TaxRateSchema,
  warning_confirmed: z.boolean().default(false),
});

// Beim Wechsel der Kategorie die mitgewanderten und die weggefallenen Preise (ADR 0054 Nachtrag). Aeltere Ereignisse
// ohne die Felder heissen „nichts gewandert“: Bis dahin wechselte kein Gericht mit Groessenpreisen die Kategorie.
export const MenuItemDetailsPayloadSchema = z.object({
  item_id: z.uuid(),
  name_changed: z.boolean(),
  item_number_changed: z.boolean(),
  category_changed: z.boolean(),
  variants_moved: z.array(VariantMovedSchema).default([]),
  variants_archived: z.array(z.uuid()).default([]),
});

export const MenuIngredientCreatedPayloadSchema = z.object({
  item_id: z.uuid(),
  ingredient_id: z.uuid(),
  credit_cents: NonNegativeCentsSchema,
});

export const MenuIngredientUpdatedPayloadSchema = z.object({
  item_id: z.uuid(),
  ingredient_id: z.uuid(),
  name_changed: z.boolean(),
  credit_from: NonNegativeCentsSchema,
  credit_to: NonNegativeCentsSchema,
});

export const MenuIngredientRefPayloadSchema = z.object({
  item_id: z.uuid(),
  ingredient_id: z.uuid(),
});

export const DeliveryZoneRefPayloadSchema = z.object({ zone_id: z.uuid() });

const MinutesSchema = z.number().int().nonnegative();

// `postal_code_from`/`postal_code_to` nur, wenn die PLZ wechselte (ADR 0053); aeltere Ereignisse haben sie nie.
// `from` ist null, wenn eine Zone ohne PLZ (Altbestand) ihre erste bekommt.
export const DeliveryZoneUpdatedPayloadSchema = z.object({
  zone_id: z.uuid(),
  name_changed: z.boolean(),
  postal_code_from: DeliveryZoneAreaSchema.shape.postal_code.nullable().optional(),
  postal_code_to: DeliveryZoneAreaSchema.shape.postal_code.optional(),
  delivery_time_from: MinutesSchema.nullable(),
  delivery_time_to: MinutesSchema.nullable(),
  delivery_fee_from: NonNegativeCentsSchema.nullable(),
  delivery_fee_to: NonNegativeCentsSchema.nullable(),
  min_order_from: NonNegativeCentsSchema.nullable(),
  min_order_to: NonNegativeCentsSchema.nullable(),
});

export const PickupTimePayloadSchema = z.object({ from: MinutesSchema, to: MinutesSchema });

export const StaffRefPayloadSchema = z.object({ user_id: z.uuid() });

export const DeviceRefPayloadSchema = z.object({ device_id: z.uuid() });

// Grund-Code beim Storno und beim Beenden ohne Uebergabe; nur die festen Listen. Eine Verweisform auf einen eigenen
// Grund passt nicht und faellt wie im Verlauf einzeln heraus: Ein Storno mit eigenem Grund des Restaurants erscheint
// heute nicht im Protokoll (nur die ID im Log), bis es die Tabelle eigener Gruende gibt.
export const OrderCancelledPayloadSchema = z.object({ reason_code: CancelReasonSchema });
export const OrderEndedUnpaidPayloadSchema = z.object({ reason_code: EndedUnpaidReasonSchema });

export const OrderAmendedPayloadSchema = ManualTotalClearedSchema.extend({
  to_revision: z.number().int().positive(),
});

// Aus der Anlage eines Angebots braucht die Zeile nur Angebot und Preis; der Anfangsstand bleibt im Ereignis.
export const OfferCreatedLogPayloadSchema = z.object({
  offer_id: z.uuid(),
  price_cents: PositiveCentsSchema,
});

// `order.incomplete_reviewed` traegt nichts als ein leeres Objekt; ein Nicht-Objekt faellt einzeln heraus.
export const OrderIncompleteReviewedPayloadSchema = z.object({});

// --- Antwort ------------------------------------------------------------------------------------------------------
// Namen von Kategorie, Gericht, Groesse, Zutat, Extra, Angebot, Zone, Person und Geraet stehen so da, wie sie beim Lesen heissen (ADR 0052:
// gespeichert ist nur die ID). `null`: Es gibt die Zeile nicht mehr. Eine Bestellung nur mit ID und Nummer; keine
// Kundendaten, keine Betraege, kein Freitext.

const NameSchema = z.string().nullable();

const CountSchema = z.number().int().nonnegative();

const MenuItemEntryShape = { item: NameSchema } as const;

// Die Bestellung einer Zeile: ID zum Oeffnen der Lese-Ansicht, Nummer zum Lesen (`null`: nicht mehr lesbar).
export const OwnerLogOrderRefSchema = z
  .object({ id: z.uuid(), number: z.string().min(1).nullable() })
  .strict();
export type OwnerLogOrderRef = z.infer<typeof OwnerLogOrderRefSchema>;

const OrderEntryShape = { order: OwnerLogOrderRefSchema } as const;

// Die Kombis der Fassung (ADR 0065, Nachtrag 2026-11-19): je Gruppe der heutige Name des Angebots aus den Stammdaten,
// `null`, wenn er nicht mehr lesbar ist; gespeichert ist nur die ID. Leer ohne Kombi, nie ein Betrag.
const OrderCombosShape = { combos: z.array(NameSchema) } as const;

export const OwnerLogChangeSchema = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('order.cancelled'), ...OrderEntryShape, reason: CancelReasonSchema })
    .strict(),
  z
    .object({
      type: z.literal('order.ended_unpaid'),
      ...OrderEntryShape,
      reason: EndedUnpaidReasonSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('order.amended'),
      ...OrderEntryShape,
      revision: z.number().int().positive(),
      // Die Aenderung hat einen Gesamtpreis von Hand verworfen (ADR 0048); nie ein Betrag.
      manual_total_cleared: z.boolean(),
      ...OrderCombosShape,
    })
    .strict(),
  // Angelegt, mit oder ohne Gesamtpreis von Hand; der Betrag steht nur in der Lese-Ansicht der Bestellung. Ein Server
  // von vorher nennt nur Anlagen mit Gesamtpreis von Hand und kennt das Feld nicht: Fehlt es, war es so eine.
  z
    .object({
      type: z.literal('order.created'),
      ...OrderEntryShape,
      manual_total: z.boolean().default(true),
      ...OrderCombosShape,
    })
    .strict(),
  // Ein Schritt des Betreibers an einer Bestellung: nur die Bestellung, nie Notiz, Zeit, Adresse oder Antwort.
  z.object({ type: OwnerLogOperatorStepSchema, ...OrderEntryShape }).strict(),
  // Als gesehen markiert: nur die Bestellung, nie die Problemart oder Kundendaten.
  z.object({ type: z.literal('order.incomplete_reviewed'), ...OrderEntryShape }).strict(),
  z
    .object({
      type: z.enum(['menu_item.created', 'menu_item.archived', 'menu_item.restored']),
      ...MenuItemEntryShape,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_item.availability_changed'),
      ...MenuItemEntryShape,
      available: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_item.price_changed'),
      ...MenuItemEntryShape,
      variant: NameSchema,
      // `null`: Fuer diese Groesse gab es vorher keinen Preis.
      from_cents: NonNegativeCentsSchema.nullable(),
      to_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_item.allergens_changed'),
      ...MenuItemEntryShape,
      added: z.array(AllergenSchema),
      removed: z.array(AllergenSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_item.tax_rate_changed'),
      ...MenuItemEntryShape,
      from: TaxRateSchema,
      to: TaxRateSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_item.details_changed'),
      ...MenuItemEntryShape,
      name_changed: z.boolean(),
      item_number_changed: z.boolean(),
      category_changed: z.boolean(),
      // Die Groessen, deren Preis beim Wechsel der Kategorie wegfiel, mit ihrem heutigen Namen; fehlt, wenn keiner.
      dropped_sizes: z.array(NameSchema).min(1).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_ingredient.created'),
      ...MenuItemEntryShape,
      ingredient: NameSchema,
      credit_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_ingredient.updated'),
      ...MenuItemEntryShape,
      ingredient: NameSchema,
      name_changed: z.boolean(),
      credit_from_cents: NonNegativeCentsSchema,
      credit_to_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_ingredient.archived'),
      ...MenuItemEntryShape,
      ingredient: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_option.created'),
      ...MenuItemEntryShape,
      option: NameSchema,
      // Je Groesse in der Reihenfolge der Payload; `variant` ist der Name der Groesse beim Lesen.
      surcharges: z.array(
        z.object({ variant: NameSchema, surcharge_cents: NonNegativeCentsSchema }).strict(),
      ),
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_option.price_changed'),
      ...MenuItemEntryShape,
      option: NameSchema,
      variant: NameSchema,
      // `null`: Fuer diese Groesse gab es vorher keinen Aufpreis.
      from_cents: NonNegativeCentsSchema.nullable(),
      to_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      type: z.enum(['menu_option.archived', 'menu_option.restored']),
      ...MenuItemEntryShape,
      option: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.enum(['menu_category.created', 'menu_category.renamed', 'menu_category.archived']),
      category: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_item.price_removed'),
      ...MenuItemEntryShape,
      variant: NameSchema,
    })
    .strict(),
  // Pflicht-Auswahl (ADR 0055): `group` und `choice` heissen wie beim Lesen. `from_item` nur bei einer Kopie aus
  // „Übernehmen von“ (`null`: Das Gericht gibt es nicht mehr).
  z
    .object({
      type: z.literal('menu_choice_group.created'),
      ...MenuItemEntryShape,
      group: NameSchema,
      choices: z.array(
        z.object({ choice: NameSchema, surcharge_cents: NonNegativeCentsSchema }).strict(),
      ),
      from_item: NameSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.enum(['menu_choice_group.renamed', 'menu_choice_group.archived']),
      ...MenuItemEntryShape,
      group: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_choice.created'),
      ...MenuItemEntryShape,
      group: NameSchema,
      choice: NameSchema,
      surcharge_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_choice.updated'),
      ...MenuItemEntryShape,
      group: NameSchema,
      choice: NameSchema,
      name_changed: z.boolean(),
      surcharge_from_cents: NonNegativeCentsSchema,
      surcharge_to_cents: NonNegativeCentsSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_choice.archived'),
      ...MenuItemEntryShape,
      group: NameSchema,
      choice: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.enum([
        'menu_category_size.created',
        'menu_category_size.renamed',
        'menu_category_size.archived',
      ]),
      category: NameSchema,
      size: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_category_size.moved'),
      category: NameSchema,
      size: NameSchema,
      from_position: z.number().int().nonnegative(),
      to_position: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_category.moved'),
      category: NameSchema,
      // Plaetze ab 0, wie gespeichert; die Oberflaeche zaehlt fuer Menschen ab 1.
      from_position: z.number().int().nonnegative(),
      to_position: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.enum(['delivery_zone.created', 'delivery_zone.archived']),
      zone: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('delivery_zone.updated'),
      zone: NameSchema,
      name_changed: z.boolean(),
      postal_code_from: DeliveryZoneAreaSchema.shape.postal_code.nullable().optional(),
      postal_code_to: DeliveryZoneAreaSchema.shape.postal_code.optional(),
      delivery_time_from: MinutesSchema.nullable(),
      delivery_time_to: MinutesSchema.nullable(),
      delivery_fee_from_cents: NonNegativeCentsSchema.nullable(),
      delivery_fee_to_cents: NonNegativeCentsSchema.nullable(),
      min_order_from_cents: NonNegativeCentsSchema.nullable(),
      min_order_to_cents: NonNegativeCentsSchema.nullable(),
    })
    .strict(),
  z
    .object({
      type: z.enum(['delivery_zone.area_added', 'delivery_zone.area_removed']),
      zone: NameSchema,
      postal_code: DeliveryZoneAreaSchema.shape.postal_code,
      district: DeliveryZoneAreaSchema.shape.district,
    })
    .strict(),
  z
    .object({
      type: z.literal('pickup_time.changed'),
      from_minutes: MinutesSchema,
      to_minutes: MinutesSchema,
    })
    .strict(),
  // Kontaktdaten des Restaurants: nur welche Felder, nie ein Wert.
  z
    .object({
      type: z.literal('tenant.contact_changed'),
      fields: TenantContactChangedPayloadSchema.shape.fields,
    })
    .strict(),
  // Je Loeschfrist alte und neue Monate, `null`, wenn diese Frist unveraendert blieb.
  z
    .object({
      type: z.literal('tenant.retention_changed'),
      customer_entry_months: RetentionMonthsChangeSchema.nullable(),
      order_customer_data_months: RetentionMonthsChangeSchema.nullable(),
    })
    .strict(),
  // Der Schalter der KI-Annahme: alter und neuer Wert.
  z
    .object({
      type: z.literal('voice_intake.switched'),
      from: z.boolean(),
      to: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal('opening_hours.changed'),
      weekday: WeekdaySchema,
      windows: z.array(OpeningWindowEventSchema),
    })
    .strict(),
  z
    .object({
      type: z.enum(['closure.added', 'closure.removed']),
      kind: ClosureKindSchema,
      date_from: z.iso.date(),
      date_to: z.iso.date(),
      special_open: TimeOfDaySchema.nullable(),
      special_close: TimeOfDaySchema.nullable(),
    })
    .strict(),
  z
    .object({
      type: z.enum(['staff.created', 'staff.pin_set', 'staff.deactivated']),
      person: NameSchema,
    })
    .strict(),
  z
    .object({
      type: z.enum(['device.registered', 'device.revoked']),
      device: NameSchema,
      kind: AnyDeviceKindSchema.nullable(),
    })
    .strict(),
  // Der Einheitspreis wurde Preis dieser Groesse (ADR 0054 Nachtrag); ihr Name nach heutigem Stand.
  z
    .object({
      type: z.literal('menu_item.price_size_assigned'),
      ...MenuItemEntryShape,
      size: NameSchema,
    })
    .strict(),
  // Ein Speisekarten-Import (ADR 0057): nur Anzahlen; der Hash der Quelle bleibt im Ereignis.
  z.object({ type: z.literal('menu.imported'), ...MenuImportCountsSchema.shape }).strict(),
  // Ein Tagespreis-Angebot (ADR 0065); `offer` heisst wie beim Lesen, auch wenn es inzwischen entfernt ist.
  z
    .object({
      type: z.literal('menu_offer.created'),
      offer: NameSchema,
      price_cents: PositiveCentsSchema,
    })
    .strict(),
  // Geaendert: Preis und Geltung nur, wenn geaendert; Gerichte nur als Anzahl je Gericht, nie mit Namen. Ein Gericht,
  // das im selben Patch geht und in anderer Groesse kommt, zaehlt als `dishes_resized`, nicht als Zu- und Abgang.
  z
    .object({
      type: z.literal('menu_offer.updated'),
      offer: NameSchema,
      name_changed: z.boolean(),
      price: z
        .object({ from_cents: PositiveCentsSchema, to_cents: PositiveCentsSchema })
        .strict()
        .optional(),
      weekdays: z
        .object({ from: z.array(WeekdaySchema), to: z.array(WeekdaySchema) })
        .strict()
        .optional(),
      order_types: z
        .object({ from: z.array(OrderTypeSchema), to: z.array(OrderTypeSchema) })
        .strict()
        .optional(),
      holidays: z.object({ from: z.boolean(), to: z.boolean() }).strict().optional(),
      dishes_added: CountSchema,
      dishes_removed: CountSchema,
      dishes_resized: CountSchema,
      exceptions_added: CountSchema,
      exceptions_removed: CountSchema,
      // Nur bei einer Kombi: ob ihre Bestandteile ersetzt wurden; Gerichte und Ausnahmen zaehlen dann 0.
      components_changed: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('menu_offer.active_changed'),
      offer: NameSchema,
      active: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal('menu_offer.archived'), offer: NameSchema }).strict(),
  // Ein Feiertag der Angebote (ADR 0065, Variante B): Datum aus dem Ereignis, Bezeichnung wie beim Lesen (ADR 0052),
  // `null` ohne Bezeichnung.
  z
    .object({
      type: z.enum(['offer_holiday.added', 'offer_holiday.removed']),
      holiday_date: z.iso.date(),
      label: NameSchema,
    })
    .strict(),
  // Beginn und Ende eines Betreiber-Zugriffs (ADR 0075 Punkt 4): nur die Art. Wer handelte, steht als Art `operator` am
  // Akteur der Zeile; nie ein Konto, ein Name oder eine Bestellung.
  z.object({ type: z.literal('operator.entered') }).strict(),
  z.object({ type: z.literal('operator.left') }).strict(),
  // Tag abgeschlossen oder wieder geoeffnet (ADR 0082): nur der Geschaeftstag und der Grund aus der festen Liste.
  z.object({ type: z.literal('business_day.closed'), business_date: BusinessDateSchema }).strict(),
  z
    .object({
      type: z.literal('business_day.reopened'),
      business_date: BusinessDateSchema,
      reason: ReopenReasonSchema,
    })
    .strict(),
]);
export type OwnerLogChange = z.infer<typeof OwnerLogChangeSchema>;

// Wer geaendert hat. Name und Rolle nur bei einer Person (`staff`), live aus `users` (ADR 0052, nur fuer den Inhaber).
export const OwnerLogActorSchema = z
  .object({
    kind: HistoryActorKindSchema,
    name: NameSchema,
    role: UserRoleSchema.nullable(),
  })
  .strict();
export type OwnerLogActor = z.infer<typeof OwnerLogActorSchema>;

// Weiterblaettern rueckwaerts: Zeitpunkt in voller Genauigkeit der Datenbank (Mikrosekunden) und ID als Gleichstand.
export const OwnerLogCursorSchema = z.object({ at: z.iso.datetime(), id: z.uuid() }).strict();
export type OwnerLogCursor = z.infer<typeof OwnerLogCursorSchema>;

export const OwnerLogEntrySchema = z
  .object({
    id: z.uuid(),
    at: z.iso.datetime(),
    area: OwnerLogAreaSchema,
    actor: OwnerLogActorSchema,
    // Eine Änderung von Steuersatz oder Allergenen speichert der Kern nur nach bestätigter Warnung (FA-12). Beim
    // Anlegen eines Gerichts und beim Speisekarten-Import gibt es keine Warnung (ADR 0057, Q17).
    warning_confirmed: z.boolean(),
    change: OwnerLogChangeSchema,
  })
  .strict()
  .refine((entry) => OWNER_LOG_AREA[entry.change.type] === entry.area, {
    message: 'area must match the event type',
    path: ['area'],
  });
export type OwnerLogEntry = z.infer<typeof OwnerLogEntrySchema>;

export const OwnerLogResponseSchema = z
  .object({
    entries: z.array(OwnerLogEntrySchema).max(OWNER_LOG_PAGE_LIMIT),
    // `null`: Es gibt nichts Aelteres.
    next: OwnerLogCursorSchema.nullable(),
  })
  .strict();
export type OwnerLogResponse = z.infer<typeof OwnerLogResponseSchema>;

// Query von `GET /owner-log`. `before_at` und `before_id` nur zusammen; `role` filtert nach der Rolle der Person,
// `actor` auf alles, was der Betreiber getan hat.
export const OwnerLogQuerySchema = z
  .object({
    area: OwnerLogAreaSchema.optional(),
    actor: OwnerLogActorFilterSchema.optional(),
    role: UserRoleSchema.optional(),
    before_at: OwnerLogCursorSchema.shape.at.optional(),
    before_id: OwnerLogCursorSchema.shape.id.optional(),
    limit: z.coerce.number().int().min(1).max(OWNER_LOG_PAGE_LIMIT).optional(),
  })
  .strict()
  .refine((query) => (query.before_at === undefined) === (query.before_id === undefined), {
    message: 'before_at and before_id go together',
    path: ['before_at'],
  });
export type OwnerLogQuery = z.infer<typeof OwnerLogQuerySchema>;

// --- Lese-Ansicht einer Bestellung (`GET /owner-log/orders/:id`) -------------------------------------------------
// Nur lesen. Das Detail ist dasselbe wie in der Annahme (`GET /orders/:id`, Summen vom Server), der Verlauf derselbe
// wie dort (`GET /orders/:id/history`), je Schritt dazu die handelnde Person wie im Protokoll (ADR 0052, nur fuer den
// Inhaber).

// Schritte des Verlaufs, mit denen auch eine Person im Protokoll steht: Storno, Aenderung, Ende ohne Uebergabe und eine
// Anlage mit Gesamtpreis von Hand. Nur bei ihnen nennt die Lese-Ansicht die Person mit Namen (ADR 0052, Nachtrag
// 2026-11-10); alle anderen Schritte nur mit Art und Rolle.
export function isOwnerLogStep(step: OrderHistoryEntry): boolean {
  switch (step.type) {
    case 'order.cancelled':
    case 'order.amended':
    case 'order.ended_unpaid':
      return true;
    case 'order.created':
      return step.manual_total;
    default:
      return false;
  }
}

export const OwnerOrderHistoryEntrySchema = z
  .object({ step: OrderHistoryEntrySchema, actor: OwnerLogActorSchema })
  .strict()
  .refine((entry) => entry.actor.kind === entry.step.actor_kind, {
    message: 'actor must match the kind of the step',
    path: ['actor', 'kind'],
  })
  .refine((entry) => entry.actor.name === null || isOwnerLogStep(entry.step), {
    message: 'a name only at a step of the owner log',
    path: ['actor', 'name'],
  });
export type OwnerOrderHistoryEntry = z.infer<typeof OwnerOrderHistoryEntrySchema>;

export const OwnerOrderViewSchema = z
  .object({
    order: OrderDetailSchema,
    history: z
      .object({
        entries: z.array(OwnerOrderHistoryEntrySchema),
        // Wie im Verlauf der Annahme: Zahl der Schritte, die die Verlaufsform verletzten und darum fehlen.
        omitted: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type OwnerOrderView = z.infer<typeof OwnerOrderViewSchema>;
