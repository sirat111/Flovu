import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { DeviceKindSchema } from './device.js';

// Eingabe/Ergebnis des Betreiber-Bootstrap-Befehls `registerDevice` (AP-026, Plan B2; ADR 0025 Punkt
// 2/6, FA-20 Schritt 9). Registriert ein Geraet fuer ein Restaurant und gibt das Geraete-Token GENAU
// EINMAL im Klartext zurueck (zum Einrichten auf dem Geraet); danach existiert es nur noch als
// SHA-256-Hash in `devices.token_hash`. `tenantId` kommt vom Bootstrap-Pfad (nicht aus einem
// ungeprureften Body). `.strict()`.
export const RegisterDeviceInputSchema = z
  .object({
    tenantId: z.uuid(),
    kind: DeviceKindSchema,
    // Optionales Etikett zur Wiedererkennung am Tresen (kein Personenbezug). Darf fehlen.
    label: z.string().min(1).max(100).optional(),
    // Audit-Akteur fuer das Ereignis `device.registered` (AP-027). Fehlt er (Betreiber-Bootstrap ohne
    // Sitzung), schreibt der Kern `system`; aus einer Inhaber-Sitzung kommt `user:<uuid>` — an der
    // Route aus `request.auth`, nie aus dem Body (Q40).
    actor: ActorSchema.optional(),
  })
  .strict();
export type RegisterDeviceInput = z.infer<typeof RegisterDeviceInputSchema>;

// Erwartbarer Fehler: schemawidrige Eingabe → `invalid_input` (typisiertes Ergebnis, nie geworfen).
export const RegisterDeviceErrorSchema = z.enum(['invalid_input']);
export type RegisterDeviceError = z.infer<typeof RegisterDeviceErrorSchema>;

const RegisterDeviceOkSchema = z
  .object({
    ok: z.literal(true),
    device_id: z.uuid(),
    // Klartext-Token (base64url aus 32 Byte, ADR 0025 Punkt 2) — NUR hier, einmalig; nie gespeichert,
    // nie geloggt.
    token: z.string().min(1),
  })
  .strict();
const RegisterDeviceErrSchema = z
  .object({ ok: z.literal(false), error: RegisterDeviceErrorSchema })
  .strict();
export const RegisterDeviceResultSchema = z.union([
  RegisterDeviceOkSchema,
  RegisterDeviceErrSchema,
]);
export type RegisterDeviceResult = z.infer<typeof RegisterDeviceResultSchema>;
