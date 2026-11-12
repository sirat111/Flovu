import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { AnyDeviceKindSchema, DeviceKindSchema } from './device.js';
import { IdempotencyKeySchema } from './idempotency-key.js';

// Geraeteregistrierung (ADR 0025). Das Token kommt genau einmal im Klartext zurueck und existiert
// danach nur noch als Hash. `tenantId` setzt der Server, nie ein ungepruefter Body.
export const RegisterDeviceInputSchema = z
  .object({
    tenantId: z.uuid(),
    kind: DeviceKindSchema,
    // Etikett zur Wiedererkennung am Tresen, ohne Personenbezug.
    label: z.string().min(1).max(100).optional(),
    // An der HTTP-Grenze Pflicht. Eine Wiederholung legt kein zweites Geraet an und gibt den Code nie ein
    // zweites Mal heraus, denn er liegt nur als Hash vor.
    idempotency_key: IdempotencyKeySchema.optional(),
    // Fehlt beim Betreiber-Bootstrap ohne Sitzung; der Kern schreibt dann `system`.
    actor: ActorSchema.optional(),
  })
  .strict();
export type RegisterDeviceInput = z.infer<typeof RegisterDeviceInputSchema>;

// `code_already_issued`: Zu diesem Schluessel gibt es das Geraet schon, sein Code ist nicht mehr abrufbar.
// Nutzlast des Ereignisses `device.registered`: nur ID und Art, nie Name oder Token. Auch ein Drucker wird so
// registriert (`registerPrinter`).
export const DeviceRegisteredPayloadSchema = z.object({
  device_id: z.uuid(),
  kind: AnyDeviceKindSchema,
});
export type DeviceRegisteredPayload = z.infer<typeof DeviceRegisteredPayloadSchema>;

export const RegisterDeviceErrorSchema = z.enum([
  'invalid_input',
  'idempotency_key_reused',
  'code_already_issued',
]);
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
