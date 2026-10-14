import { z } from 'zod';

// Geschaeftstag als ISO-Datum 'YYYY-MM-DD'. Geteilt, damit `business_date` ueberall dieselbe strikte
// Form hat statt eines losen `z.string()`.
const BUSINESS_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const BusinessDateSchema = z.string().regex(BUSINESS_DATE_PATTERN);
export type BusinessDate = z.infer<typeof BusinessDateSchema>;
