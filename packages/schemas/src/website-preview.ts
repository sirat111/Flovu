import { z } from 'zod';
import { CreateOrderItemSchema, ItemIndexSchema, orderPositionsSchema } from './create-order.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import {
  ClosedOpeningStateSchema,
  DeliveryTermsErrorSchema,
  OrderLinesErrorSchema,
} from './http/order-preview.js';
import { NonNegativeCentsSchema, PositiveCentsSchema } from './money.js';
import { PromisedMinutesSchema, QuoteCheckLineSchema } from './order-checks.js';
import { TimeZoneSchema } from './tenant.js';

// Vorschau der Website (ADR 0081 Punkte 5 bis 8): was der Gast sieht, bevor er bestellt. Summe und Zeit der Antwort
// schickt die Bestellung als `expected_total_cents` und `shown_minutes` wieder mit (`website-order.ts`).

// Nur was die Rechnung braucht. Name, Rufnummer, Strasse und Notizen fehlen: Ohne sie gibt es hier nichts zu schuetzen.
const PreviewShape = {
  items: orderPositionsSchema(
    CreateOrderItemSchema.omit({ removed_ingredient_ids: true, note: true }),
  ),
} as const;

export const WebsitePreviewInputSchema = z.discriminatedUnion('order_type', [
  z.object({ ...PreviewShape, order_type: z.literal('pickup') }).strict(),
  z
    .object({
      ...PreviewShape,
      order_type: z.literal('delivery'),
      delivery_address: DeliveryAddressSchema.pick({
        postal_code: true,
        city_district: true,
      }).strict(),
    })
    .strict(),
]);
export type WebsitePreviewInput = z.infer<typeof WebsitePreviewInputSchema>;

const PricedShape = {
  ok: z.literal(true),
  // Je Position der Anfrage eine Zeile, in ihrer Reihenfolge.
  lines: z
    .array(QuoteCheckLineSchema.omit({ item_index: true }).strict())
    .min(1)
    .readonly(),
  subtotal_cents: NonNegativeCentsSchema,
  total_cents: NonNegativeCentsSchema,
  // `null`: Das Restaurant nennt fuer diese Zone keine Zeit.
  promised_minutes: PromisedMinutesSchema,
} as const;

const PricedPreviewSchema = z
  .discriminatedUnion('order_type', [
    z
      .object({
        ...PricedShape,
        order_type: z.literal('pickup'),
        delivery_fee_cents: z.null(),
      })
      .strict(),
    z
      .object({
        ...PricedShape,
        order_type: z.literal('delivery'),
        delivery_fee_cents: NonNegativeCentsSchema,
      })
      .strict(),
  ])
  .superRefine((preview, ctx) => {
    const lines = preview.lines.reduce((sum, line) => sum + line.line_total_cents, 0);
    if (lines !== preview.subtotal_cents) {
      ctx.addIssue({
        code: 'custom',
        path: ['subtotal_cents'],
        message: 'subtotal is not the sum of the lines',
      });
    }
    if (preview.subtotal_cents + (preview.delivery_fee_cents ?? 0) !== preview.total_cents) {
      ctx.addIssue({
        code: 'custom',
        path: ['total_cents'],
        message: 'total is not goods plus fee',
      });
    }
  });

const refusal = <E extends z.ZodType>(error: E) =>
  z.object({ ok: z.literal(false), error }).strict();

//  - intake_unreachable: kein Annahme-Tablet meldet sich, niemand saehe die Bestellung,
//  - large_order: mehr Artikel als die Grenze „Grossbestellung“ des Restaurants,
//  - invalid_input: unlesbare Eingabe oder Preise ausserhalb dessen, was eine Bestellung tragen kann.
const PlainRefusalSchema = refusal(
  z.enum([
    'intake_unreachable',
    'large_order',
    'invalid_input',
    ...DeliveryTermsErrorSchema.options,
  ]),
);

// Auch ein abgeschlossener Geschaeftstag heisst fuer den Gast geschlossen. `reopens_at` ist UTC, angezeigt in
// `timezone`; `null`, wenn im Vorausblick keine Oeffnung liegt.
const ClosedRefusalSchema = refusal(z.literal('closed'))
  .extend({
    reopens_at: ClosedOpeningStateSchema.shape.reopens_at,
    timezone: TimeZoneSchema,
  })
  .strict();

// `item_index`: Stelle (0-basiert) der ersten abgelehnten Position.
const RejectedLineSchema = refusal(OrderLinesErrorSchema)
  .extend({ item_index: ItemIndexSchema })
  .strict();

const BelowMinimumSchema = refusal(z.literal('below_minimum_order'))
  .extend({
    subtotal_cents: NonNegativeCentsSchema,
    min_order_cents: PositiveCentsSchema,
    shortfall_cents: PositiveCentsSchema,
  })
  .strict()
  .refine((r) => r.min_order_cents - r.subtotal_cents === r.shortfall_cents, {
    message: 'shortfall is not the difference to the minimum',
    path: ['shortfall_cents'],
  });

const TotalLimitSchema = refusal(z.literal('total_limit_exceeded'))
  .extend({ max_total_cents: PositiveCentsSchema })
  .strict();

export const WebsitePreviewResultSchema = z.union([
  PricedPreviewSchema,
  PlainRefusalSchema,
  ClosedRefusalSchema,
  RejectedLineSchema,
  BelowMinimumSchema,
  TotalLimitSchema,
]);
export type WebsitePreviewResult = z.infer<typeof WebsitePreviewResultSchema>;
