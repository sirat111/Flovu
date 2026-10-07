import { z } from 'zod';
import { NonNegativeCentsSchema } from './money.js';
import { OrderStatusSchema } from './order-status.js';
import { ChannelSchema, OrderTypeSchema } from './order-type.js';
import { TaxRateSchema } from './tax-rate.js';

// Datenformen der Bestellung (AP-019, K5). Eine Definition je Datenform; Typ per z.infer; snake_case
// wie die DB-Spalten; `.strict()` an jeder Form. `tenant_id` ist eine reine DB-Spalte (wie bei den
// Karten-Schemas) und steht hier nicht. Umfang = die in dieser Scheibe gesetzten Pflichtfelder
// (architect-Entscheidung 4); Lieferung/Zahlung/Quittierungs-Details kommen mit ihrer Scheibe.

// Bestellung ohne Personenbezug (Klasse b, ADR 0016). Name/Telefon/Notiz stehen getrennt in
// `OrderCustomerDetails` (Klasse a), damit die Loeschung dort greift und der Beleg bleibt.
// `idempotency_key` ist — wie `tenant_id` — bewusst NICHT Teil der Lese-Datenform: Er steuert nur
// das Schreiben (createOrder, „erster gewinnt") und ist fuer Leser der Bestellung ohne Bedeutung.
export const OrderSchema = z
  .object({
    id: z.uuid(),
    // Bestellnummer je Tenant fortlaufend (je-Tenant-Zaehler, nie globaler Serial); als Text, weil sie
    // auf dem Bon steht und ihr Format nicht festgelegt ist.
    order_number: z.string().min(1),
    order_type: OrderTypeSchema,
    status: OrderStatusSchema,
    // Zeigt auf die gueltige Positions-Fassung in order_items (ab 1; FA-11, Fassungen statt Ueberschreiben).
    current_revision: z.number().int().positive(),
    // Geschaeftstag (YYYY-MM-DD), bei der Anlage fest gesetzt (Zeitzone + Tagesgrenze des Tenants).
    business_date: z.iso.date(),
    is_preorder: z.boolean(),
    is_test: z.boolean(),
    channel: ChannelSchema,
    acknowledged: z.boolean(),
    // Warenwert (Artikel ohne Gebuehr) und Gesamtsumme — der Server rechnet ([FEST 5]).
    subtotal_cents: NonNegativeCentsSchema,
    total_cents: NonNegativeCentsSchema,
    created_at: z.iso.datetime(),
  })
  .strict();
export type Order = z.infer<typeof OrderSchema>;

// Gewaehltes Extra mit eingefrorenem Aufpreis (DB 4.2). In dieser Scheibe bleibt die Liste leer
// (Extras kommen mit AP-021); die Form ist fest, damit `line_total` nachrechenbar bleibt.
export const OptionSnapshotSchema = z
  .object({ name: z.string().min(1), surcharge_cents: NonNegativeCentsSchema })
  .strict();
export type OptionSnapshot = z.infer<typeof OptionSnapshotSchema>;

// Eingefrorene Position (Klasse b). Text, Variante, Einzelpreis, Steuersatz und USt haengen nie an
// der aktuellen Karte. `revision`/`position_no` bilden die Fassung (append-only, FA-11).
export const OrderItemSchema = z
  .object({
    id: z.uuid(),
    order_id: z.uuid(),
    revision: z.number().int().positive(),
    position_no: z.number().int().positive(),
    item_name_snapshot: z.string().min(1),
    // Leer bei variantenlosem Artikel (Standardvariante) — der Preis kommt trotzdem aus der Variante.
    variant_name_snapshot: z.string().nullable().optional(),
    quantity: z.number().int().positive(),
    unit_price_cents: NonNegativeCentsSchema,
    tax_rate: TaxRateSchema,
    // Enthaltene USt je Position (Bauannahme brutto, S1-Vorbehalt wie price.ts).
    tax_cents: NonNegativeCentsSchema.nullable().optional(),
    // Pflicht (leer erlaubt), wie die Spalte `NOT NULL DEFAULT '[]'`: Schema und Zeile haben denselben
    // Zustandsraum, und `line_total` ist aus Einzelpreis + Extras immer nachrechenbar.
    options_snapshot: z.array(OptionSnapshotSchema),
    line_total_cents: NonNegativeCentsSchema,
  })
  .strict();
export type OrderItem = z.infer<typeof OrderItemSchema>;

// Personendaten einer Bestellung (Klasse a, ADR 0016) — 1:0..1 zu `orders`. Die Zeile existiert NUR,
// wenn irgendein Feld gesetzt ist (Mitnehmen ohne Angaben → keine Zeile, nichts zu loeschen). Alle
// Felder nullable: die Namenspflicht ist eine Kern-Validierung je Bestellart/Einstellung, kein NOT NULL.
// Nie in Ereignissen, Logs, Fehlermeldungen oder URLs.
// Die `delivery_*`-Spalten aus Migration 0003 (AP-020) fehlen hier BEWUSST: diese Lese-Datenform hat
// noch keinen Lesepfad fuer die Adresse. Sie kommen dazu, sobald einer entsteht (Folgeaufgabe, z. B.
// Bon/Fahrer) — nichts auf Vorrat. Die Eingabeform ist `DeliveryAddressSchema`.
export const OrderCustomerDetailsSchema = z
  .object({
    order_id: z.uuid(),
    contact_name: z.string().min(1).nullable().optional(),
    contact_phone: z.string().min(1).nullable().optional(),
    note: z.string().min(1).nullable().optional(),
  })
  .strict();
export type OrderCustomerDetails = z.infer<typeof OrderCustomerDetailsSchema>;
