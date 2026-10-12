import { z } from 'zod';

// Geschaeftstag als ISO-Datum 'YYYY-MM-DD' (K5 `orders.business_date`/`staff_shifts.business_date`/
// `business_day_closings.business_date`). Eine Definition je Datenform — von shift/close-business-day/
// business-day-reads geteilt, damit `business_date` ueberall dieselbe strikte Form hat (nicht `z.string()`).
export const BUSINESS_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const BusinessDateSchema = z.string().regex(BUSINESS_DATE_PATTERN);
export type BusinessDate = z.infer<typeof BusinessDateSchema>;
