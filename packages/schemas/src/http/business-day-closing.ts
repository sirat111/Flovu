import { z } from 'zod';
import { HistoryActorKindSchema } from '../actor.js';
import { BusinessDateSchema } from '../business-date.js';
import { TimeOfDaySchema } from '../opening-hours.js';
import { OrderTypeSchema } from '../order-type.js';
import {
  CompletedTotalCentsSchema,
  DayCountsSchema,
  OwnerIncompleteOrdersSchema,
  UnclosedEarlierSchema,
} from './day-summary.js';

// Seite Tagesabschluss des Inhabers (FA-16 Schritt b, ADR 0033): ein Tor ohne Geld — es wird nichts kassiert oder
// abgerechnet; die Summe laut Bons ist nur Anzeige. Je Geschäftstag die offenen Bestellungen, die der Inhaber dort
// beendet, die Tageszahlen wie auf der Übersicht (Anzahlen über die Tagesmenge, die Summe je Bestellung an ihrem
// Geschäftstag), Storno und Nicht abgeholt je Person und ob der Tag abgeschlossen ist. Kein Betrag je Bestellung,
// keine Rufnummer, keine Adresse.

// GET /business-days/closing: ohne `date` der laufende Geschäftstag, sonst ein Tag bis heute.
export const BusinessDayClosingQuerySchema = z
  .object({ date: BusinessDateSchema.optional() })
  .strict();
export type BusinessDayClosingQuery = z.infer<typeof BusinessDayClosingQuerySchema>;

// Höchstens so viele offene Bestellungen trägt eine Antwort; mehr gibt es an einem Tag eines kleinen Restaurants
// nicht, aber die Antwort bleibt begrenzt.
export const CLOSING_OPEN_ORDERS_LIMIT = 200;

// Eine offene Bestellung, nur so viel, wie die Zeile zum Erkennen braucht. Der Name steht auch in der Liste der
// Annahme.
export const ClosingOpenOrderSchema = z
  .object({
    id: z.uuid(),
    order_number: z.string().min(1),
    order_type: OrderTypeSchema,
    received_at: z.iso.datetime(),
    contact_name: z.string().min(1).nullable(),
  })
  .strict();
export type ClosingOpenOrder = z.infer<typeof ClosingOpenOrderSchema>;

// Wer storniert oder ohne Übergabe beendet hat (FA-16-T28). Beim Personal der Name, den der Inhaber vergeben hat;
// `null`, wenn die Person nicht mehr zu finden ist. Sonst nur die Art; `unknown` für einen Akteur außerhalb der
// bekannten Form.
export const ClosingActorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('staff'), name: z.string().min(1).nullable() }).strict(),
  z
    .object({
      kind: z.enum([...HistoryActorKindSchema.exclude(['staff']).options, 'unknown']),
    })
    .strict(),
]);
export type ClosingActor = z.infer<typeof ClosingActorSchema>;

const CountSchema = z.number().int().nonnegative();

export const ClosingPersonCountSchema = z
  .object({ who: ClosingActorSchema, cancelled: CountSchema, ended_unpaid: CountSchema })
  .strict();
export type ClosingPersonCount = z.infer<typeof ClosingPersonCountSchema>;

// Der Abschluss, der gerade gilt; seine Kennung nennt die Anfrage zum Wieder-Oeffnen (ADR 0082).
export const ClosingClosedSchema = z
  .object({
    closing_id: z.uuid(),
    closed_at: z.iso.datetime(),
    closed_by_name: z.string().min(1).nullable(),
  })
  .strict();
export type ClosingClosed = z.infer<typeof ClosingClosedSchema>;

export const BusinessDayClosingResponseSchema = z
  .object({
    business_date: BusinessDateSchema,
    is_today: z.boolean(),
    closed: ClosingClosedSchema.nullable(),
    // Laufender Geschäftstag, und laut Öffnungszeiten ist gerade geöffnet: bis wann, als Uhrzeit des Restaurants. Nur ein
    // Hinweis vor dem Abschließen, keine Sperre.
    open_until: TimeOfDaySchema.nullable(),
    // Älteste zuerst.
    open_orders: z.array(ClosingOpenOrderSchema).max(CLOSING_OPEN_ORDERS_LIMIT),
    open_orders_truncated: z.boolean(),
    counts: DayCountsSchema,
    completed_total_cents: CompletedTotalCentsSchema,
    by_person: z.array(ClosingPersonCountSchema),
    // Nicht abgeschlossene Tage vor heute, unabhängig vom gezeigten Tag.
    unclosed_earlier: UnclosedEarlierSchema.nullable(),
    // Die unvollständig gespeicherten Bestellungen dieses Geschäftstags (`business_date`), auch Tage später; offene
    // stehen zugleich unter `open_orders`.
    incomplete: OwnerIncompleteOrdersSchema,
  })
  .strict();
export type BusinessDayClosingResponse = z.infer<typeof BusinessDayClosingResponseSchema>;
