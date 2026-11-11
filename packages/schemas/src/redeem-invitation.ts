import { z } from 'zod';
import { PinSchema } from './pin.js';

// Einloesen einer Inhaber-Einladung (ADR 0026, ADR 0050): Einladung verbrauchen, Geraet des Restaurants
// registrieren und Code setzen. Es entsteht bewusst keine Sitzung.
export const RedeemInvitationInputSchema = z
  .object({
    // Nur Laengengrenze, kein Formatzwang: ein Formatfehler darf sich nicht anders anfuehlen als ein
    // unbekannter Token (kein Orakel).
    token: z.string().min(1).max(128),
    // Hier wird der PIN gesetzt, daher die strenge Form (siehe pin.ts). Klartext nur an der Grenze,
    // nie gespeichert, nie geloggt.
    pin: PinSchema,
    // Etikett fuer das Geraet, ohne Personenbezug.
    deviceLabel: z.string().min(1).max(100).optional(),
  })
  .strict();
export type RedeemInvitationInput = z.infer<typeof RedeemInvitationInputSchema>;

// Bewusst ein einziger Ablehnungsgrund fuer alle Faelle, damit nichts ueber Existenz oder Zustand
// einer Einladung verraten wird (ADR 0026).
export const RedeemInvitationReasonSchema = z.enum(['invitation_invalid']);
export type RedeemInvitationReason = z.infer<typeof RedeemInvitationReasonSchema>;

const RedeemInvitationOkSchema = z
  .object({
    ok: z.literal(true),
    device_id: z.uuid(),
    user_id: z.uuid(),
    // Geraete-Token des neuen Geraets, Klartext nur hier und einmalig; nie gespeichert, nie
    // geloggt. Keine Sitzung: der Inhaber meldet sich danach regulaer per Person und Code an.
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

// 200-Antwort von POST /invitations/redeem, wie sie die Aktivierungsseite liest (ADR 0050).
export const RedeemInvitationResponseSchema = RedeemInvitationOkSchema;
export type RedeemInvitationResponse = z.infer<typeof RedeemInvitationResponseSchema>;
