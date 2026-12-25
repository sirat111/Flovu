import { sql, type Tx } from '@fluvo/db';
import {
  ClosureEventPayloadSchema,
  DeliveryZoneAreaEventPayloadSchema,
  DeliveryZoneRefPayloadSchema,
  DeliveryZoneUpdatedPayloadSchema,
  AnyDeviceKindSchema,
  DeviceRefPayloadSchema,
  DeviceRegisteredPayloadSchema,
  MenuCategoryMovedPayloadSchema,
  MenuCategoryRefPayloadSchema,
  ManualTotalSchema,
  MenuImportedPayloadSchema,
  OfferActiveChangedPayloadSchema,
  OfferArchivedPayloadSchema,
  ComboOfferUpdatedPayloadSchema,
  type ComboOfferUpdatedPayload,
  OfferCreatedLogPayloadSchema,
  OfferHolidayEventPayloadSchema,
  OfferUpdatedPayloadSchema,
  type OfferUpdatedPayload,
  MenuIngredientCreatedPayloadSchema,
  MenuIngredientRefPayloadSchema,
  MenuIngredientUpdatedPayloadSchema,
  MenuItemAllergensPayloadSchema,
  MenuItemAvailabilityPayloadSchema,
  MenuItemDetailsPayloadSchema,
  MenuItemPricePayloadSchema,
  MenuItemPriceRemovedPayloadSchema,
  MenuItemPriceSizeAssignedPayloadSchema,
  CategorySizeArchivedPayloadSchema,
  CategorySizeMovedPayloadSchema,
  CategorySizeRefPayloadSchema,
  MenuItemRefPayloadSchema,
  MenuItemTaxRatePayloadSchema,
  MenuOptionCreatedPayloadSchema,
  MenuOptionPricePayloadSchema,
  MenuOptionRefPayloadSchema,
  MenuChoiceCreatedPayloadSchema,
  MenuChoiceGroupCreatedPayloadSchema,
  MenuChoiceGroupRefPayloadSchema,
  MenuChoiceRefPayloadSchema,
  MenuChoiceUpdatedPayloadSchema,
  OpeningHoursChangedPayloadSchema,
  OrderAmendedPayloadSchema,
  OrderCombosPayloadSchema,
  OrderIncompleteReviewedPayloadSchema,
  OrderCancelledPayloadSchema,
  OrderEndedUnpaidPayloadSchema,
  OWNER_LOG_AREA,
  OwnerLogEventTypeSchema,
  ownerLogTypesOf,
  PickupTimePayloadSchema,
  StaffRefPayloadSchema,
  TenantContactChangedPayloadSchema,
  TenantRetentionChangedPayloadSchema,
  VoiceIntakeSwitchedPayloadSchema,
  type AnyDeviceKind,
  OwnerLogOperatorStepSchema,
  type OwnerLogActor,
  type OwnerLogActorFilter,
  type OwnerLogArea,
  type OwnerLogChange,
  type OwnerLogCursor,
  type OwnerLogEntry,
  type OwnerLogEventType,
  type OwnerLogOperatorStep,
  type OwnerLogOrderRef,
  type OwnerLogResponse,
  type UserRole,
} from '@fluvo/schemas';
import { toIso } from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';
import { LOGGED_ORDER_EVENTS, namedActorOf, USER_ID_OF_ACTOR } from './staff-names.js';

// Protokoll des Inhabers (FA-12, FA-13, FA-17, FA-18, FA-23): die Pflege-Ereignisse und die protokollwuerdigen
// Bestell-Ereignisse aus dem unveraenderlichen Event-Log, nur gelesen (Regel 7). Welche Arten dazugehoeren, sagt
// allein `OWNER_LOG_AREA` im Schema. Pflege-Ereignisse haben keinen Bestellbezug; von den Bestell-Ereignissen des
// Restaurants zaehlen Storno, Aenderung, Ende ohne Uebergabe, das „Gesehen“ an einer unvollstaendig gespeicherten
// Bestellung und eine Anlage mit Gesamtpreis von Hand. Der Teilindex `order_events_tenant_owner_log_idx` (Migration
// 0039) traegt genau diese Ereignisse nach Zeit rueckwaerts, ohne die uebrigen Bestell-Ereignisse zu lesen; fuer einen
// Pflege-Bereich allein reicht `..._unbound_occurred_idx` (0026).
//
// Vom Betreiber steht jedes Ereignis im Protokoll (ADR 0075 Punkt 4): Beginn und Ende des Zugriffs, Pflege und jeder
// Schritt an einer Bestellung. Deshalb liest ihn ein eigener Teil der Abfrage ueber `order_events_tenant_operator_idx`;
// eine gemeinsame Bedingung passte auf keinen der Teilindizes und laese das ganze Log.
//
// Namen (Kategorie, Gericht, Groesse, Zutat, Extra, Wahlgruppe, Option, Angebot, Zone, Person, Geraet) kommen beim Lesen aus den Stammdaten; gespeichert ist nur
// die ID (ADR 0052). Der Name der handelnden Person geht nur an den Inhaber; das Gate macht die Route. Eine Payload,
// die nicht zur Lese-Form passt, faellt einzeln heraus; der Aufrufer loggt nur ihre ID.

export interface ReadOwnerLogInput {
  readonly area?: OwnerLogArea;
  readonly role?: UserRole;
  // Nur, was der Betreiber getan hat.
  readonly actor?: OwnerLogActorFilter;
  readonly before?: OwnerLogCursor;
  readonly limit: number;
}

export interface OwnerLogRead {
  readonly page: OwnerLogResponse;
  readonly brokenEventIds: readonly string[];
}

type EventRow = {
  id: string;
  type: string;
  order_id: string | null;
  payload: unknown;
  actor: string;
  occurred_at: Date | string;
  cursor_at: string;
  user_name: string | null;
  user_role: string | null;
};

// Ein SQL-Baustein; `drizzle-orm` importiert der Kern nicht direkt (ADR 0020).
type SqlFragment = ReturnType<typeof sql>;

type NameRow = { id: string; name: string | null };
type DeviceRow = { id: string; label: string | null; kind: string };

// IDs, deren Namen eine Seite braucht; je Stammdatentabelle eine Abfrage.
interface Wanted {
  readonly categories: Set<string>;
  readonly orders: Set<string>;
  readonly items: Set<string>;
  readonly variants: Set<string>;
  readonly sizes: Set<string>;
  readonly ingredients: Set<string>;
  readonly options: Set<string>;
  readonly choiceGroups: Set<string>;
  readonly choices: Set<string>;
  readonly offers: Set<string>;
  readonly holidays: Set<string>;
  readonly zones: Set<string>;
  readonly users: Set<string>;
  readonly devices: Set<string>;
}

interface Names {
  readonly categories: ReadonlyMap<string, string | null>;
  readonly orders: ReadonlyMap<string, string | null>;
  readonly items: ReadonlyMap<string, string | null>;
  readonly variants: ReadonlyMap<string, string | null>;
  readonly sizes: ReadonlyMap<string, string | null>;
  readonly ingredients: ReadonlyMap<string, string | null>;
  readonly options: ReadonlyMap<string, string | null>;
  readonly choiceGroups: ReadonlyMap<string, string | null>;
  readonly choices: ReadonlyMap<string, string | null>;
  readonly offers: ReadonlyMap<string, string | null>;
  readonly holidays: ReadonlyMap<string, string | null>;
  readonly zones: ReadonlyMap<string, string | null>;
  readonly users: ReadonlyMap<string, string | null>;
  readonly devices: ReadonlyMap<
    string,
    { readonly label: string | null; readonly kind: AnyDeviceKind | null }
  >;
}

// Eine gelesene Payload, die erst mit den Namen zur Zeile wird.
interface Pending {
  readonly warning: boolean;
  readonly build: (names: Names) => OwnerLogChange;
}

// Das Ergebnis von `schema.safeParse`, soweit es hier gebraucht wird.
interface Parser<T> {
  safeParse(
    input: unknown,
  ): { readonly success: true; readonly data: T } | { readonly success: false };
}

function read<T>(
  schema: Parser<T>,
  payload: unknown,
  then: (data: T) => Pending,
): Pending | undefined {
  const parsed = schema.safeParse(payload);
  return parsed.success ? then(parsed.data) : undefined;
}

const name = (map: ReadonlyMap<string, string | null>, id: string): string | null =>
  map.get(id) ?? null;

const calm = (build: (names: Names) => OwnerLogChange): Pending => ({ warning: false, build });

function isOperatorStep(type: OwnerLogEventType): type is OwnerLogOperatorStep {
  return OwnerLogOperatorStepSchema.safeParse(type).success;
}

// Die Bestell-Arten des Protokolls; nur sie tragen eine Bestellung.
type OrderLogEventType = Extract<OwnerLogEventType, `order.${string}`> | OwnerLogOperatorStep;

function isOrderLogType(type: OwnerLogEventType): type is OrderLogEventType {
  return type.startsWith('order.') || isOperatorStep(type);
}

// Die Kombis einer Fassung als Namen von heute (ADR 0052): gespeichert ist je Gruppe nur die Angebots-ID. Ein
// Ereignis von vor den Kombis traegt das Feld nicht und nennt keine; ein ungueltiges Feld laesst die Zeile herausfallen.
function combosOf(payload: unknown, want: Wanted): ((n: Names) => (string | null)[]) | undefined {
  const parsed = OrderCombosPayloadSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const ids = parsed.data.combo_groups.offer_ids;
  for (const id of ids) want.offers.add(id);
  return (n) => ids.map((id) => name(n.offers, id));
}

function orderPendingOf(
  type: OrderLogEventType,
  payload: unknown,
  orderId: string | null,
  want: Wanted,
): Pending | undefined {
  // Ein Bestell-Ereignis ohne Bestellung waere kaputt und faellt heraus.
  const ofOrder = <T>(
    schema: Parser<T>,
    then: (data: T, order: (n: Names) => OwnerLogOrderRef) => Pending | undefined,
  ): Pending | undefined => {
    if (orderId === null) return undefined;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return undefined;
    want.orders.add(orderId);
    return then(parsed.data, (n) => ({ id: orderId, number: name(n.orders, orderId) }));
  };
  // Was der Betreiber eintrug (Notiz, Zeit, Adresse, Antwort), steht nicht in der Zeile: Seine Payload wird nicht
  // gelesen und kann die Zeile auch nicht verhindern.
  if (isOperatorStep(type)) {
    if (orderId === null) return undefined;
    want.orders.add(orderId);
    return calm((n) => ({ type, order: { id: orderId, number: name(n.orders, orderId) } }));
  }
  switch (type) {
    case 'order.cancelled':
      return ofOrder(OrderCancelledPayloadSchema, (p, order) =>
        calm((n) => ({ type, order: order(n), reason: p.reason_code })),
      );
    case 'order.ended_unpaid':
      return ofOrder(OrderEndedUnpaidPayloadSchema, (p, order) =>
        calm((n) => ({ type, order: order(n), reason: p.reason_code })),
      );
    case 'order.amended':
      return ofOrder(OrderAmendedPayloadSchema, (p, order) => {
        const combos = combosOf(payload, want);
        return combos === undefined
          ? undefined
          : calm((n) => ({
              type,
              order: order(n),
              revision: p.to_revision,
              manual_total_cleared: p.manual_total_cleared,
              combos: combos(n),
            }));
      });
    case 'order.created':
      return ofOrder(ManualTotalSchema, (p, order) => {
        const combos = combosOf(payload, want);
        return combos === undefined
          ? undefined
          : calm((n) => ({
              type,
              order: order(n),
              manual_total: p.manual_total,
              combos: combos(n),
            }));
      });
    case 'order.incomplete_reviewed':
      // Die Payload ist leer; was die Bestellung unvollständig machte, steht bewusst nicht in der Zeile.
      return ofOrder(OrderIncompleteReviewedPayloadSchema, (_p, order) =>
        calm((n) => ({ type, order: order(n) })),
      );
  }
}

function pendingOf(
  type: OwnerLogEventType,
  payload: unknown,
  orderId: string | null,
  want: Wanted,
): Pending | undefined {
  if (isOrderLogType(type)) return orderPendingOf(type, payload, orderId, want);
  if (isOfferLogType(type)) return offerPendingOf(type, payload, want);
  if (isOperatorAccessType(type)) return operatorAccessPendingOf(type);
  return maintenancePendingOf(type, payload, want);
}

// Pflege von Karte, Liefergebiet, Zeiten und Betrieb: alles ohne Bestellbezug, was keinen eigenen Zweig oben hat.
function maintenancePendingOf(
  type: Exclude<OwnerLogEventType, OrderLogEventType | OfferLogEventType | OperatorAccessEventType>,
  payload: unknown,
  want: Wanted,
): Pending | undefined {
  const item = (id: string) => {
    want.items.add(id);
    return (n: Names) => name(n.items, id);
  };
  switch (type) {
    case 'menu_item.created':
    case 'menu_item.archived':
    case 'menu_item.restored':
      return read(MenuItemRefPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        return calm((n) => ({ type, item: itemName(n) }));
      });
    case 'menu_item.availability_changed':
      return read(MenuItemAvailabilityPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        return calm((n) => ({ type, item: itemName(n), available: p.available }));
      });
    case 'menu_item.price_changed':
      return read(MenuItemPricePayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.variants.add(p.variant_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          variant: name(n.variants, p.variant_id),
          from_cents: p.from,
          to_cents: p.to,
        }));
      });
    case 'menu_item.allergens_changed':
      return read(MenuItemAllergensPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        return {
          warning: p.warning_confirmed,
          build: (n) => ({
            type,
            item: itemName(n),
            added: p.to.filter((a) => !p.from.includes(a)),
            removed: p.from.filter((a) => !p.to.includes(a)),
          }),
        };
      });
    case 'menu_item.tax_rate_changed':
      return read(MenuItemTaxRatePayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        return {
          warning: p.warning_confirmed,
          build: (n) => ({ type, item: itemName(n), from: p.from, to: p.to }),
        };
      });
    case 'menu_item.details_changed':
      return read(MenuItemDetailsPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        // Ein weggefallener Preis haengt archiviert an seiner alten Groesse; ihr Name nach heutigem Stand.
        for (const id of p.variants_archived) want.variants.add(id);
        return calm((n) => ({
          type,
          item: itemName(n),
          name_changed: p.name_changed,
          item_number_changed: p.item_number_changed,
          category_changed: p.category_changed,
          ...(p.variants_archived.length === 0
            ? {}
            : { dropped_sizes: p.variants_archived.map((id) => name(n.variants, id)) }),
        }));
      });
    case 'menu_ingredient.created':
      return read(MenuIngredientCreatedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.ingredients.add(p.ingredient_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          ingredient: name(n.ingredients, p.ingredient_id),
          credit_cents: p.credit_cents,
        }));
      });
    case 'menu_ingredient.updated':
      return read(MenuIngredientUpdatedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.ingredients.add(p.ingredient_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          ingredient: name(n.ingredients, p.ingredient_id),
          name_changed: p.name_changed,
          credit_from_cents: p.credit_from,
          credit_to_cents: p.credit_to,
        }));
      });
    case 'menu_ingredient.archived':
      return read(MenuIngredientRefPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.ingredients.add(p.ingredient_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          ingredient: name(n.ingredients, p.ingredient_id),
        }));
      });
    case 'menu_option.created':
      return read(MenuOptionCreatedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.options.add(p.option_id);
        for (const s of p.surcharges) want.variants.add(s.variant_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          option: name(n.options, p.option_id),
          surcharges: p.surcharges.map((s) => ({
            variant: name(n.variants, s.variant_id),
            surcharge_cents: s.surcharge_cents,
          })),
        }));
      });
    case 'menu_option.price_changed':
      return read(MenuOptionPricePayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.options.add(p.option_id);
        want.variants.add(p.variant_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          option: name(n.options, p.option_id),
          variant: name(n.variants, p.variant_id),
          from_cents: p.from,
          to_cents: p.to,
        }));
      });
    case 'menu_option.archived':
    case 'menu_option.restored':
      return read(MenuOptionRefPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.options.add(p.option_id);
        return calm((n) => ({ type, item: itemName(n), option: name(n.options, p.option_id) }));
      });
    case 'menu_choice_group.created':
      return read(MenuChoiceGroupCreatedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        const fromName = p.from_item_id === undefined ? undefined : item(p.from_item_id);
        want.choiceGroups.add(p.group_id);
        for (const c of p.choices) want.choices.add(c.choice_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          group: name(n.choiceGroups, p.group_id),
          choices: p.choices.map((c) => ({
            choice: name(n.choices, c.choice_id),
            surcharge_cents: c.surcharge_cents,
          })),
          ...(fromName === undefined ? {} : { from_item: fromName(n) }),
        }));
      });
    case 'menu_choice_group.renamed':
    case 'menu_choice_group.archived':
      return read(MenuChoiceGroupRefPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.choiceGroups.add(p.group_id);
        return calm((n) => ({ type, item: itemName(n), group: name(n.choiceGroups, p.group_id) }));
      });
    case 'menu_choice.created':
      return read(MenuChoiceCreatedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.choiceGroups.add(p.group_id);
        want.choices.add(p.choice_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          group: name(n.choiceGroups, p.group_id),
          choice: name(n.choices, p.choice_id),
          surcharge_cents: p.surcharge_cents,
        }));
      });
    case 'menu_choice.updated':
      return read(MenuChoiceUpdatedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.choiceGroups.add(p.group_id);
        want.choices.add(p.choice_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          group: name(n.choiceGroups, p.group_id),
          choice: name(n.choices, p.choice_id),
          name_changed: p.name_changed,
          surcharge_from_cents: p.surcharge_from,
          surcharge_to_cents: p.surcharge_to,
        }));
      });
    case 'menu_choice.archived':
      return read(MenuChoiceRefPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.choiceGroups.add(p.group_id);
        want.choices.add(p.choice_id);
        return calm((n) => ({
          type,
          item: itemName(n),
          group: name(n.choiceGroups, p.group_id),
          choice: name(n.choices, p.choice_id),
        }));
      });
    case 'menu_category.created':
    case 'menu_category.renamed':
    case 'menu_category.archived':
      return read(MenuCategoryRefPayloadSchema, payload, (p) => {
        want.categories.add(p.category_id);
        return calm((n) => ({ type, category: name(n.categories, p.category_id) }));
      });
    case 'menu_item.price_removed':
      return read(MenuItemPriceRemovedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.variants.add(p.variant_id);
        return calm((n) => ({ type, item: itemName(n), variant: name(n.variants, p.variant_id) }));
      });
    case 'menu_category_size.created':
    case 'menu_category_size.renamed':
      return read(CategorySizeRefPayloadSchema, payload, (p) => {
        want.categories.add(p.category_id);
        want.sizes.add(p.size_id);
        return calm((n) => ({
          type,
          category: name(n.categories, p.category_id),
          size: name(n.sizes, p.size_id),
        }));
      });
    case 'menu_category_size.archived':
      return read(CategorySizeArchivedPayloadSchema, payload, (p) => {
        want.categories.add(p.category_id);
        want.sizes.add(p.size_id);
        return calm((n) => ({
          type,
          category: name(n.categories, p.category_id),
          size: name(n.sizes, p.size_id),
        }));
      });
    case 'menu_category_size.moved':
      return read(CategorySizeMovedPayloadSchema, payload, (p) => {
        want.categories.add(p.category_id);
        want.sizes.add(p.size_id);
        return calm((n) => ({
          type,
          category: name(n.categories, p.category_id),
          size: name(n.sizes, p.size_id),
          from_position: p.from,
          to_position: p.to,
        }));
      });
    case 'menu_category.moved':
      return read(MenuCategoryMovedPayloadSchema, payload, (p) => {
        want.categories.add(p.category_id);
        return calm((n) => ({
          type,
          category: name(n.categories, p.category_id),
          from_position: p.from,
          to_position: p.to,
        }));
      });
    case 'delivery_zone.created':
    case 'delivery_zone.archived':
      return read(DeliveryZoneRefPayloadSchema, payload, (p) => {
        want.zones.add(p.zone_id);
        return calm((n) => ({ type, zone: name(n.zones, p.zone_id) }));
      });
    case 'delivery_zone.updated':
      return read(DeliveryZoneUpdatedPayloadSchema, payload, (p) => {
        want.zones.add(p.zone_id);
        return calm((n) => ({
          type,
          zone: name(n.zones, p.zone_id),
          name_changed: p.name_changed,
          ...(p.postal_code_to === undefined
            ? {}
            : { postal_code_from: p.postal_code_from ?? null, postal_code_to: p.postal_code_to }),
          delivery_time_from: p.delivery_time_from,
          delivery_time_to: p.delivery_time_to,
          delivery_fee_from_cents: p.delivery_fee_from,
          delivery_fee_to_cents: p.delivery_fee_to,
          min_order_from_cents: p.min_order_from,
          min_order_to_cents: p.min_order_to,
        }));
      });
    case 'delivery_zone.area_added':
    case 'delivery_zone.area_removed':
      return read(DeliveryZoneAreaEventPayloadSchema, payload, (p) => {
        want.zones.add(p.zone_id);
        return calm((n) => ({
          type,
          zone: name(n.zones, p.zone_id),
          postal_code: p.postal_code,
          district: p.district,
        }));
      });
    case 'pickup_time.changed':
      return read(PickupTimePayloadSchema, payload, (p) =>
        calm(() => ({ type, from_minutes: p.from, to_minutes: p.to })),
      );
    case 'tenant.contact_changed':
      return read(TenantContactChangedPayloadSchema, payload, (p) =>
        calm(() => ({ type, fields: p.fields })),
      );
    case 'tenant.retention_changed':
      return read(TenantRetentionChangedPayloadSchema, payload, (p) =>
        calm(() => ({
          type,
          customer_entry_months: p.customer_entry_months ?? null,
          order_customer_data_months: p.order_customer_data_months ?? null,
        })),
      );
    case 'voice_intake.switched':
      return read(VoiceIntakeSwitchedPayloadSchema, payload, (p) =>
        calm(() => ({ type, from: p.from, to: p.to })),
      );
    case 'opening_hours.changed':
      return read(OpeningHoursChangedPayloadSchema, payload, (p) =>
        calm(() => ({ type, weekday: p.weekday, windows: p.to })),
      );
    case 'closure.added':
    case 'closure.removed':
      // Die betroffenen Vorbestellungen der Payload bleiben draussen: Das Protokoll zeigt keine Bestellungen.
      return read(ClosureEventPayloadSchema, payload, (p) =>
        calm(() => ({
          type,
          kind: p.kind,
          date_from: p.date_from,
          date_to: p.date_to,
          special_open: p.special_open,
          special_close: p.special_close,
        })),
      );
    case 'staff.created':
    case 'staff.pin_set':
    case 'staff.deactivated':
      return read(StaffRefPayloadSchema, payload, (p) => {
        want.users.add(p.user_id);
        return calm((n) => ({ type, person: name(n.users, p.user_id) }));
      });
    case 'device.registered':
      return read(DeviceRegisteredPayloadSchema, payload, (p) => {
        want.devices.add(p.device_id);
        return calm((n) => ({
          type,
          device: n.devices.get(p.device_id)?.label ?? null,
          kind: p.kind,
        }));
      });
    case 'device.revoked':
      return read(DeviceRefPayloadSchema, payload, (p) => {
        want.devices.add(p.device_id);
        return calm((n) => {
          const device = n.devices.get(p.device_id);
          return { type, device: device?.label ?? null, kind: device?.kind ?? null };
        });
      });
    case 'menu_item.price_size_assigned':
      return read(MenuItemPriceSizeAssignedPayloadSchema, payload, (p) => {
        const itemName = item(p.item_id);
        want.sizes.add(p.size_to);
        return calm((n) => ({ type, item: itemName(n), size: name(n.sizes, p.size_to) }));
      });
    case 'menu.imported':
      return read(MenuImportedPayloadSchema, payload, (p) =>
        calm(() => ({
          type,
          categories: p.categories,
          sizes: p.sizes,
          items: p.items,
          ingredients: p.ingredients,
          extras: p.extras,
          choice_groups: p.choice_groups,
          choices: p.choices,
        })),
      );
  }
}

// Beginn und Ende eines Betreiber-Zugriffs (ADR 0075 Punkt 4).
type OperatorAccessEventType = Extract<OwnerLogEventType, `operator.${string}`>;

function isOperatorAccessType(type: OwnerLogEventType): type is OperatorAccessEventType {
  return type.startsWith('operator.');
}

// Die Zeile traegt nur die Art: Das Ereignis hat keine Payload, und das Konto steht allein im Akteur, der den Kern nie
// verlaesst.
function operatorAccessPendingOf(type: OperatorAccessEventType): Pending {
  return calm(() => ({ type }));
}

// Die Angebots-Arten des Protokolls (ADR 0065) samt Feiertagen; Name und Bezeichnung kommen beim Lesen aus `offers`
// und `offer_holidays`.
type OfferLogEventType = Extract<
  OwnerLogEventType,
  `menu_offer.${string}` | `offer_holiday.${string}`
>;

function isOfferLogType(type: OwnerLogEventType): type is OfferLogEventType {
  return type.startsWith('menu_offer.') || type.startsWith('offer_holiday.');
}

type OfferEntryRole = OfferUpdatedPayload['items_added'][number]['role'];

function dishesOf(entries: OfferUpdatedPayload['items_added'], role: OfferEntryRole): Set<string> {
  return new Set(entries.filter((e) => e.role === role).map((e) => e.item_id));
}

// Wie viele Gerichte ein Patch aufnahm, herausnahm oder nur in anderen Groessen fuehrt (dasselbe Gericht geht und kommt);
// ein Gericht in mehreren Groessen zaehlt einmal.
function dishCounts(p: OfferUpdatedPayload) {
  const added = dishesOf(p.items_added, 'include');
  const removed = dishesOf(p.items_removed, 'include');
  const resized = [...added].filter((id) => removed.has(id)).length;
  return {
    dishes_added: added.size - resized,
    dishes_removed: removed.size - resized,
    dishes_resized: resized,
    exceptions_added: dishesOf(p.items_added, 'exclude').size,
    exceptions_removed: dishesOf(p.items_removed, 'exclude').size,
  };
}

// Was eine Kombi-Aenderung im Protokoll zeigt: wie beim Tagespreis, Gerichte und Ausnahmen als 0, dazu ob die
// Bestandteile ersetzt wurden.
function comboChanges(p: ComboOfferUpdatedPayload) {
  return {
    name_changed: p.name_changed,
    ...(p.price_cents === undefined
      ? {}
      : { price: { from_cents: p.price_cents.from, to_cents: p.price_cents.to } }),
    ...(p.weekdays === undefined ? {} : { weekdays: p.weekdays }),
    ...(p.order_types === undefined ? {} : { order_types: p.order_types }),
    ...(p.holidays === undefined ? {} : { holidays: p.holidays }),
    dishes_added: 0,
    dishes_removed: 0,
    dishes_resized: 0,
    exceptions_added: 0,
    exceptions_removed: 0,
    components_changed: p.components_replaced,
  };
}

function offerPendingOf(
  type: OfferLogEventType,
  payload: unknown,
  want: Wanted,
): Pending | undefined {
  const offer = (id: string) => {
    want.offers.add(id);
    return (n: Names) => name(n.offers, id);
  };
  switch (type) {
    case 'menu_offer.created':
      return read(OfferCreatedLogPayloadSchema, payload, (p) => {
        const offerName = offer(p.offer_id);
        return calm((n) => ({ type, offer: offerName(n), price_cents: p.price_cents }));
      });
    case 'menu_offer.updated':
      return (
        read(ComboOfferUpdatedPayloadSchema, payload, (p) => {
          const offerName = offer(p.offer_id);
          return calm((n) => ({ type, offer: offerName(n), ...comboChanges(p) }));
        }) ??
        read(OfferUpdatedPayloadSchema, payload, (p) => {
          const offerName = offer(p.offer_id);
          return calm((n) => ({
            type,
            offer: offerName(n),
            name_changed: p.name_changed,
            ...(p.price_cents === undefined
              ? {}
              : { price: { from_cents: p.price_cents.from, to_cents: p.price_cents.to } }),
            ...(p.weekdays === undefined ? {} : { weekdays: p.weekdays }),
            ...(p.order_types === undefined ? {} : { order_types: p.order_types }),
            ...(p.holidays === undefined ? {} : { holidays: p.holidays }),
            ...dishCounts(p),
          }));
        })
      );
    case 'menu_offer.active_changed':
      return read(OfferActiveChangedPayloadSchema, payload, (p) => {
        const offerName = offer(p.offer_id);
        return calm((n) => ({ type, offer: offerName(n), active: p.active }));
      });
    case 'menu_offer.archived':
      return read(OfferArchivedPayloadSchema, payload, (p) => {
        const offerName = offer(p.offer_id);
        return calm((n) => ({ type, offer: offerName(n) }));
      });
    case 'offer_holiday.added':
    case 'offer_holiday.removed':
      // Die Bezeichnung steht nie im Ereignis (ADR 0052); auch ein entfernter Eintrag behaelt sie in `offer_holidays`.
      return read(OfferHolidayEventPayloadSchema, payload, (p) => {
        want.holidays.add(p.holiday_id);
        return calm((n) => ({
          type,
          holiday_date: p.holiday_date,
          label: name(n.holidays, p.holiday_id),
        }));
      });
  }
}

function idList(ids: ReadonlySet<string>): SqlFragment {
  return sql.join(
    [...ids].map((id) => sql`${id}`),
    sql`, `,
  );
}

// `select` endet mit seinem eigenen Tenant-Filter (`where tenant_id = TENANT`); angehaengt wird nur die ID-Auswahl.
async function namesFrom(
  tx: Tx,
  select: SqlFragment,
  ids: ReadonlySet<string>,
): Promise<Map<string, string | null>> {
  if (ids.size === 0) return new Map();
  const res = await tx.execute<NameRow>(sql`${select} and id in (${idList(ids)})`);
  return new Map(res.rows.map((r) => [r.id, r.name]));
}

async function devicesFrom(
  tx: Tx,
  ids: ReadonlySet<string>,
): Promise<Map<string, { readonly label: string | null; readonly kind: AnyDeviceKind | null }>> {
  if (ids.size === 0) return new Map();
  const res = await tx.execute<DeviceRow>(sql`
    select id, label, kind from devices where tenant_id = ${TENANT} and id in (${idList(ids)})
  `);
  return new Map(
    res.rows.map((r) => {
      // Der CHECK `devices_kind_ck` haelt die Art in dieser Union, auch fuer einen Drucker.
      const kind = AnyDeviceKindSchema.safeParse(r.kind);
      return [r.id, { label: r.label, kind: kind.success ? kind.data : null }];
    }),
  );
}

async function namesOf(tx: Tx, want: Wanted): Promise<Names> {
  return {
    categories: await namesFrom(
      tx,
      sql`select id, name from menu_categories where tenant_id = ${TENANT}`,
      want.categories,
    ),
    orders: await namesFrom(
      tx,
      sql`select id, order_number as name from orders where tenant_id = ${TENANT}`,
      want.orders,
    ),
    items: await namesFrom(
      tx,
      sql`select id, name from menu_items where tenant_id = ${TENANT}`,
      want.items,
    ),
    // Der Name einer Groesse steht an der Kategorie (ADR 0054), der eines Einheitspreises an der Variante.
    variants: await namesFrom(
      tx,
      sql`select id, name from (
            select v.id, v.tenant_id, coalesce(s.name, v.name) as name
              from menu_item_variants v
              left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
             where v.tenant_id = ${TENANT}
          ) as named
         where tenant_id = ${TENANT}`,
      want.variants,
    ),
    sizes: await namesFrom(
      tx,
      sql`select id, name from menu_category_sizes where tenant_id = ${TENANT}`,
      want.sizes,
    ),
    ingredients: await namesFrom(
      tx,
      sql`select id, name from menu_item_ingredients where tenant_id = ${TENANT}`,
      want.ingredients,
    ),
    options: await namesFrom(
      tx,
      sql`select id, name from menu_options where tenant_id = ${TENANT}`,
      want.options,
    ),
    choiceGroups: await namesFrom(
      tx,
      sql`select id, name from menu_item_choice_groups where tenant_id = ${TENANT}`,
      want.choiceGroups,
    ),
    choices: await namesFrom(
      tx,
      sql`select id, name from menu_item_choices where tenant_id = ${TENANT}`,
      want.choices,
    ),
    // Entfernen heisst archivieren: Auch ein entferntes Angebot behaelt hier seinen Namen.
    offers: await namesFrom(
      tx,
      sql`select id, name from offers where tenant_id = ${TENANT}`,
      want.offers,
    ),
    holidays: await namesFrom(
      tx,
      sql`select id, label as name from offer_holidays where tenant_id = ${TENANT}`,
      want.holidays,
    ),
    zones: await namesFrom(
      tx,
      sql`select id, name from delivery_zones where tenant_id = ${TENANT}`,
      want.zones,
    ),
    users: await namesFrom(
      tx,
      sql`select id, display_name as name from users where tenant_id = ${TENANT}`,
      want.users,
    ),
    devices: await devicesFrom(tx, want.devices),
  };
}

function typeList(types: readonly OwnerLogEventType[]): SqlFragment {
  return sql.join(
    types.map((type) => sql`${type}`),
    sql`, `,
  );
}

// Welche Ereignisse ein Bereich vom Restaurant selbst liest: Pflege-Arten nur ohne Bestellbezug, Bestell-Arten nach
// `LOGGED_ORDER_EVENTS`.
function kindsOf(types: readonly OwnerLogEventType[]): SqlFragment {
  const unbound = types.filter((type) => OWNER_LOG_AREA[type] !== 'orders');
  const parts: SqlFragment[] = [];
  if (unbound.length > 0) {
    parts.push(sql`(e.order_id is null and e.type in (${typeList(unbound)}))`);
  }
  if (unbound.length < types.length) parts.push(LOGGED_ORDER_EVENTS);
  return sql`(${sql.join(parts, sql` or `)})`;
}

function cursorFilterOf(before: OwnerLogCursor | undefined): SqlFragment {
  return before === undefined
    ? sql``
    : sql`and (e.occurred_at, e.id) < (${before.at}::timestamptz, ${before.id}::uuid)`;
}

const CURSOR_AT = sql`to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// Beide Teile lesen je fuer sich eine Seite und eine Zeile mehr: So ist nach dem Zusammenfuehren bekannt, ob es Aelteres
// gibt, und keiner liest mehr als noetig.

// Was Personal, Telefon-KI und flovu selbst getan haben.
function staffPart(types: readonly OwnerLogEventType[], input: ReadOwnerLogInput): SqlFragment {
  const roleFilter = input.role === undefined ? sql`` : sql`and u.role = ${input.role}`;
  return sql`(
    select e.id, e.type, e.order_id, e.payload, e.actor, e.occurred_at, ${CURSOR_AT} as cursor_at,
           u.display_name as user_name, u.role as user_role
      from order_events e
      left join users u
        on u.tenant_id = ${TENANT}
       and u.id = ${USER_ID_OF_ACTOR}
     where e.tenant_id = ${TENANT}
       and e.actor not like 'operator:%'
       and ${kindsOf(types)}
       ${roleFilter}
       ${cursorFilterOf(input.before)}
     order by e.occurred_at desc, e.id desc
     limit ${input.limit + 1}
  )`;
}

// Alles, was der Betreiber getan hat. Die Bedingung auf den Akteur steht Wort fuer Wort so im Teilindex. Kein Verbund
// mit `users`: Der Betreiber ist keine Person des Restaurants, auch wenn sein Konto zufaellig deren ID traegt.
function operatorPart(types: readonly OwnerLogEventType[], input: ReadOwnerLogInput): SqlFragment {
  return sql`(
    select e.id, e.type, e.order_id, e.payload, e.actor, e.occurred_at, ${CURSOR_AT} as cursor_at,
           null::text as user_name, null::text as user_role
      from order_events e
     where e.tenant_id = ${TENANT}
       and e.actor like 'operator:%'
       and e.type in (${typeList(types)})
       ${cursorFilterOf(input.before)}
     order by e.occurred_at desc, e.id desc
     limit ${input.limit + 1}
  )`;
}

export async function readOwnerLog(tx: Tx, input: ReadOwnerLogInput): Promise<OwnerLogRead> {
  const types = ownerLogTypesOf(input.area);
  // Beginn und Ende eines Zugriffs schreibt nur der Betreiber. Danach auch beim Personal zu suchen, hiesse das ganze Log
  // zu lesen, ohne je etwas zu finden.
  const staffTypes = types.filter((type) => OWNER_LOG_AREA[type] !== 'operator_access');
  // Der Betreiber hat keine Rolle im Restaurant; ein Filter nach der Rolle laesst ihn aus.
  const parts: SqlFragment[] = [
    ...(input.actor === 'operator' || staffTypes.length === 0
      ? []
      : [staffPart(staffTypes, input)]),
    ...(input.role === undefined ? [operatorPart(types, input)] : []),
  ];
  if (types.length === 0 || parts.length === 0) {
    return { page: { entries: [], next: null }, brokenEventIds: [] };
  }
  // Als Unterabfrage: Ein einzelner Teil traegt sein eigenes `order by`, ein zweites direkt dahinter lehnt PostgreSQL ab.
  const res = await tx.execute<EventRow>(sql`
    select e.* from (${sql.join(parts, sql` union all `)}) e
     order by e.occurred_at desc, e.id desc
     limit ${input.limit + 1}
  `);

  const rows = res.rows.slice(0, input.limit);
  const last = rows.at(-1);
  const next =
    res.rows.length > input.limit && last !== undefined
      ? { at: last.cursor_at, id: last.id }
      : null;

  const want: Wanted = {
    categories: new Set(),
    orders: new Set(),
    items: new Set(),
    variants: new Set(),
    sizes: new Set(),
    ingredients: new Set(),
    options: new Set(),
    choiceGroups: new Set(),
    choices: new Set(),
    offers: new Set(),
    holidays: new Set(),
    zones: new Set(),
    users: new Set(),
    devices: new Set(),
  };
  const brokenEventIds: string[] = [];
  const parsed: {
    row: EventRow;
    type: OwnerLogEventType;
    actor: OwnerLogActor;
    pending: Pending;
  }[] = [];
  for (const row of rows) {
    const type = OwnerLogEventTypeSchema.safeParse(row.type);
    const actor = namedActorOf(row.actor, row.user_name, row.user_role);
    const pending = type.success
      ? pendingOf(type.data, row.payload, row.order_id, want)
      : undefined;
    if (!type.success || actor === undefined || pending === undefined) {
      brokenEventIds.push(row.id);
      continue;
    }
    parsed.push({ row, type: type.data, actor, pending });
  }

  const names = await namesOf(tx, want);
  const entries: OwnerLogEntry[] = parsed.map(({ row, type, actor, pending }) => ({
    id: row.id,
    at: toIso(row.occurred_at),
    area: OWNER_LOG_AREA[type],
    actor,
    warning_confirmed: pending.warning,
    change: pending.build(names),
  }));
  return { page: { entries, next }, brokenEventIds };
}
