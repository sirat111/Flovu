import { z } from 'zod';

// Anbieter-Port fuer den Versand der Einladung (ADR 0026). Im Piloten wird manuell versandt, ohne
// Mail-Dienst und damit ohne neuen Unterauftragsverarbeiter; der Port macht den spaeteren Wechsel auf
// einen echten Dienst zum reinen Adaptertausch. Der Null-Adapter lebt in `apps/api`.
//
// Die Nutzlast traegt nur IDs und den Link, keine Personendaten und den Token nicht als eigenes Feld.
// Der Link ist das Geheimnis und wird nie geloggt.
export const SendInvitationInputSchema = z
  .object({
    to_user_id: z.uuid(),
    tenant_id: z.uuid(),
    link: z.string().min(1),
  })
  .strict();
export type SendInvitationInput = z.infer<typeof SendInvitationInputSchema>;

// `manual`: nichts verschickt, der Betreiber gibt den Link selbst weiter. Wirft der Adapter, meldet die
// Route `failed`; die Einladung ist trotzdem ausgestellt und der Token steht in der Antwort. Versand und
// Ausstellung sind entkoppelt, damit der Token nie verloren geht.
export const SendInvitationOutcomeSchema = z.enum(['manual', 'sent']);
export type SendInvitationOutcome = z.infer<typeof SendInvitationOutcomeSchema>;

export const InvitationDeliverySchema = z.enum([...SendInvitationOutcomeSchema.options, 'failed']);
export type InvitationDelivery = z.infer<typeof InvitationDeliverySchema>;

// Interface statt Zod-Schema: eine Verhaltensschnittstelle, keine Datenform (wie `Clock`/`IdSource`
// im Kern).
export interface MailProvider {
  sendInvitation(input: SendInvitationInput): Promise<SendInvitationOutcome>;
}
