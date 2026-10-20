import { z } from 'zod';

// Geschaeftstag als ISO-Datum 'YYYY-MM-DD'. `z.iso.date()` prueft nicht nur die Form, sondern auch, dass
// es ein echtes Kalenderdatum ist (kein 2026-13-45) — dieselbe strikte Form wie `orders.business_date`.
export const BusinessDateSchema = z.iso.date();
export type BusinessDate = z.infer<typeof BusinessDateSchema>;
