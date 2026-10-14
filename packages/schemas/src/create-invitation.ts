import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { InvitationPurposeSchema } from './invitation.js';

// Eingabe/Ergebnis des Kern-Befehls `createInvitation` (AP-027, Plan B2; ADR 0026 Teilentscheidung 3).
// Stellt eine einmalige, ablaufende Einladung aus. Bei `owner_setup` OHNE `userId` legt der Befehl den
// Inhaber-`users`-Satz an (role `owner`, `pin_hash` null, `email`, `active`) — nur, wenn der Tenant noch
// keinen aktiven Inhaber hat; bei vorhandenem `userId` bindet er die Einladung an diesen bestehenden
// aktiven Inhaber. `expires_at = now + 7 Tage` (ADR 0026, Sirat). Der
// Token wird GENAU EINMAL im Klartext zurueckgegeben (base64url aus 32 Byte), danach existiert er nur als
// SHA-256-Hash. `.strict()`: ein mitgeschicktes Fremdfeld wird abgelehnt.
export const CreateInvitationInputSchema = z
  .object({
    tenantId: z.uuid(),
    purpose: InvitationPurposeSchema,
    // Vorhandene Person (bei `owner_reset` oder erneuter Einladung). Fehlt sie bei `owner_setup`, legt
    // der Befehl den Inhaber-Satz an.
    userId: z.uuid().optional(),
    // Nur fuer das Anlegen des Inhaber-Satzes (Anzeigename, kein Personendatum in Logs/Ereignissen).
    displayName: z.string().min(1).max(100).optional(),
    // E-Mail des Inhabers (Klasse a) — NUR fuer den spaeteren Versand des Links; nie geloggt, nie im
    // Ereignis-Payload.
    email: z.email().optional(),
    // Audit-Akteur (`created_by` und Ereignis `invitation.created`). Fehlt er (Betreiber-Pfad mit
    // Schluessel, vor jeder Inhaber-Sitzung), schreibt der Kern `system`; aus einer Inhaber-Sitzung kommt
    // `user:<uuid>` — an der Route aus `request.auth`, nie aus dem Body (Q40).
    actor: ActorSchema.optional(),
  })
  .strict();
export type CreateInvitationInput = z.infer<typeof CreateInvitationInputSchema>;

// Erwartbare Fehler (typisiertes Ergebnis, nie geworfen): schemawidrige Eingabe → `invalid_input`;
// ein unbekannter Tenant oder eine genannte `userId`, die in diesem Tenant kein aktiver Inhaber ist →
// `not_found` (RLS: fremd == unbekannt, an der Route 404 ohne Existenz-Auskunft — wie `setStaffPin`/
// `deactivateUser`); `owner_setup` OHNE `userId`, obwohl der Tenant schon einen aktiven Inhaber hat →
// `owner_exists` (Route 409): es gibt genau einen Inhaber je Restaurant (Sirat, 2026-10-13).
export const CreateInvitationErrorSchema = z.enum(['invalid_input', 'not_found', 'owner_exists']);
export type CreateInvitationError = z.infer<typeof CreateInvitationErrorSchema>;

const CreateInvitationOkSchema = z
  .object({
    ok: z.literal(true),
    invitation_id: z.uuid(),
    user_id: z.uuid(),
    // Klartext-Einladungs-Token (base64url aus 32 Byte) — NUR hier, einmalig; nie gespeichert, nie
    // geloggt, nie in einem Ereignis-Payload.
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
