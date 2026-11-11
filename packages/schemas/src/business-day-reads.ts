import { z } from 'zod';
import { BusinessDateSchema } from './business-date.js';

// Ergebnisform der Leseabfrage `listUnclosedBusinessDays`. Ein nicht abgeschlossener Vortag ist nur ein Hinweis,
// der Betrieb laeuft weiter.

export const UnclosedBusinessDaySchema = z.object({ business_date: BusinessDateSchema }).strict();
export type UnclosedBusinessDay = z.infer<typeof UnclosedBusinessDaySchema>;
