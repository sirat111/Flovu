import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { TimeOfDaySchema } from '../opening-hours.js';
import { ClosedOpeningStateSchema } from './order-preview.js';

// Tageszahlen der Inhaber-Übersicht (FA-16, ADR 0033): nur Anzahlen, kein Betrag. Gezählt wird dieselbe
// Tagesmenge wie auf der Seite „Heute“ (heute angelegt oder heute beendet), damit beide Seiten dieselbe Zahl
// nennen. Dazu der Öffnungsstand aus den Öffnungszeiten, ohne KI und Annahmestopp (dafür gibt es noch kein
// Backend).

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

// Geöffnet: bis wann das laufende Fenster geht, als Uhrzeit des Restaurants (Öffnungszeiten sind Ortszeiten).
// Geschlossen: dieselbe Form wie in der Vorschau, `reopens_at` in UTC.
const OpenUntilSchema = z.object({ open: z.literal(true), open_until: TimeOfDaySchema }).strict();

export const OpeningNowSchema = z.union([OpenUntilSchema, ClosedOpeningStateSchema]);
export type OpeningNow = z.infer<typeof OpeningNowSchema>;

export const DaySummaryResponseSchema = z
  .object({
    business_date: BusinessDateSchema,
    counts: DayCountsSchema,
    opening: OpeningNowSchema,
  })
  .strict();
export type DaySummaryResponse = z.infer<typeof DaySummaryResponseSchema>;
