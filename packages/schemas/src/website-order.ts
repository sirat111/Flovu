import { z } from 'zod';
import {
  ContactNameSchema,
  CreateOrderErrSchema,
  CreateOrderItemSchema,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
  orderPositionsSchema,
} from './create-order.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { NonNegativeCentsSchema, PositiveCentsSchema } from './money.js';
import { PromisedMinutesSchema } from './order-checks.js';
import { OrderIdSchema } from './order-id.js';
import { OrderStatusSchema } from './order-status.js';
import { multiLineText, singleLineText } from './street.js';

// Bestellung der Website (ADR 0081 Punkte 5 bis 8): eine eigene Form statt der Eingabe von `createOrder`. Hier steht,
// was ein Gast schicken darf; ein neues Feld dort ist damit nie von selbst auch auf der Website erlaubt. Kanal, Akteur,
// Quittung und alle Ausnahmen einer Person setzt der Kern bzw. gibt es auf diesem Weg nicht.

// Genau die Form, die die Website erzeugt: 128 Bit, hexadezimal, klein. Der allgemeine Schluessel nimmt schon ein
// Zeichen an; mit geratenen Schluesseln liessen sich sonst Nummer und Stand fremder Bestellungen auslesen.
export const WebsiteOrderKeySchema = z.string().regex(/^[0-9a-f]{32}$/);

const PositiveCountSchema = z.number().int().positive();

// Grenzen fuer unbezahlte Bestellungen der Website, je Restaurant. Genau der Wert ist noch erlaubt:
//  - max_total_cents: hoechster zahlbarer Betrag einer Bestellung, mit Liefergebuehr,
//  - max_open_per_phone: so viele offene Bestellungen darf eine Rufnummer haben,
//  - max_waiting: so viele Bestellungen duerfen zugleich auf das Quittieren warten.
export const WebsiteOrderLimitsSchema = z
  .object({
    max_total_cents: PositiveCentsSchema,
    max_open_per_phone: PositiveCountSchema,
    max_waiting: PositiveCountSchema,
  })
  .strict()
  .readonly();
export type WebsiteOrderLimits = z.infer<typeof WebsiteOrderLimitsSchema>;

// Startwerte, nicht gemessen (ADR 0081 Punkt 6).
export const DEFAULT_WEBSITE_ORDER_LIMITS: WebsiteOrderLimits = {
  max_total_cents: 10_000,
  max_open_per_phone: 3,
  max_waiting: 10,
};

const CreateWebsiteOrderBaseShape = {
  idempotency_key: WebsiteOrderKeySchema,
  // Die Website bietet kein „ohne Zutat“ an; den Wunsch traegt die Notiz.
  items: orderPositionsSchema(CreateOrderItemSchema.omit({ removed_ingredient_ids: true })),
  contact_name: ContactNameSchema.optional(),
  // Pflicht: Ohne Rufnummer kann das Restaurant nicht zurueckrufen, und die Grenze je Nummer liefe leer.
  contact_phone: singleLineText(MAX_CONTACT_PHONE_LENGTH),
  note: multiLineText(MAX_NOTE_LENGTH).optional(),
  // Was der Gast zuletzt gelesen hat. Der Kern rechnet neu und legt bei einer Abweichung nichts an.
  expected_total_cents: NonNegativeCentsSchema,
  // `null`: Die Vorschau zeigte keine Zeit.
  shown_minutes: PromisedMinutesSchema,
} as const;

// Nur Abholen und Liefern: Mitnehmen ist der Gast am Tresen.
export const CreateWebsiteOrderInputSchema = z.discriminatedUnion('order_type', [
  z.object({ ...CreateWebsiteOrderBaseShape, order_type: z.literal('pickup') }).strict(),
  z
    .object({
      ...CreateWebsiteOrderBaseShape,
      order_type: z.literal('delivery'),
      delivery_address: DeliveryAddressSchema,
    })
    .strict(),
]);
export type CreateWebsiteOrderInput = z.infer<typeof CreateWebsiteOrderInputSchema>;

// Summe und Zeit sind die gespeicherten, der Status der heutige; nie Personendaten.
const CreatedWebsiteOrderSchema = z
  .object({
    ok: z.literal(true),
    order_id: OrderIdSchema,
    order_number: z.string(),
    status: OrderStatusSchema,
    total_cents: NonNegativeCentsSchema,
    quoted_minutes: PromisedMinutesSchema,
  })
  .strict()
  .readonly();

//  - intake_unreachable: kein Annahme-Tablet meldet sich, niemand saehe die Bestellung,
//  - phone_unusable: aus der Rufnummer entsteht kein Suchschluessel,
//  - phone_limit_reached / waiting_limit_reached: die Grenzen oben sind erreicht,
//  - large_order: mehr Artikel als die Grenze „Grossbestellung“ des Restaurants.
const WebsiteIntakeRefusalSchema = z
  .object({
    ok: z.literal(false),
    error: z.enum([
      'intake_unreachable',
      'phone_unusable',
      'phone_limit_reached',
      'waiting_limit_reached',
      'large_order',
    ]),
  })
  .strict()
  .readonly();

const WebsiteTotalLimitSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('total_limit_exceeded'),
    max_total_cents: PositiveCentsSchema,
  })
  .strict()
  .readonly();

// Immer beide neuen Werte: Haben sich Summe und Zeit geaendert, bestaetigt der Gast nur einmal neu.
const WebsiteTermsChangedSchema = z
  .object({
    ok: z.literal(false),
    error: z.enum(['total_changed', 'minutes_changed']),
    total_cents: NonNegativeCentsSchema,
    promised_minutes: PromisedMinutesSchema,
  })
  .strict()
  .readonly();

export const CreateWebsiteOrderResultSchema = z.union([
  CreatedWebsiteOrderSchema,
  WebsiteIntakeRefusalSchema,
  WebsiteTotalLimitSchema,
  WebsiteTermsChangedSchema,
  CreateOrderErrSchema,
]);
export type CreateWebsiteOrderResult = z.infer<typeof CreateWebsiteOrderResultSchema>;
