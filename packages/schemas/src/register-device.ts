import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { DeviceKindSchema } from './device.js';

// Geraeteregistrierung (ADR 0025). Das Token kommt genau einmal im Klartext zurueck und existiert
// danach nur noch als Hash. `tenantId` setzt der Server, nie ein ungepruefter Body.
export const RegisterDeviceInputSchema = z
  .object({
    tenantId: z.uuid(),
    kind: DeviceKindSchema,
    // Etikett zur Wiedererkennung am Tresen, ohne Personenbezug.
    label: z.string().min(1).max(100).optional(),
    // Fehlt beim Betreiber-Bootstrap ohne Sitzung; der Kern schreibt dann `system`.
    actor: ActorSchema.optional(),
  })
  .strict();
export type RegisterDeviceInput = z.infer<typeof RegisterDeviceInputSchema>;

export const RegisterDeviceErrorSchema = z.enum(['invalid_input']);
export type RegisterDeviceError = z.infer<typeof RegisterDeviceErrorSchema>;

const RegisterDeviceOkSchema = z
  .object({
    ok: z.literal(true),
    device_id: z.uuid(),
    // Klartext nur hier und einmalig; nie gespeichert, nie geloggt.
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
