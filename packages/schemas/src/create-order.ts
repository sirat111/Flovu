import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { ChannelSchema, OrderTypeSchema } from './order-type.js';

// Eingabe des Kern-Befehls `createOrder` (AP-019, Plan B1). Eine Definition je Datenform; Typ per
// z.infer; `.strict()` lehnt unbekannte Felder ab. Alle Kanaele (Telefon-KI, Annahme von Hand, spaeter
// Website) rufen DIESELBE Form auf ([FEST 3]); `channel` ist nur Information fuers Ereignis.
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
  })
  .strict();
export type CreateOrderItem = z.infer<typeof CreateOrderItemSchema>;

// In dieser Scheibe nur Sofort-Bestellungen zum Abholen/Mitnehmen; `delivery` kommt mit AP-020
// (Zonen, Adresse, Liefergebuehr) und wird hier als ungueltige Eingabe abgelehnt.
export const CreateOrderTypeSchema = OrderTypeSchema.extract(['pickup', 'takeaway']);

export const CreateOrderInputSchema = z
  .object({
    order_type: CreateOrderTypeSchema,
    channel: ChannelSchema,
    actor: ActorSchema,
    // Idempotenz je Tenant (FA-01 13a): gleicher Schluessel → dieselbe Bestellung, „erster gewinnt".
    idempotency_key: z
      .string()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_LENGTH)
      .regex(IDEMPOTENCY_KEY_PATTERN),
    // `.readonly()`: der Befehl aendert die Eingabe nie; so sind auch `as const`-Eingaben (readonly
    // Tupel) der Aufrufer zuweisbar.
    items: z.array(CreateOrderItemSchema).min(1).max(MAX_ORDER_POSITIONS).readonly(),
    // Klasse-a-Felder (ADR 0016) — landen nur in order_customer_details, nie im Ereignis.
    contact_name: z.string().min(1).max(MAX_CONTACT_NAME_LENGTH).optional(),
    contact_phone: z.string().min(1).max(MAX_CONTACT_PHONE_LENGTH).optional(),
    note: z.string().min(1).max(MAX_NOTE_LENGTH).optional(),
  })
  .strict();
export type CreateOrderInput = z.infer<typeof CreateOrderInputSchema>;

// Erwartbare Fehlerfaelle als typisiertes Ergebnis, nie geworfen (architect-Entscheidung 3):
//  - invalid_input: Schema verletzt, Obergrenzen ueberschritten, `delivery` in dieser Scheibe,
//  - not_found: Artikel/Variante unbekannt, fremd (RLS: fremd == unbekannt), archiviert oder Variante
//    gehoert nicht zum Artikel,
//  - item_unavailable: Artikel „momentan aus" (available=false),
//  - name_required: Namenspflicht nach Bestellart/Einstellung nicht erfuellt.
export const CreateOrderErrorSchema = z.enum([
  'invalid_input',
  'not_found',
  'item_unavailable',
  'name_required',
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
