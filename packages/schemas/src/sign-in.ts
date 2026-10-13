import { z } from 'zod';
import { UserRoleSchema } from './user-role.js';

// Eingabe/Ergebnis des Anmelde-Befehls `signIn` (AP-026, Plan B3; FA-19, ADR 0025 Punkt 3/4/5/6).
// Anmelden = Person antippen (`userId`) + PIN am registrierten Geraet (`deviceToken`). Das Geraet muss
// aufgeloest werden UND zum selben Tenant wie `userId` gehoeren (FA-19-T4/T11). `.strict()`: ein
// mitgeschicktes Fremdfeld wird abgelehnt (der Route-Grenzschutz gegen Body-`role`/`actor`, Q40).
export const SignInInputSchema = z
  .object({
    // Klartext-Geraete-Token (der Server loest es tenant-agnostisch zu Tenant+Geraet auf). Reine
    // Laengengrenze (ein 32-Byte-Token ist 43 Zeichen base64url), KEIN Formatzwang — ein Formatfehler
    // duerfte sich nicht anders anfuehlen als ein unbekanntes Token (kein Oracle; Review AP-026 R1, C5).
    deviceToken: z.string().min(1).max(128),
    userId: z.uuid(),
    // Klartext-PIN — NUR hier an der Grenze; nie gespeichert, nie geloggt (FA-19-T9). Laengengrenze
    // gegen Aufblaehung der KDF-Eingabe, kein Formatzwang (s. o.).
    pin: z.string().min(1).max(64),
  })
  .strict();
export type SignInInput = z.infer<typeof SignInInputSchema>;

// Ablehnungsgruende (ADR 0025 Punkt 8): KEIN Unterschied zwischen „Nutzer unbekannt" und „PIN falsch"
// (beide `invalid_credentials`) → keine Existenz-Auskunft; `locked` nach 5 Fehlversuchen (ohne weitere
// PIN-Pruefung); `device_unknown`, wenn das Geraete-Token nicht aufloest oder widerrufen ist (ein
// Geraet eines FREMDEN Tenants sieht genauso aus wie unbekannt).
export const SignInReasonSchema = z.enum(['invalid_credentials', 'locked', 'device_unknown']);
export type SignInReason = z.infer<typeof SignInReasonSchema>;

const SignInOkSchema = z
  .object({
    ok: z.literal(true),
    // Opakes Sitzungs-Token (base64url aus 32 Byte) — nur hier im Klartext, in der DB nur als Hash.
    session_token: z.string().min(1),
    user_id: z.uuid(),
    role: UserRoleSchema,
    // Die (idempotent) eroeffnete offene Schicht der Person (Anmeldung ruft `beginShift`).
    shift_id: z.uuid(),
  })
  .strict();
const SignInErrSchema = z.object({ ok: z.literal(false), reason: SignInReasonSchema }).strict();
export const SignInResultSchema = z.union([SignInOkSchema, SignInErrSchema]);
export type SignInResult = z.infer<typeof SignInResultSchema>;

// Abmelden (AP-026, Plan B3): beendet die Sitzung zum Token mit `end_reason = 'signed_out'`. Ein
// unbekanntes/bereits beendetes Token → `session_unknown` (typisiert, nie geworfen).
export const SignOutReasonSchema = z.enum(['session_unknown']);
export type SignOutReason = z.infer<typeof SignOutReasonSchema>;

const SignOutOkSchema = z.object({ ok: z.literal(true), changed: z.boolean() }).strict();
const SignOutErrSchema = z.object({ ok: z.literal(false), reason: SignOutReasonSchema }).strict();
export const SignOutResultSchema = z.union([SignOutOkSchema, SignOutErrSchema]);
export type SignOutResult = z.infer<typeof SignOutResultSchema>;
