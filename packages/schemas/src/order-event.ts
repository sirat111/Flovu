import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { DeliveryZoneAreaSchema } from './delivery-zone.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { NonNegativeCentsSchema } from './money.js';

// Ereignisarten im unveraenderlichen Event-Log; die Union ist der Grenzschutz gegen unbekannte Arten.
// Nur die `order.*`-Arten, `consent.recorded` und `customer_data.erased` tragen einen Bestellbezug, alle anderen haben
// `order_id`/`seq` null.
// Payloads sind immer personenfrei: nur IDs, Rollen, Betraege, Zeiten und feste Kategorien, nie Name,
// Adresse, E-Mail, Freitext, PIN oder Token. Die enge Payload-Form schreibt der jeweilige Kern-Befehl;
// hier wird nur ein generisches JSON-Objekt geprueft.
export const OrderEventTypeSchema = z.enum([
  'order.created',
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
  'order.cancelled',
  'order.amended',
  'order.reprint_decision',
  // Nachdruck eines Exemplars auf ausdruecklichen Wunsch des Personals (FA-06 4d); Payload
  // `OrderReprintedPayloadSchema`, nur das Exemplar.
  'order.reprinted',
  // Geänderter Bon auf ausdrücklichen Wunsch des Personals (FA-06 4e, FA-11); Payload
  // `OrderChangedBonRequestedPayloadSchema`, nur die Fassung.
  'order.changed_bon_requested',
  'order.acknowledged',
  // Notdruck (FA-06 2a, ADR 0010): Niemand hat rechtzeitig quittiert, der Bon wurde von selbst ausgeloest. Payload leer,
  // Akteur `system`; unabhaengig von `order.acknowledged`, das danach noch kommen kann.
  'order.printed_unacknowledged',
  'order.delivery_address_completed',
  'order.note_changed',
  'order.time_changed',
  // Der Inhaber hat den Hinweis auf diese unvollständig gespeicherte, beendete Bestellung gesehen (ADR 0041);
  // Payload leer, die Person nur als Akteur.
  'order.incomplete_reviewed',
  'counter.settlement_confirmed',
  'business_day.closed',
  // Ein Abschluss wieder geoeffnet (ADR 0082); Payload `business_date`, `closing_id`, `reopening_id`, `reason_code`.
  'business_day.reopened',
  'staff.signed_in',
  'auth.failed',
  'auth.locked',
  'invitation.created',
  'invitation.redeemed',
  'staff.created',
  'staff.pin_set',
  'staff.deactivated',
  'device.registered',
  'device.revoked',
  // Antwort auf „Adresse merken?" (ADR 0066); Payload `ConsentRecordedPayloadSchema`, mit Bestellbezug.
  'consent.recorded',
  // Widerruf der Einwilligung: Der Kundeneintrag ist geloescht (ADR 0066 Abschnitte 1 und 4); Payload
  // `ConsentRevokedPayloadSchema`, ohne Bestellbezug.
  'consent.revoked',
  // Die Kundendaten einer beendeten Bestellung sind geloescht, der Beleg bleibt (ADR 0066 Abschnitt 4, Q84); Payload
  // `CustomerDataErasedPayloadSchema`, mit Bestellbezug.
  'customer_data.erased',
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
  'menu_item.price_size_assigned',
  // Restaurant angelegt (Betreiber-Skript, ADR 0026); Payload `TenantCreatedPayloadSchema`.
  'tenant.created',
  // Adresse oder Telefon des Restaurants geaendert; Payload `TenantContactChangedPayloadSchema`, nur Feldnamen.
  'tenant.contact_changed',
  // Loeschfristen des Restaurants geaendert (ADR 0066 Abschnitt 6); Payload `TenantRetentionChangedPayloadSchema`, nur
  // alte und neue Monate.
  'tenant.retention_changed',
  // Ortsvorwahl des Restaurants gesetzt oder zurueckgenommen (E16, ADR 0066 Nachtrag 2026-12-11); Payload
  // `TenantAreaCodeChangedPayloadSchema`, nur ob gesetzt und Anzahlen.
  'tenant.area_code_changed',
  // Zweite Nummer zum Durchstellen gesetzt oder ersetzt (Nachtrag ADR 0013); Payload
  // `TenantTransferPhoneChangedPayloadSchema`, nie die Nummer.
  'tenant.transfer_phone_changed',
  // Grossbestellung am Telefon: Grenze oder Vorlauf geaendert (FA-01 9b); Payload `TenantLargeOrderChangedPayloadSchema`,
  // nur alte und neue Werte.
  'tenant.large_order_changed',
  // Grenzen fuer unbezahlte Website-Bestellungen geaendert (ADR 0081 Punkt 6); Payload
  // `TenantWebsiteLimitsChangedPayloadSchema`, nur alte und neue Werte.
  'tenant.website_limits_changed',
  // Sammel-Eintrag eines Speisekarten-Imports (ADR 0057), nur Anzahlen; die Einzelereignisse stehen daneben.
  'menu.imported',
  // Tagespreis-Angebot angelegt (ADR 0065); Payload `OfferCreatedPayloadSchema`, nur IDs und Preis.
  'menu_offer.created',
  // Angebot geaendert, ein- oder ausgeschaltet, entfernt (ADR 0065); Payloads `OfferUpdatedPayloadSchema`,
  // `OfferActiveChangedPayloadSchema`, `OfferArchivedPayloadSchema`, nur IDs und Zahlen.
  'menu_offer.updated',
  'menu_offer.active_changed',
  'menu_offer.archived',
  // Feiertag fuer Angebote eingetragen oder entfernt (ADR 0065, Variante B); Payload `OfferHolidayEventPayloadSchema`,
  // nur Kennung und Datum, nie die Bezeichnung.
  'offer_holiday.added',
  'offer_holiday.removed',
  // Der Betreiber geht in den Betrieb des Restaurants oder verlaesst ihn (ADR 0075 Punkt 4); ohne Payload, das Konto
  // nur als Akteur `operator:<uuid>`.
  'operator.entered',
  'operator.left',
  // KI-Annahme des Restaurants ein- oder ausgeschaltet (FA-13); Payload `VoiceIntakeSwitchedPayloadSchema`, nur alter
  // und neuer Wert, ohne Bestellbezug.
  'voice_intake.switched',
  // Die KI gab einen Anruf ab, weil kein Annahme-Tablet erreichbar war (ADR 0013), je Stille einmal; Payload
  // `VoiceIntakeDeviceUnreachablePayloadSchema`, ohne Bestellbezug.
  'voice_intake.device_unreachable',
]);
export type OrderEventType = z.infer<typeof OrderEventTypeSchema>;

export const OrderEventInputSchema = z
  .object({
    type: OrderEventTypeSchema,
    order_id: z.uuid().optional(),
    actor: ActorSchema,
    payload: z.record(z.string(), z.unknown()).optional(),
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();

export type OrderEventInput = z.infer<typeof OrderEventInputSchema>;

// Ausnahme vom Mindestbestellwert in der Payload von `order.created` (FA-05 Ausnahme 4b). Person,
// Uhrzeit und Bestellung stehen in Akteur, `occurred_at` und `order_id` der Ereigniszeile; die Payload
// traegt nur, ob die Ausnahme angewendet wurde, und dann den Mindestbestellwert der Zone. Aeltere
// Ereignisse ohne das Feld gelten als „nicht angewendet". Andere Payload-Felder werden ignoriert.
// `createOrder` prueft die Form beim Schreiben. Kuenftige Leser (Export, Audit) nutzen `safeParse` und
// melden eine Abweichung, statt den Lauf abzubrechen: das Protokoll ist unveraenderlich.
export const MinimumOrderWaiverSchema = z.union([
  z.object({
    minimum_order_waived: z.literal(true),
    // Unter 0 Cent laesst sich nichts unterschreiten: angewendet heisst Mindestwert > 0.
    min_order_cents: NonNegativeCentsSchema.positive(),
  }),
  z.object({
    minimum_order_waived: z.literal(false).default(false),
    min_order_cents: z.never().optional(),
  }),
]);
export type MinimumOrderWaiver = z.infer<typeof MinimumOrderWaiverSchema>;

// Die berechnete Summe neben einem gesetzten Gesamtpreis (Warenwert + Gebuehr), dieselbe Form in
// Ereignis, Vorschau und Detail. Paketintern, nicht ueber index.ts exportiert.
export const ComputedTotalShape = { computed_total_cents: NonNegativeCentsSchema } as const;

// Gesamtpreis von Hand in der Payload von `order.created` (ADR 0048). `total_cents` der Payload ist
// der zahlbare Betrag; gesetzt traegt die Payload dazu die berechnete Summe (Warenwert + Gebuehr).
// Person, Uhrzeit und Bestellung stehen wie bei der Mindestwert-Ausnahme in der Ereigniszeile, nie
// eine Rolle. Aeltere Ereignisse ohne das Feld gelten als „nicht gesetzt"; Leser nutzen `safeParse`.
export const ManualTotalSchema = z.union([
  z.object({
    manual_total: z.literal(true),
    ...ComputedTotalShape,
  }),
  z.object({
    manual_total: z.literal(false).default(false),
    computed_total_cents: z.never().optional(),
  }),
]);
export type ManualTotal = z.infer<typeof ManualTotalSchema>;

// Lese-Form fuer die Payload von `order.amended` (ADR 0048): ob die Aenderung einen gesetzten
// Gesamtpreis verworfen hat. Nur das Merkmal, nie ein Betrag. Aeltere Ereignisse ohne das Feld gelten
// als „nicht verworfen"; andere Payload-Felder werden ignoriert.
export const ManualTotalClearedSchema = z.object({
  manual_total_cleared: z.boolean().default(false),
});
export type ManualTotalCleared = z.infer<typeof ManualTotalClearedSchema>;

// Kombi-Gruppen der Fassung in der Payload von `order.created` und `order.amended` (ADR 0065, Nachtrag 2026-11-19): die
// Zahl der Gruppen und je Gruppe die Angebots-ID, in der Reihenfolge der Gruppen. Nie Name, Betrag oder etwas zur
// Person; den Namen liest ein Leser live aus den Stammdaten (ADR 0052). Der Kern prueft die Form beim Schreiben.
export const OrderComboEventSchema = z
  .object({
    count: z.number().int().nonnegative(),
    offer_ids: z.array(z.uuid()),
  })
  .strict()
  .refine((combos) => combos.count === combos.offer_ids.length, {
    path: ['count'],
    message: 'count differs from the offer ids',
  });
export type OrderComboEvent = z.infer<typeof OrderComboEventSchema>;

// Lese-Form: Aeltere Ereignisse ohne das Feld gelten als „keine Kombi“; andere Payload-Felder werden ignoriert. Leser
// nutzen `safeParse`, das Protokoll ist unveraenderlich.
export const OrderCombosPayloadSchema = z.object({
  combo_groups: OrderComboEventSchema.default({ count: 0, offer_ids: [] }),
});
export type OrderCombosPayload = z.infer<typeof OrderCombosPayloadSchema>;

// Payload von `delivery_zone.area_added` und `delivery_zone.area_removed` (FA-17): Das Protokoll macht den Ort
// erkennbar, auch nachdem er entfernt ist. Seit ADR 0053 entstehen diese Ereignisse nicht mehr; die alten bleiben
// unveraendert lesbar. PLZ und Ortsteil sind hier Stammdaten des Restaurants, keine Adresse
// einer Person; Strasse oder Hausnummer stehen nie darin. Der Kern schreibt den Ort wie gespeichert, auch einen
// Altbestand, der diese Form verletzt; Leser pruefen deshalb mit `safeParse`.
export const DeliveryZoneAreaEventPayloadSchema = z
  .object({
    zone_id: z.uuid(),
    area_id: z.uuid(),
    postal_code: DeliveryZoneAreaSchema.shape.postal_code,
    // `null` = ganze PLZ.
    district: DeliveryZoneAreaSchema.shape.district,
  })
  .strict();
export type DeliveryZoneAreaEventPayload = z.infer<typeof DeliveryZoneAreaEventPayloadSchema>;
