import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { NonNegativeCentsSchema } from '../money.js';
import { TimeOfDaySchema } from '../opening-hours.js';
import { ClosedOpeningStateSchema } from './order-preview.js';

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

export const DaySummaryResponseSchema = z
  .object({
    business_date: BusinessDateSchema,
    counts: DayCountsSchema,
    completed_total_cents: CompletedTotalCentsSchema,
    opening: OpeningNowSchema,
    // `null`: alle Vortage sind abgeschlossen.
    unclosed_earlier: UnclosedEarlierSchema.nullable(),
  })
  .strict();
export type DaySummaryResponse = z.infer<typeof DaySummaryResponseSchema>;
