import { z } from 'zod';
import { CallbackReasonSchema } from '../callback-ticket.js';
import { MAX_CONTACT_PHONE_LENGTH } from '../create-order.js';
import { EraseCustomerDataInputSchema } from '../erase-customer-data.js';
import { OrderTypeSchema } from '../order-type.js';
import { singleLineText } from '../street.js';

// Auskunft und Loeschung fuer den Inhaber (ADR 0066 Abschnitte 3b, 4, 5 und Entscheidung vom 2026-11-19). Gesucht wird
// ueber alle Zeitraeume nach der ganzen Rufnummer oder nach der Bestellnummer; beides steht nur im POST-Body, nie in
// Pfad oder Query (ADR 0038). Die Antwort traegt nur Kundendaten — Name, Rufnummer, Adresse, Notizen — und je Bestellung
// Nummer, Zeitpunkt und Art. Gerichte und Betraege gehoeren zum Beleg und stehen nicht darin.

// Bestellnummer wie auf dem Bon: nur Ziffern. Fuehrende Nullen zaehlen nicht („0405" trifft „405").
export const OrderNumberLookupSchema = z.string().regex(/^[0-9]{1,10}$/);

export const CustomerDataLookupBodySchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('phone'), phone: singleLineText(MAX_CONTACT_PHONE_LENGTH) }).strict(),
  z.object({ by: z.literal('order_number'), order_number: OrderNumberLookupSchema }).strict(),
]);
export type CustomerDataLookupBody = z.infer<typeof CustomerDataLookupBodySchema>;

const OptionalText = z.string().min(1).nullable();

// Der Kundeneintrag zur Rufnummer, wie er gespeichert ist.
export const CustomerDataEntrySchema = z
  .object({
    phone_display: z.string().min(1),
    name: OptionalText,
    street: OptionalText,
    house_number: OptionalText,
    postal_code: OptionalText,
    city_district: OptionalText,
    floor: OptionalText,
    created_at: z.iso.datetime(),
    last_order_at: z.iso.datetime().nullable(),
  })
  .strict();
export type CustomerDataEntry = z.infer<typeof CustomerDataEntrySchema>;

// Eine Bestellung mit Kundendaten. `position_notes`: die Notizen zu Positionen ueber alle Fassungen, jede nur einmal,
// ohne das Gericht. `end_reason_note`: der Freitext-Grund eines Abbruchs, auch er ist ein Kundendatum.
export const CustomerDataOrderSchema = z
  .object({
    order_id: z.uuid(),
    order_number: z.string().min(1),
    created_at: z.iso.datetime(),
    order_type: OrderTypeSchema,
    contact_name: OptionalText,
    contact_phone: OptionalText,
    delivery_street: OptionalText,
    delivery_house_number: OptionalText,
    delivery_postal_code: OptionalText,
    delivery_city_district: OptionalText,
    delivery_floor: OptionalText,
    note: OptionalText,
    end_reason_note: OptionalText,
    position_notes: z.array(z.string().min(1)),
  })
  .strict();
export type CustomerDataOrder = z.infer<typeof CustomerDataOrderSchema>;

// Ein Rueckruf-Zettel (ADR 0074) mit allem, was er ueber den Anrufer festhaelt. Was jemand bestellen wollte, steht nur
// als Zahl der Positionen dabei; ob die Auskunft auch die Gerichte nennen muss, ist offen (Q10).
export const CustomerDataCallbackTicketSchema = z
  .object({
    ticket_id: z.uuid(),
    created_at: z.iso.datetime(),
    resolved_at: z.iso.datetime().nullable(),
    reason: CallbackReasonSchema,
    callback_phone: OptionalText,
    contact_name: OptionalText,
    street: OptionalText,
    house_number: OptionalText,
    postal_code: OptionalText,
    city_district: OptionalText,
    floor: OptionalText,
    item_count: z.number().int().nonnegative(),
  })
  .strict();
export type CustomerDataCallbackTicket = z.infer<typeof CustomerDataCallbackTicketSchema>;

// `callback_tickets` nur, wenn es welche gibt, neueste zuerst. Neueste Bestellung zuerst. Bei der Suche nach Bestellnummer gibt es keinen Kundeneintrag und hoechstens eine
// Bestellung.
export const CustomerDataReportSchema = z
  .object({
    customer: CustomerDataEntrySchema.nullable(),
    orders: z.array(CustomerDataOrderSchema),
    callback_tickets: z.array(CustomerDataCallbackTicketSchema).min(1).optional(),
  })
  .strict();
export type CustomerDataReport = z.infer<typeof CustomerDataReportSchema>;

// POST /privacy/erase: die drei Wege von Hand, der Akteur kommt aus der Sitzung. Der Weg der Loeschfrist
// (`expired_entry`, `expired_ticket`) gehoert dem taeglichen Lauf und ist hier kein Body.
const [eraseEntry, eraseAll, eraseOrder] = EraseCustomerDataInputSchema.options;
export const EraseCustomerDataBodySchema = z.discriminatedUnion('scope', [
  eraseEntry.omit({ actor: true }).strict(),
  eraseAll.omit({ actor: true }).strict(),
  eraseOrder.omit({ actor: true }).strict(),
]);
export type EraseCustomerDataBody = z.infer<typeof EraseCustomerDataBodySchema>;

// Antwort einer erfolgreichen Loeschung: wie viele Kundeneintraege und Bestellungen ihre Personendaten verloren haben,
// dazu die geloeschten Rueckruf-Zettel, nur wenn es welche gab.
export const EraseCustomerDataResponseSchema = z
  .object({
    ok: z.literal(true),
    customer_entries: z.number().int().nonnegative(),
    orders: z.number().int().nonnegative(),
    callback_tickets: z.number().int().min(1).optional(),
  })
  .strict();
export type EraseCustomerDataResponse = z.infer<typeof EraseCustomerDataResponseSchema>;
