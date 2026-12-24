import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { InvitationPurposeSchema } from './invitation.js';
import { SendInvitationOutcomeSchema } from './mail-provider.js';

// Einmalige, ablaufende Inhaber-Einladung (ADR 0026). Ohne `userId` legt `owner_setup` den Inhaber an,
// sofern der Tenant noch keinen aktiven hat. Der Token kommt genau einmal im Klartext zurueck und
// existiert danach nur als Hash.
export const CreateInvitationInputSchema = z
  .object({
    tenantId: z.uuid(),
    purpose: InvitationPurposeSchema,
    // Vorhandene Person (bei `owner_reset` oder erneuter Einladung). Fehlt sie bei `owner_setup`, legt
    // der Befehl den Inhaber-Satz an.
    userId: z.uuid().optional(),
    // Nur fuer das Anlegen des Inhaber-Satzes; nie in Logs oder Ereignissen.
    displayName: z.string().min(1).max(100).optional(),
    // Klasse a, nur fuer den Versand des Links; nie geloggt, nie im Ereignis.
    email: z.email().optional(),
    // Fehlt auf dem Betreiber-Pfad vor jeder Inhaber-Sitzung; der Kern schreibt dann `system`. Kommt
    // nie aus dem Body.
    actor: ActorSchema.optional(),
  })
  .strict();
export type CreateInvitationInput = z.infer<typeof CreateInvitationInputSchema>;

// `not_found`: unbekannter Tenant oder `userId` ist hier kein aktiver Inhaber, ohne Existenz-Auskunft.
// `owner_exists`: es gibt genau einen Inhaber je Restaurant.
export const CreateInvitationErrorSchema = z.enum(['invalid_input', 'not_found', 'owner_exists']);
export type CreateInvitationError = z.infer<typeof CreateInvitationErrorSchema>;

const CreateInvitationOkSchema = z
  .object({
    ok: z.literal(true),
    invitation_id: z.uuid(),
    user_id: z.uuid(),
    // Klartext nur hier und einmalig; nie gespeichert, geloggt oder im Ereignis.
    token: z.string().min(1),
  })
  .strict();
const CreateInvitationErrSchema = z
  .object({ ok: z.literal(false), error: CreateInvitationErrorSchema })
  .strict();
export const CreateInvitationResultSchema = z.union([
  CreateInvitationOkSchema,
  CreateInvitationErrSchema,
]);
export type CreateInvitationResult = z.infer<typeof CreateInvitationResultSchema>;

// 201-Antwort von POST /invitations: die Einladung und was aus dem Versand wurde. `failed`: Der Mail-Dienst war nicht
// erreichbar; die Einladung besteht, der Link wird von Hand weitergegeben.
export const CreateInvitationResponseSchema = CreateInvitationOkSchema.extend({
  delivery: z.enum([...SendInvitationOutcomeSchema.options, 'failed']),
}).strict();
export type CreateInvitationResponse = z.infer<typeof CreateInvitationResponseSchema>;
