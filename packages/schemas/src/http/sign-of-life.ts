import { z } from 'zod';

// Lebenszeichen des Annahme-Tablets: Es sagt dem Server, dass eine angemeldete Person die Bestellungen gerade sehen
// kann. Bleibt es so lange aus, gilt das Restaurant fuer die Telefon-KI als nicht erreichbar, und sie nimmt nichts an.
export const INTAKE_DEVICE_SILENT_AFTER_MS = 120_000;

// `POST /api/devices/sign-of-life`: ohne Body, Restaurant und Geraet kommen aus der Sitzung.
export const SignOfLifeResponseSchema = z.strictObject({
  // `false`: Dieses Geraet ist kein Annahme-Tablet; sein Zeichen zaehlt nicht, und es braucht keins mehr zu schicken.
  counts: z.boolean(),
});
export type SignOfLifeResponse = z.infer<typeof SignOfLifeResponseSchema>;
