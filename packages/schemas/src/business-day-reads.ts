import { z } from 'zod';
import { BusinessDateSchema } from './business-date.js';

// Ergebnisformen der Leseabfragen `listUnclosedBusinessDays` und `countEndReasonsByActor`. Ein nicht
// abgeschlossener Vortag ist nur ein Hinweis, der Betrieb laeuft weiter.

export const UnclosedBusinessDaySchema = z.object({ business_date: BusinessDateSchema }).strict();
export type UnclosedBusinessDay = z.infer<typeof UnclosedBusinessDaySchema>;

// `actor` ist eine reine ID; hier als String gefuehrt, weil die Projektion aus `order_events.actor`
// kommt.
export const EndReasonActorCountSchema = z
  .object({
    actor: z.string(),
    ended_unpaid: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  })
  .strict();
export type EndReasonActorCount = z.infer<typeof EndReasonActorCountSchema>;
