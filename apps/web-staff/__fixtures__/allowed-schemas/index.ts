// ERLAUBT: eine Oberflaechen-App importiert @fluvo/schemas (Zod-Schemas/Typen). Das ist der einzige
// Repo-Weg, den eine App nehmen darf. Kein Verstoss gegen `app-allowed-deps`.
import { OrderTypeSchema } from '@fluvo/schemas';

export const allowedValue = `web-staff darf das: ${OrderTypeSchema.description ?? 'order-type'}`;
