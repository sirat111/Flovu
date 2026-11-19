import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { NonNegativeCentsSchema } from '../money.js';
import {
  CancelReasonSchema,
  EndedUnpaidReasonSchema,
  OrderEndReasonCodeSchema,
  type OrderEndReasonCode,
} from '../order-end-reason.js';
import {
  OPEN_STATES,
  OrderStatusSchema,
  TERMINAL_STATES,
  type OrderStatus,
} from '../order-status.js';
import { ChannelSchema, OrderTypeSchema, type OrderType } from '../order-type.js';
import {
  ChoiceSnapshotSchema,
  OfferSnapshotSchema,
  OptionSnapshotSchema,
  refineCreditWithinExtras,
  refineFrozenLineTotal,
  refineOfferBelowListPrice,
  RemovalSnapshotSchema,
} from '../order.js';
import { ComputedTotalShape } from '../order-event.js';

// Lese-Datenformen der Bestelluebersicht (ADR 0016/0033, K3/K5). Request- UND Response-Formen, weil
// web-staff die Antwort parst. Felder nach den Prototypen `annahme-uebersicht`/`annahme-heute`. Geld
// immer Ganzzahl in Cent, Zeiten ISO-UTC, jede Form `.strict()`. Unmoegliche Kombinationen sind per
// `.superRefine` ausgeschlossen (bildet K3 nach): Adresse/Lieferung nur bei `order_type==='delivery'`,
// Endzeit/Grund an den Zustand gebunden. Die Adresse lebt nur in diesen Read-Schemas;
// `OrderCustomerDetailsSchema` (order.ts) bleibt adressfrei.

// Die beiden Listen der Uebersicht (offen, erledigt heute).
export const OverviewListViewSchema = z.enum(['open', 'done']);
export type OverviewListView = z.infer<typeof OverviewListViewSchema>;

// Pflicht-Parameter der Listenroute: eine Liste der Uebersicht oder alle des Geschaeftstags („Heute").
export const OrderListViewSchema = z.enum([...OverviewListViewSchema.options, 'day']);
export type OrderListView = z.infer<typeof OrderListViewSchema>;

// Endzustaende der „erledigt heute"-Liste — aus TERMINAL_STATES abgeleitet, nicht von Hand getippt.
export const DoneOrderStatusSchema = z.enum(TERMINAL_STATES);
export type DoneOrderStatus = z.infer<typeof DoneOrderStatusSchema>;

const CANCEL_REASONS: ReadonlySet<string> = new Set(CancelReasonSchema.options);
const UNPAID_REASONS: ReadonlySet<string> = new Set(EndedUnpaidReasonSchema.options);
const OPEN_STATE_SET: ReadonlySet<OrderStatus> = new Set(OPEN_STATES);

export function isOpenStatus(status: OrderStatus): boolean {
  return OPEN_STATE_SET.has(status);
}

// Endzeit und Grund an den Zustand binden (K3): offen ⇒ beides null; delivered/handed_over ⇒ Endzeit
// gesetzt, kein Grund; cancelled ⇒ Storno-Grund; ended_unpaid ⇒ ended_unpaid-Grund.
export function refineEndState(
  status: OrderStatus,
  endedAt: string | null,
  reasonCode: OrderEndReasonCode | null,
  ctx: z.core.$RefinementCtx,
): void {
  const open = isOpenStatus(status);
  if (open && endedAt !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['ended_at'],
      message: 'offener Zustand traegt keine Endzeit',
    });
  }
  if (!open && endedAt === null) {
    ctx.addIssue({ code: 'custom', path: ['ended_at'], message: 'Endzustand ohne Endzeit' });
  }
  if (status === 'cancelled') {
    if (reasonCode === null || !CANCEL_REASONS.has(reasonCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason_code'],
        message: 'Storno-Grund fehlt oder ungueltig',
      });
    }
  } else if (status === 'ended_unpaid') {
    if (reasonCode === null || !UNPAID_REASONS.has(reasonCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason_code'],
        message: 'ended_unpaid-Grund fehlt oder ungueltig',
      });
    }
  } else if (reasonCode !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['reason_code'],
      message: 'Grund nur bei cancelled/ended_unpaid',
    });
  }
}

// Adresse im Detail, mit PLZ und Etage. Die Spalten duerfen leer sein: Eine Zeile mit PLZ, aber ohne
// Strasse oder Hausnummer ist regulaer (Nachtrag 2026-11-04 in ADR 0040); ohne PLZ gibt es kein Detail.
// Klasse a.
export const OrderDetailAddressSchema = z
  .object({
    street: z.string().min(1).nullable(),
    house_number: z.string().min(1).nullable(),
    postal_code: z.string().min(1),
    city_district: z.string().min(1).nullable(),
    floor: z.string().min(1).nullable(),
  })
  .strict();
export type OrderDetailAddress = z.infer<typeof OrderDetailAddressSchema>;

// Adresszeile fuer die Listen (nur Lieferung). OHNE PLZ (Decision B, 2026-10-20): Strasse, Hausnummer,
// Ortsteil; die PLZ steht nur im Detail. Klasse a.
export const OrderListAddressSchema = OrderDetailAddressSchema.pick({
  street: true,
  house_number: true,
  city_district: true,
});
export type OrderListAddress = z.infer<typeof OrderListAddressSchema>;

// Gemeinsame Basis offener und erledigter Listeneintraege (Uebersicht + Jetzt-Leiste).
export const OrderListBaseShape = {
  id: z.uuid(),
  order_number: z.string().min(1),
  order_type: OrderTypeSchema,
  channel: ChannelSchema,
  acknowledged: z.boolean(),
  is_preorder: z.boolean(),
  // Geschaeftstag der Bestellung (Decision A): die offene Liste zeigt alle offenen Tage, die Oberflaeche
  // markiert „Vortag" daran.
  business_date: BusinessDateSchema,
  // Eingang = created_at der Bestellung (ISO-UTC).
  received_at: z.iso.datetime(),
  // Faelligkeit vom Server: Eingang plus zugesagte Dauer oder die Wunschzeit. `null`: keine Zeit zugesagt.
  due_at: z.iso.datetime().nullable(),
  contact_name: z.string().min(1).nullable(),
  // Zahlbarer Betrag (ADR 0048): bei einem gesetzten Gesamtpreis dieser, sonst die berechnete Summe.
  total_cents: NonNegativeCentsSchema,
  // Nur das Merkmal „Gesamtpreis von Hand"; beide Betraege stehen allein im Detail.
  manual_total: z.boolean(),
  delivery_address: OrderListAddressSchema.nullable(),
  // Offene Lieferung, bei der Straße oder Hausnummer noch fehlt. Berechnet nur der Server (ADR 0040).
  delivery_address_pending: z.boolean(),
  // Die Kundendaten wurden geloescht, der Beleg bleibt (ADR 0066 Abschnitt 4, Q84): keine Adresse, kein Name, und das
  // ist kein kaputter Beleg. Fehlt das Feld, ist nichts geloescht.
  customer_data_erased: z.literal(true).optional(),
} as const;

// Adresse nur bei Lieferung (gilt für Listen und Detail).
export function refineAddressBinding(
  orderType: OrderType,
  hasAddress: boolean,
  ctx: z.core.$RefinementCtx,
  path: readonly PropertyKey[],
): void {
  if ((orderType === 'delivery') !== hasAddress) {
    ctx.addIssue({
      code: 'custom',
      path: [...path],
      message: 'Adresse genau dann, wenn order_type === delivery',
    });
  }
}

// Adresse und Name eines Listeneintrags: Nach geloeschten Kundendaten traegt er keine, auch nicht bei einer Lieferung;
// sonst gilt die Bindung an die Bestellart.
export function refineListCustomer(
  v: {
    readonly order_type: OrderType;
    readonly delivery_address: unknown;
    readonly contact_name: string | null;
    readonly customer_data_erased?: true | undefined;
  },
  ctx: z.core.$RefinementCtx,
): void {
  if (v.customer_data_erased === true) {
    if (v.delivery_address !== null || v.contact_name !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['customer_data_erased'],
        message: 'geloeschte Kundendaten tragen weder Adresse noch Name',
      });
    }
    return;
  }
  refineAddressBinding(v.order_type, v.delivery_address !== null, ctx, ['delivery_address']);
}

// Das Merkmal muss zur Bestellung passen, in beide Richtungen: wahr genau bei einer offenen Bestellung
// mit Adresse, der Strasse oder Hausnummer fehlt. Berechnet wird es im Kern; das hier hindert nur eine
// widerspruechliche Zeile daran, den Client zu erreichen.
export function refineAddressPending(
  open: boolean,
  address: {
    readonly street: string | null;
    readonly house_number: string | null;
  } | null,
  pending: boolean,
  ctx: z.core.$RefinementCtx,
): void {
  const expected =
    open && address !== null && (address.street === null || address.house_number === null);
  if (pending !== expected) {
    ctx.addIssue({
      code: 'custom',
      path: ['delivery_address_pending'],
      message: 'Merkmal passt nicht zu Zustand und Adresse',
    });
  }
}

export const OpenOrderListItemSchema = z
  .object({ ...OrderListBaseShape })
  .strict()
  .superRefine((v, ctx) => {
    refineListCustomer(v, ctx);
    refineAddressPending(true, v.delivery_address, v.delivery_address_pending, ctx);
  });
export type OpenOrderListItem = z.infer<typeof OpenOrderListItemSchema>;

export const DoneOrderListItemSchema = z
  .object({
    ...OrderListBaseShape,
    // Bei einer beendeten Bestellung gibt es nichts mehr nachzutragen.
    delivery_address_pending: z.literal(false),
    status: DoneOrderStatusSchema,
    // Endzeit und Grund-Code aus dem juengsten Endereignis; Grund null bei delivered/handed_over.
    ended_at: z.iso.datetime(),
    reason_code: OrderEndReasonCodeSchema.nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    refineListCustomer(v, ctx);
    refineEndState(v.status, v.ended_at, v.reason_code, ctx);
  });
export type DoneOrderListItem = z.infer<typeof DoneOrderListItemSchema>;

// Problemart eines inkonsistenten Belegs — ein personenfreier Code (kein Freitext, keine Personendaten).
export const OrderListProblemSchema = z.enum([
  'delivery_without_address',
  'end_state_without_event',
  'unknown_reason_code',
  // Offener Zustand, aber ein Endereignis im Protokoll: Zustand und Protokoll widersprechen sich.
  'open_with_end_event',
  // Die gebaute Zeile verletzt die Listenform (z. B. leerer Name) — sie wird ausgesondert, statt die
  // ganze Liste mit einem 500 zu kippen.
  'invalid_list_row',
]);
export type OrderListProblem = z.infer<typeof OrderListProblemSchema>;

// Ein inkonsistenter Beleg kippt die Liste NICHT (Decision D): er erscheint als eigener, markierter
// Eintrag OHNE Personendaten (nur ID, Bestellnummer, Geschaeftstag, Problemart). In einem getrennten
// `incomplete`-Feld statt als getaggte Union — der Client rendert sie als „Bitte ansehen"-Hinweis,
// ohne jeden vollen Eintrag auf ein `kind` pruefen zu muessen.
export const IncompleteOrderListItemSchema = z
  .object({
    id: z.uuid(),
    order_number: z.string().min(1),
    business_date: BusinessDateSchema,
    problem: OrderListProblemSchema,
  })
  .strict();
export type IncompleteOrderListItem = z.infer<typeof IncompleteOrderListItemSchema>;

export const OpenOrdersResponseSchema = z
  .object({
    orders: z.array(OpenOrderListItemSchema),
    incomplete: z.array(IncompleteOrderListItemSchema),
    // true, wenn die Obergrenze erreicht war und weitere Treffer abgeschnitten wurden.
    truncated: z.boolean(),
    // Uhr des Servers beim Lesen: Daran misst die Oberflaeche `due_at`, nicht an der Uhr des Geraets.
    server_time: z.iso.datetime(),
    // So lange vor der Wunschzeit wird eine heute faellige Vorbestellung hervorgehoben (FA-05 1c).
    preorder_highlight_minutes: z.number().int().nonnegative(),
  })
  .strict();
export type OpenOrdersResponse = z.infer<typeof OpenOrdersResponseSchema>;

export const DoneOrdersResponseSchema = z
  .object({
    orders: z.array(DoneOrderListItemSchema),
    incomplete: z.array(IncompleteOrderListItemSchema),
    truncated: z.boolean(),
  })
  .strict();
export type DoneOrdersResponse = z.infer<typeof DoneOrdersResponseSchema>;

// Detail: aktuelle Fassung mit Positionen (Artikelnummer, Notiz), Kundendaten mit Adresse (mit PLZ und
// Etage), Liefergebuehr mit Zonenname und Summen vom Server.
export const OrderDetailPositionSchema = z
  .object({
    position_no: z.number().int().positive(),
    quantity: z.number().int().positive(),
    // Eingefrorene Artikelnummer (NULL bei Artikel ohne Nummer).
    item_number: z.string().min(1).nullable(),
    item_name: z.string().min(1),
    variant_name: z.string().min(1).nullable(),
    unit_price_cents: NonNegativeCentsSchema,
    line_total_cents: NonNegativeCentsSchema,
    // Pflicht-Auswahl je Gruppe, wie eingefroren (ADR 0055).
    choices: z.array(ChoiceSnapshotSchema),
    options: z.array(OptionSnapshotSchema),
    // Weggelassenes, wie eingefroren, und der tatsaechlich abgezogene Ausgleich je Stueck (ADR 0049).
    removals: z.array(RemovalSnapshotSchema),
    credit_cents: NonNegativeCentsSchema,
    note: z.string().min(1).nullable(),
    // Eingefrorener Angebotsstand (ADR 0065 Punkt 4), Pflicht ohne Vorgabewert; `null` ohne Angebot. Eine spaetere
    // Aenderung oder Archivierung des Angebots erreicht ihn nicht.
    offer: OfferSnapshotSchema.nullable(),
  })
  .strict()
  // Ein Beleg, der nicht aufgeht, bricht im Detail laut ab, wie jeder andere inkonsistente Beleg (Decision D).
  .superRefine((position, ctx) => {
    refineCreditWithinExtras(position.options, position.credit_cents, ctx);
    refineFrozenLineTotal(position, position.options, position.choices, ctx);
    refineOfferBelowListPrice(
      position.unit_price_cents,
      position.offer?.list_price_cents ?? null,
      ['offer', 'list_price_cents'],
      ctx,
    );
  });
export type OrderDetailPosition = z.infer<typeof OrderDetailPositionSchema>;

export const OrderDetailCustomerSchema = z
  .object({
    contact_name: z.string().min(1).nullable(),
    contact_phone: z.string().min(1).nullable(),
    note: z.string().min(1).nullable(),
    address: OrderDetailAddressSchema.nullable(),
  })
  .strict();
export type OrderDetailCustomer = z.infer<typeof OrderDetailCustomerSchema>;

export const OrderDetailDeliverySchema = z
  .object({
    zone_name: z.string().min(1),
    fee_cents: NonNegativeCentsSchema,
  })
  .strict();
export type OrderDetailDelivery = z.infer<typeof OrderDetailDeliverySchema>;

// Gesetzter Gesamtpreis im Detail: `total_cents` ist der zahlbare Betrag, daneben die berechnete
// Summe (Warenwert plus Gebuehr, ADR 0048).
export const OrderDetailManualTotalSchema = z.object(ComputedTotalShape).strict();
export type OrderDetailManualTotal = z.infer<typeof OrderDetailManualTotalSchema>;

export const OrderDetailSchema = z
  .object({
    id: z.uuid(),
    order_number: z.string().min(1),
    order_type: OrderTypeSchema,
    status: OrderStatusSchema,
    channel: ChannelSchema,
    acknowledged: z.boolean(),
    is_preorder: z.boolean(),
    is_test: z.boolean(),
    current_revision: z.number().int().positive(),
    business_date: BusinessDateSchema,
    received_at: z.iso.datetime(),
    // Faelligkeit vom Server wie in den Listen; dazu die zugesagte Dauer, sonst `null`.
    due_at: z.iso.datetime().nullable(),
    confirmed_minutes: z.number().int().positive().nullable(),
    subtotal_cents: NonNegativeCentsSchema,
    // Zahlbarer Betrag (ADR 0048).
    total_cents: NonNegativeCentsSchema,
    // `null`: kein Gesamtpreis von Hand, der zahlbare Betrag ist die berechnete Summe.
    manual_total: OrderDetailManualTotalSchema.nullable(),
    positions: z.array(OrderDetailPositionSchema),
    // 0..1: Mitnehmen ohne Angaben → keine Kundendaten.
    customer: OrderDetailCustomerSchema.nullable(),
    // Nur bei Lieferung gesetzt.
    delivery: OrderDetailDeliverySchema.nullable(),
    // Wie in den Listen: offene Lieferung, bei der Straße oder Hausnummer noch fehlt.
    delivery_address_pending: z.boolean(),
    // Endzeit und Grund-Code aus dem juengsten Endereignis; null, solange offen.
    ended_at: z.iso.datetime().nullable(),
    reason_code: OrderEndReasonCodeSchema.nullable(),
    // Wie in den Listen: Die Kundendaten wurden geloescht, Positionen und Summen bleiben (Q84).
    customer_data_erased: z.literal(true).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    // Lieferung ⇔ Zone/Gebühr vorhanden; die Zone gehoert zum Beleg und bleibt auch nach einer Loeschung.
    refineAddressBinding(v.order_type, v.delivery !== null, ctx, ['delivery']);
    if (v.customer_data_erased === true) {
      // Nach einer Loeschung traegt die Bestellung keine Personendaten mehr.
      const c = v.customer;
      if (
        c !== null &&
        (c.contact_name !== null ||
          c.contact_phone !== null ||
          c.note !== null ||
          c.address !== null)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['customer'],
          message: 'geloeschte Kundendaten tragen keine Personendaten',
        });
      }
    } else {
      // Lieferung ⇔ Kundenadresse vorhanden.
      const hasAddress = v.customer !== null && v.customer.address !== null;
      refineAddressBinding(v.order_type, hasAddress, ctx, ['customer', 'address']);
    }
    refineAddressPending(
      isOpenStatus(v.status),
      v.customer?.address ?? null,
      v.delivery_address_pending,
      ctx,
    );
    refineEndState(v.status, v.ended_at, v.reason_code, ctx);
    // Summen gegen ihre Bestandteile (ADR 0048): berechnet = Warenwert + Gebuehr. Ohne gesetzten
    // Gesamtpreis ist das der zahlbare Betrag; mit ihm steht es daneben und weicht vom zahlbaren ab.
    const computed = v.subtotal_cents + (v.delivery?.fee_cents ?? 0);
    if (v.manual_total === null) {
      if (v.total_cents !== computed) {
        ctx.addIssue({
          code: 'custom',
          path: ['total_cents'],
          message: 'total differs from goods plus fee without a manual total',
        });
      }
    } else {
      if (v.manual_total.computed_total_cents !== computed) {
        ctx.addIssue({
          code: 'custom',
          path: ['manual_total', 'computed_total_cents'],
          message: 'computed total differs from goods plus fee',
        });
      }
      if (v.manual_total.computed_total_cents === v.total_cents) {
        ctx.addIssue({
          code: 'custom',
          path: ['manual_total'],
          message: 'manual total equal to the computed total',
        });
      }
    }
  });
export type OrderDetail = z.infer<typeof OrderDetailSchema>;

// Was sich an der Zeit einer offenen Bestellung umstellen laesst (`GET /orders/:id/time`). Eine sofortige
// Bestellung bekommt das Raster ihrer Bestellart, je Wert die Faelligkeit vom Server und nie einen Wert in der
// Vergangenheit; das Tablet rechnet keine Uhrzeit. Eine Vorbestellung traegt nur ihre Uhrzeit.
export const OrderTimeOptionSchema = z
  .object({ minutes: z.number().int().positive(), due_at: z.iso.datetime() })
  .strict();
export type OrderTimeOption = z.infer<typeof OrderTimeOptionSchema>;

export const OrderTimeOptionsSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('minutes'),
      confirmed_minutes: z.number().int().positive().nullable(),
      due_at: z.iso.datetime().nullable(),
      options: z.array(OrderTimeOptionSchema),
    })
    .strict(),
  z
    .object({
      kind: z.literal('requested'),
      due_at: z.iso.datetime(),
      // Uhrzeit in der Zeitzone des Restaurants, `HH:MM`.
      clock: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .strict(),
]);
export type OrderTimeOptions = z.infer<typeof OrderTimeOptionsSchema>;
