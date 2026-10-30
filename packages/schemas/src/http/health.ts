import { z } from 'zod';

// Antwort von `GET /api/health`: `{ ok: true }`, wenn fluvo samt Datenbank antwortet; `{ ok: false }` (mit
// 503), wenn die Datenbank nicht antwortet. Keine weiteren Felder, keine Details zum Fehler.
//
// Als „fluvo erreichbar“ zählt für das Tablet nur `HealthOkSchema`: ein WLAN-Anmeldeportal antwortet oft
// mit 200 und HTML oder anderem JSON. Unbekannte Felder fallen weg.
export const HealthOkSchema = z.object({
  ok: z.literal(true),
});
export const HealthUnavailableSchema = z.object({
  ok: z.literal(false),
});
export const HealthResponseSchema = z.discriminatedUnion('ok', [
  HealthOkSchema,
  HealthUnavailableSchema,
]);
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
