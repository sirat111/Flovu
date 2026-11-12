import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { UserRoleSchema } from './user-role.js';

// Der Inhaber ordnet seinem Restaurant einen Drucker zu (ADR 0025): ein Geraet der Art `printer`, das sich nie
// anmeldet. Den Tenant setzt der Aufrufer per `withTenant`. Das Token kommt genau einmal im Klartext zurueck.
export const RegisterPrinterInputSchema = z
  .object({
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
    // Etikett zur Wiedererkennung am Tresen, ohne Personenbezug.
    label: z.string().min(1).max(100).optional(),
  })
  .strict();
export type RegisterPrinterInput = z.infer<typeof RegisterPrinterInputSchema>;

export const RegisterPrinterErrorSchema = z.enum(['forbidden', 'invalid_input']);
export type RegisterPrinterError = z.infer<typeof RegisterPrinterErrorSchema>;

const RegisterPrinterOkSchema = z
  .object({
    ok: z.literal(true),
    device_id: z.uuid(),
    // Klartext nur hier und einmalig; nie gespeichert, nie geloggt.
    token: z.string().min(1),
  })
  .strict();
const RegisterPrinterErrSchema = z
  .object({ ok: z.literal(false), error: RegisterPrinterErrorSchema })
  .strict();
export const RegisterPrinterResultSchema = z.union([
  RegisterPrinterOkSchema,
  RegisterPrinterErrSchema,
]);
export type RegisterPrinterResult = z.infer<typeof RegisterPrinterResultSchema>;
