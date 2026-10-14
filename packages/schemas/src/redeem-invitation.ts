import { z } from 'zod';
import { PinSchema } from './pin.js';

// Eingabe/Ergebnis des Kern-Befehls `redeemInvitation` (AP-027, Plan B2; ADR 0026 Teilentscheidung 4).
// Das Einlösen loest den Token tenant-agnostisch auf und fuehrt dann in EINER Transaktion unter
// `withTenant(tenant der Einladung)` aus: bedingtes `UPDATE … SET used_at` (einmalig), ein Gerät
// `owner_phone` registrieren und den Inhaber-Code (`pin_hash`) setzen. Es meldet NICHT an (keine
// Sitzung). `.strict()`.
export const RedeemInvitationInputSchema = z
  .object({
    // Klartext-Einladungs-Token (der Server loest es ueber den Hash tenant-agnostisch auf). Reine
    // Laengengrenze, KEIN Formatzwang — ein Formatfehler darf sich nicht anders anfuehlen als ein
    // unbekannter Token (kein Oracle; Muster SignIn.deviceToken).
    token: z.string().min(1).max(128),
    // Klartext-PIN des Inhabers, der hier GESETZT wird: 4–6 Ziffern (ADR 0025 Punkt 3). Die Regel gilt
    // nur auf den Setzen-Pfaden; beim Anmelden (`signIn`) bleibt die reine Laengengrenze, damit ein
    // Formatfehler dort kein Oracle ist. NUR hier an der Grenze, nie gespeichert, nie geloggt.
    pin: PinSchema,
    // Optionales Etikett fuer das Inhaber-Handy (kein Personenbezug). Darf fehlen.
    deviceLabel: z.string().min(1).max(100).optional(),
  })
  .strict();
export type RedeemInvitationInput = z.infer<typeof RedeemInvitationInputSchema>;

// Ein EINZIGER Ablehnungsgrund: unbekannt/abgelaufen/verbraucht/ersetzt/Nutzer inaktiv/nicht-owner →
// `invitation_invalid` (keine Existenz-Auskunft, keine Enumeration; ADR 0026 Teilentscheidung 7).
export const RedeemInvitationReasonSchema = z.enum(['invitation_invalid']);
export type RedeemInvitationReason = z.infer<typeof RedeemInvitationReasonSchema>;

const RedeemInvitationOkSchema = z
  .object({
    ok: z.literal(true),
    device_id: z.uuid(),
    user_id: z.uuid(),
    // Klartext-Geraete-Token des neu registrierten Inhaber-Handys (base64url aus 32 Byte) — NUR hier,
    // einmalig; zum Einrichten des Geraets. Nie gespeichert (nur Hash), nie geloggt. (ADR 0026
    // Teilentscheidung 4: „einmalige Klartext-Rueckgabe des Geraete-Tokens".) KEINE Sitzung — der
    // Inhaber meldet sich danach einmal regulaer per Person + Code an.
    device_token: z.string().min(1),
  })
  .strict();
const RedeemInvitationErrSchema = z
  .object({ ok: z.literal(false), reason: RedeemInvitationReasonSchema })
  .strict();
export const RedeemInvitationResultSchema = z.union([
  RedeemInvitationOkSchema,
  RedeemInvitationErrSchema,
]);
export type RedeemInvitationResult = z.infer<typeof RedeemInvitationResultSchema>;
