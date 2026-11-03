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
import { OptionSnapshotSchema } from '../order.js';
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

// Endzeit und Grund an den Zustand binden (K3): offen ⇒ beides null; delivered/handed_over ⇒ Endzeit
// gesetzt, kein Grund; cancelled ⇒ Storno-Grund; ended_unpaid ⇒ ended_unpaid-Grund.
export function refineEndState(
  status: OrderStatus,
  endedAt: string | null,
  reasonCode: OrderEndReasonCode | null,
  ctx: z.core.$RefinementCtx,
): void {
  const open = OPEN_STATE_SET.has(status);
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

// Adresszeile fuer die Listen (nur Lieferung). OHNE PLZ (Decision B, 2026-10-20): Straße, Hausnummer,
// Ortsteil; die PLZ steht nur im Detail. Klasse a.
export const OrderListAddressSchema = z
  .object({
    street: z.string().min(1),
    house_number: z.string().min(1),
    city_district: z.string().min(1).nullable(),
  })
  .strict();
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
  contact_name: z.string().min(1).nullable(),
  // Zahlbarer Betrag (ADR 0048): bei einem gesetzten Gesamtpreis dieser, sonst die berechnete Summe.
  total_cents: NonNegativeCentsSchema,
  // Nur das Merkmal „Gesamtpreis von Hand"; beide Betraege stehen allein im Detail.
  manual_total: z.boolean(),
  delivery_address: OrderListAddressSchema.nullable(),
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

export const OpenOrderListItemSchema = z
  .object({ ...OrderListBaseShape })
  .strict()
  .superRefine((v, ctx) => {
    refineAddressBinding(v.order_type, v.delivery_address !== null, ctx, ['delivery_address']);
  });
export type OpenOrderListItem = z.infer<typeof OpenOrderListItemSchema>;

export const DoneOrderListItemSchema = z
  .object({
    ...OrderListBaseShape,
    status: DoneOrderStatusSchema,
    // Endzeit und Grund-Code aus dem juengsten Endereignis; Grund null bei delivered/handed_over.
    ended_at: z.iso.datetime(),
    reason_code: OrderEndReasonCodeSchema.nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    refineAddressBinding(v.order_type, v.delivery_address !== null, ctx, ['delivery_address']);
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
export const OrderDetailAddressSchema = z
  .object({
    street: z.string().min(1),
    house_number: z.string().min(1),
    postal_code: z.string().min(1),
    city_district: z.string().min(1).nullable(),
    floor: z.string().min(1).nullable(),
  })
  .strict();
export type OrderDetailAddress = z.infer<typeof OrderDetailAddressSchema>;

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
    options: z.array(OptionSnapshotSchema),
    note: z.string().min(1).nullable(),
  })
  .strict();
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
    // Endzeit und Grund-Code aus dem juengsten Endereignis; null, solange offen.
    ended_at: z.iso.datetime().nullable(),
    reason_code: OrderEndReasonCodeSchema.nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    // Lieferung ⇔ Zone/Gebühr vorhanden.
    refineAddressBinding(v.order_type, v.delivery !== null, ctx, ['delivery']);
    // Lieferung ⇔ Kundenadresse vorhanden.
    const hasAddress = v.customer !== null && v.customer.address !== null;
    refineAddressBinding(v.order_type, hasAddress, ctx, ['customer', 'address']);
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
