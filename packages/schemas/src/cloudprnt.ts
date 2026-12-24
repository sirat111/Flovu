import { z } from 'zod';

// Eingaben eines CloudPRNT-Druckers (ADR 0058). Gelesen wird nur, was die Route braucht; weitere Felder des Geraets
// (MAC, eigene Kennung) werden verworfen und nie geloggt. Die Laengengrenzen halten unsinnig grosse Werte an der
// Grenze auf.

const DEVICE_TEXT_MAX = 200;

// Laenger ist kein Statuscode eines Star-Druckers (`410 Out of paper`, auch URL-kodiert).
const POLL_STATUS_MAX = 64;

// Abfrage (POST): aus dem Status des Geraets nur `statusCode`. Locker, damit weitere Felder des Geraets die Abfrage
// nicht scheitern lassen; gelesen wird nur per `safeParse`, ein unlesbarer Body heisst „Zustand unbekannt“.
export const CloudPrntPollBodySchema = z.object({
  statusCode: z.string().max(POLL_STATUS_MAX).optional(),
});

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

// Auftragskennung: die ID des angebotenen Druckauftrags, vom Drucker beim Abholen und Bestaetigen in der Query
// zurueckgegeben. Getrennt von den beiden Schemas darueber gelesen: Ob jedes Geraet sie zurueckgibt, ist nicht sicher,
// und ein unlesbarer Wert darf weder `type` noch `code` verwerfen.
export const CloudPrntJobTokenSchema = z.uuid();
export const CloudPrntJobTokenQuerySchema = z.object({ token: z.unknown().optional() });

// Geraete-ID aus dem Basic-Ausweis; nur eine UUID kann ein Drucker sein.
export const CloudPrntDeviceIdSchema = z.uuid();
