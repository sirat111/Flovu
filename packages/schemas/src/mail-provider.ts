import { z } from 'zod';

// Anbieter-Port fuer den Versand der Einladung (AP-027, Plan B2; ADR 0026 Teilentscheidung 2, Regel 10).
// Der Versand ist im Piloten MANUELL (kein Mail-Dienst, kein neuer Unterauftragsverarbeiter) — der Port
// erlaubt den spaeteren Wechsel auf einen echten EU-Mail-Dienst als reinen Adaptertausch, ohne die
// Routen umzubauen. Die Pilot-Umsetzung ist ein Null-/Konsolen-Adapter (verschickt nichts); er lebt in
// `apps/api` (Phase 3), nicht hier.
//
// Eine Definition je Datenform: die Eingabe ist ein Zod-Schema, der Typ per z.infer. Die Nutzlast traegt
// NUR IDs und den (bereits erzeugten) Link — KEINE Personendaten (keine E-Mail-Adresse, kein Name) und
// NIE den Token im Klartext als eigenes Feld; der Link ist das Geheimnis und wird nicht geloggt (Regel 8).
export const SendInvitationInputSchema = z
  .object({
    to_user_id: z.uuid(),
    tenant_id: z.uuid(),
    link: z.string().min(1),
  })
  .strict();
export type SendInvitationInput = z.infer<typeof SendInvitationInputSchema>;

// Was der Adapter ueber den Versand meldet: `manual` (Null-Adapter des Piloten — nichts verschickt, der
// Betreiber gibt den Link selbst weiter) oder `sent` (ein echter Dienst hat angenommen). Wirft der Adapter,
// ist das an der Route `failed` — die Einladung ist dann trotzdem ausgestellt und der Token in der Antwort
// (Review AP-027, SFH-S1: Versand und 201 sind entkoppelt, der Token geht nie verloren).
export const SendInvitationOutcomeSchema = z.enum(['manual', 'sent']);
export type SendInvitationOutcome = z.infer<typeof SendInvitationOutcomeSchema>;

// Zustellstatus in der HTTP-Antwort von `POST /invitations`: Adapter-Ergebnis oder `failed`.
export const InvitationDeliverySchema = z.enum([...SendInvitationOutcomeSchema.options, 'failed']);
export type InvitationDelivery = z.infer<typeof InvitationDeliverySchema>;

// Port (Regel 10): ein austauschbarer Anbieter, kein Datentyp. Als Interface geschrieben (wie die
// hereingereichten Ports `Clock`/`IdSource`/`RandomBytes` im Kern) — eine Verhaltensschnittstelle, keine
// Datenform.
export interface MailProvider {
  sendInvitation(input: SendInvitationInput): Promise<SendInvitationOutcome>;
}
