import { z } from 'zod';

// Eingaben eines CloudPRNT-Druckers (ADR 0058). Gelesen wird nur, was die Route braucht; weitere Felder des Geraets
// (MAC, eigene Kennung) werden verworfen und nie geloggt. Die Laengengrenzen halten unsinnig grosse Werte an der
// Grenze auf. Den Body der Abfrage liest die Route nicht: Der Status des Druckers wird nicht ausgewertet.

const DEVICE_TEXT_MAX = 200;

// Abholen (GET): der gewuenschte Medientyp; fehlt er, gilt der des Adapters.
export const CloudPrntFetchQuerySchema = z.object({
  type: z.string().max(DEVICE_TEXT_MAX).optional(),
});

// Bestaetigen (DELETE): der Ausgang des Drucks, gelesen vom Adapter. Ein ueberlanger Code wird gekappt statt
// abgelehnt: Entscheidend ist die Zahl am Anfang, und eine Ablehnung liesse einen gedruckten Bon als nicht gedruckt
// zaehlen.
export const CloudPrntConfirmQuerySchema = z.object({
  code: z
    .string()
    .transform((code) => code.slice(0, DEVICE_TEXT_MAX))
    .optional(),
});

// Geraete-ID aus dem Basic-Ausweis; nur eine UUID kann ein Drucker sein.
export const CloudPrntDeviceIdSchema = z.uuid();
