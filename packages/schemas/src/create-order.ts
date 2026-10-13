import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { DeliveryAddressSchema } from './delivery-address.js';
import { ChannelSchema } from './order-type.js';

// Eingabe des Kern-Befehls `createOrder` (AP-019, Plan B1; AP-020 erweitert um `delivery`). Eine
// Definition je Datenform; Typ per z.infer; `.strict()` lehnt unbekannte Felder ab. Alle Kanaele
// (Telefon-KI, Annahme von Hand, spaeter Website) rufen DIESELBE Form auf ([FEST 3]); `channel` ist
// nur Information fuers Ereignis.
//
// Obergrenzen am Eingang (Sirat 2026-10-06, Q35/Q36): hoechstens 50 Positionen, Menge 1..99 je
// Position. Die Grenzen fuer Einzelpreis (<= 100 000 Cent) und gerechnete Summe (<= 1 000 000 Cent)
// greifen im Kern nach dem Einfrieren der Preise — sie haengen von der Karte ab, nicht von der Eingabe.
//
// `actor` ist die Audit-ID und kommt ausdruecklich aus der Eingabe — nie aus `channel` abgeleitet
// (architect-Entscheidung 5). Die aufrufende Schicht setzt ihn serverseitig (Sitzung/Geraet/voice),
// nie aus einem Request-Body.

export const MAX_ORDER_POSITIONS = 50;
export const MAX_POSITION_QUANTITY = 99;
// Hoechstzahl bepreister Extras je Position (Sirat 2026-10-07, AP-021). Schutz gegen Tippfehler/KI-
// Fehlgriff, nicht gegen Betrug; der Server loest je Extra den Aufpreis der gewaehlten Variante auf.
export const MAX_POSITION_OPTIONS = 10;

// Obergrenzen der Textfelder (Pruefrunde 1). Der Idempotenz-Schluessel ist eine technische Kennung
// (Anruf-ID, Geraete-ID + Zaehler), nie Rufnummer oder Freitext: Der enge Zeichensatz macht das
// unmoeglich (ein `+` oder Leerzeichen wird abgelehnt) — er landet im Unique-Index und im Ereignis-
// Umfeld, muss also personenfrei bleiben (security.md). Die Laengen begrenzen den Index und die
// Klasse-a-Spalten gegen Aufblaehung durch die KI oder einen fehlerhaften Aufrufer.
export const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;
export const MAX_CONTACT_NAME_LENGTH = 100;
export const MAX_CONTACT_PHONE_LENGTH = 50;
export const MAX_NOTE_LENGTH = 500;

const CreateOrderItemSchema = z
  .object({
    item_id: z.uuid(),
    variant_id: z.uuid(),
    quantity: z.number().int().min(1).max(MAX_POSITION_QUANTITY),
    // Bepreiste Extras der Position (AP-021): nur die AUSWAHL (welche Extras), nie der Aufpreis — den
    // loest der Server je gewaehlter Variante auf ([FEST 5]). Optional (Bestand ohne Extras bleibt
    // gueltig), hoechstens 10, keine Duplikate: dieselbe Option zweimal ist ein Eingabefehler, nicht
    // „Menge 2" (Mengen je Extra sind in dieser Scheibe nicht vorgesehen).
    // `.readonly()` wie bei `items`: der Befehl aendert die Eingabe nie, so sind auch `as const`-
    // Eingaben (readonly Tupel) der Aufrufer zuweisbar.
    option_ids: z
      .array(z.uuid())
      .max(MAX_POSITION_OPTIONS)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'option_ids must not contain duplicates',
      })
      .readonly()
      .optional(),
  })
  .strict();
// Exportiert (AP-023): `amendOrder` nimmt dieselbe Positions-Form — eine Definition je Datenform.
export { CreateOrderItemSchema };
export type CreateOrderItem = z.infer<typeof CreateOrderItemSchema>;

// Bestellarten, die `createOrder` in dieser Scheibe annimmt (AP-020: alle drei; „Hier essen" ist im
// Piloten gestrichen, ADR 0010). Bleibt exportiert, weil AP-019 es als eigenen Wert eingefuehrt hat.
export const CreateOrderTypeSchema = z.enum(['delivery', 'pickup', 'takeaway']);

// Gemeinsame Felder aller Bestellarten — einmal definiert, je Variante erweitert (architect-
// Entscheidung 7: diskriminierte Union statt superRefine).
const CreateOrderBaseShape = {
  channel: ChannelSchema,
  actor: ActorSchema,
  // Idempotenz je Tenant (FA-01 13a): gleicher Schluessel → dieselbe Bestellung, „erster gewinnt".
  idempotency_key: z.string().min(1).max(MAX_IDEMPOTENCY_KEY_LENGTH).regex(IDEMPOTENCY_KEY_PATTERN),
  // `.readonly()`: der Befehl aendert die Eingabe nie; so sind auch `as const`-Eingaben (readonly
  // Tupel) der Aufrufer zuweisbar.
  items: z.array(CreateOrderItemSchema).min(1).max(MAX_ORDER_POSITIONS).readonly(),
  // Klasse-a-Felder (ADR 0016) — landen nur in order_customer_details, nie im Ereignis.
  contact_name: z.string().min(1).max(MAX_CONTACT_NAME_LENGTH).optional(),
  contact_phone: z.string().min(1).max(MAX_CONTACT_PHONE_LENGTH).optional(),
  note: z.string().min(1).max(MAX_NOTE_LENGTH).optional(),
} as const;

// Abholen/Mitnehmen OHNE Adresse: `.strict()` lehnt ein mitgeschicktes `delivery_address` ab.
// Die drei Glieder sind paketintern exportiert (nicht ueber index.ts), damit `http/` daraus die engere
// Route-Projektion ABLEITET (AP-026) — eine Definition je Datenform.
export const CreateOrderPickupInputSchema = z
  .object({ ...CreateOrderBaseShape, order_type: z.literal('pickup') })
  .strict();
export const CreateOrderTakeawayInputSchema = z
  .object({ ...CreateOrderBaseShape, order_type: z.literal('takeaway') })
  .strict();
// Lieferung MIT Pflicht-Adresse (Klasse a, nur in order_customer_details.delivery_*).
export const CreateOrderDeliveryInputSchema = z
  .object({
    ...CreateOrderBaseShape,
    order_type: z.literal('delivery'),
    delivery_address: DeliveryAddressSchema,
  })
  .strict();

export const CreateOrderInputSchema = z.discriminatedUnion('order_type', [
  CreateOrderPickupInputSchema,
  CreateOrderTakeawayInputSchema,
  CreateOrderDeliveryInputSchema,
]);
export type CreateOrderInput = z.infer<typeof CreateOrderInputSchema>;

// Erwartbare Fehlerfaelle als typisiertes Ergebnis, nie geworfen (architect-Entscheidung 3):
//  - invalid_input: Schema verletzt, Obergrenzen ueberschritten,
//  - not_found: Artikel/Variante unbekannt, fremd (RLS: fremd == unbekannt), archiviert oder Variante
//    gehoert nicht zum Artikel,
//  - item_unavailable: Artikel „momentan aus" (available=false),
//  - name_required: Namenspflicht nach Bestellart/Einstellung nicht erfuellt,
//  AP-020 (nur `delivery`):
//  - outside_delivery_area: keine oder mehrdeutige Zone zur Adresse (FA-17 Runde 60, nichts raten),
//  - below_minimum_order: Warenwert ohne Gebuehr unter dem Mindestbestellwert der Zone (FA-01 9a),
//  - closed: ausserhalb der Oeffnungszeit bzw. Ruhetag/Urlaub/Feiertag (FA-18),
//  - delivery_unavailable: Zone ohne Gebuehr oder Mindestbestellwert (FA-17 1a).
//  AP-021 (Extras):
//  - price_missing: Option existiert und gehoert zum Artikel, aber fuer die GEWAEHLTE Variante gibt es
//    keinen Aufpreissatz → ablehnen statt still 0 EUR zu berechnen (Sirat 2026-10-07, Q1).
export const CreateOrderErrorSchema = z.enum([
  'invalid_input',
  'not_found',
  'item_unavailable',
  'name_required',
  'outside_delivery_area',
  'below_minimum_order',
  'closed',
  'delivery_unavailable',
  'price_missing',
]);
export type CreateOrderError = z.infer<typeof CreateOrderErrorSchema>;

export type CreateOrderResult =
  | {
      readonly ok: true;
      readonly order_id: string;
      readonly order_number: string;
      // In dieser Scheibe ist `received` der einzige erreichbare Zustand (K3).
      readonly status: 'received';
    }
  | { readonly ok: false; readonly error: CreateOrderError };
