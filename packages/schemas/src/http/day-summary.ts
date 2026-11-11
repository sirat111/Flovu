import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { NonNegativeCentsSchema } from '../money.js';
import { TimeOfDaySchema } from '../opening-hours.js';
import { ClosedOpeningStateSchema } from './order-preview.js';
import { IncompleteOrderListItemSchema } from './order-reads.js';

// Tageszahlen der Inhaber-Übersicht (FA-16): Anzahlen und die Summe laut Bons. Gezählt wird dieselbe Tagesmenge wie
// auf der Seite „Heute“ (heute angelegt oder heute beendet), damit beide Seiten dieselbe Zahl nennen. Dazu der
// Öffnungsstand aus den Öffnungszeiten, ohne KI und Annahmestopp (dafür gibt es noch kein Backend).

const CountSchema = z.number().int().nonnegative();

export const DayCountsSchema = z
  .object({
    // Alle Bestellungen der Tagesmenge, offene wie beendete.
    orders: CountSchema,
    open: CountSchema,
    cancelled: CountSchema,
    // Ohne Übergabe beendet (nicht abgeholt oder nicht zugestellt), getrennt vom Storno.
    ended_unpaid: CountSchema,
  })
  .strict()
  .refine((v) => v.open + v.cancelled + v.ended_unpaid <= v.orders, {
    message: 'parts must not exceed the day total',
  });
export type DayCounts = z.infer<typeof DayCountsSchema>;

// Summe laut Bons: der zahlbare Betrag (mit Preis von Hand der gesetzte, bei einer Änderung die gültige Fassung) der
// gelieferten und übergebenen Bestellungen, je Bestellung nur an ihrem Geschäftstag (`business_date`; bei einer
// Vorbestellung der Tag der Wunschzeit). Nur Anzeige, kein Geld in fluvo (ADR 0033): Was tatsächlich kassiert wurde,
// weiß fluvo nicht.
export const CompletedTotalCentsSchema = NonNegativeCentsSchema;

// Geöffnet: bis wann das laufende Fenster geht, als Uhrzeit des Restaurants (Öffnungszeiten sind Ortszeiten).
// Geschlossen: dieselbe Form wie in der Vorschau, `reopens_at` in UTC.
const OpenUntilSchema = z.object({ open: z.literal(true), open_until: TimeOfDaySchema }).strict();

export const OpeningNowSchema = z.union([OpenUntilSchema, ClosedOpeningStateSchema]);
export type OpeningNow = z.infer<typeof OpeningNowSchema>;

// Vergangene Geschäftstage mit Bestellungen, aber ohne Abschluss (FA-16-T33): wie viele und der älteste, zu dem der
// Hinweis führt. Kein Tag schließt sich selbst; der Betrieb läuft trotzdem weiter.
export const UnclosedEarlierSchema = z
  .object({ count: z.number().int().positive(), oldest: BusinessDateSchema })
  .strict();
export type UnclosedEarlier = z.infer<typeof UnclosedEarlierSchema>;

// Eine unvollständig gespeicherte Bestellung, die die Lesewege der Annahme aussortieren (ADR 0041, Ergänzung
// 2026-11-10): Nur der Inhaber bekommt sie genannt, mit Nummer, Geschäftstag und Problemart, ohne Personendaten.
// `open`: Sie steht noch in einem offenen Zustand und lässt sich im Tagesabschluss ihres Geschäftstags beenden.
export const OwnerIncompleteOrderSchema = IncompleteOrderListItemSchema.extend({
  open: z.boolean(),
}).strict();
export type OwnerIncompleteOrder = z.infer<typeof OwnerIncompleteOrderSchema>;

// Woher der Server sie liest: die Lesewege der Annahme und der Zustand der Bestellungen.
export const IncompleteSourceNameSchema = z.enum([
  'open_list',
  'day_list',
  'outage_stand',
  'order_state',
]);
export type IncompleteSourceName = z.infer<typeof IncompleteSourceNameSchema>;

// Was der Server dazu weiß, ältester Geschäftstag zuerst. `truncated`: Eine Quelle kam an ihre Obergrenze, weitere
// können betroffen sein. `unchecked`: Quellen, die sich nicht lesen ließen; was die übrigen fanden, steht trotzdem
// unter `orders`, und der Rest der Antwort gilt.
export const OwnerIncompleteOrdersSchema = z
  .object({
    orders: z.array(OwnerIncompleteOrderSchema),
    truncated: z.boolean(),
    unchecked: z.array(IncompleteSourceNameSchema),
  })
  .strict();
export type OwnerIncompleteOrders = z.infer<typeof OwnerIncompleteOrdersSchema>;

export const DaySummaryResponseSchema = z
  .object({
    business_date: BusinessDateSchema,
    counts: DayCountsSchema,
    completed_total_cents: CompletedTotalCentsSchema,
    opening: OpeningNowSchema,
    // `null`: alle Vortage sind abgeschlossen.
    unclosed_earlier: UnclosedEarlierSchema.nullable(),
    // Alle unvollständig gespeicherten Bestellungen, die die Lesewege der Annahme gerade aussortieren.
    incomplete: OwnerIncompleteOrdersSchema,
  })
  .strict();
export type DaySummaryResponse = z.infer<typeof DaySummaryResponseSchema>;
