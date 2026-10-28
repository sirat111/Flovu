import { z } from 'zod';

// Antwort 400 der HTTP-Grenze (ADR 0025): Die Prüfung des Bodys nennt je Problem Feldpfad und Zod-Code,
// nie den Wert — nichts aus dem Request gelangt in die Antwort. Lehnt der Kern selbst mit
// `invalid_input` ab (etwa Obergrenze der Summe), fehlen `issues`. Eine Definition für Server und
// Oberfläche.
export const ValidationIssueSchema = z
  .object({
    path: z.string(),
    code: z.string(),
  })
  .strict();
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;

export const InvalidInputResponseSchema = z
  .object({
    error: z.literal('invalid_input'),
    issues: z.array(ValidationIssueSchema).optional(),
  })
  .strict();
export type InvalidInputResponse = z.infer<typeof InvalidInputResponseSchema>;

// Fehlerantwort ohne Einzelheiten (etwa 404 `not_found`, 403 `forbidden_origin`): nur der Code. Weitere
// Felder fallen weg; ohne Code ist es keine Antwort des Servers (etwa ein Proxy).
export const ErrorCodeResponseSchema = z.object({ error: z.string().min(1) });
export type ErrorCodeResponse = z.infer<typeof ErrorCodeResponseSchema>;
