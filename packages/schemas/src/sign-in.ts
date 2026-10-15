import { z } from 'zod';
import { UserRoleSchema } from './user-role.js';

// Anmelden heisst: Person antippen und PIN am registrierten Geraet eingeben (ADR 0025). Geraet und
// Person muessen zum selben Tenant gehoeren.
export const SignInInputSchema = z
  .object({
    // Nur Laengengrenze, kein Formatzwang: ein Formatfehler darf sich nicht anders anfuehlen als ein
    // unbekanntes Token (kein Orakel).
    deviceToken: z.string().min(1).max(128),
    userId: z.uuid(),
    // Klartext nur hier an der Grenze, nie gespeichert oder geloggt. Die Laengengrenze schuetzt die
    // KDF vor Aufblaehung; kein Formatzwang aus demselben Grund wie oben.
    pin: z.string().min(1).max(64),
  })
  .strict();
export type SignInInput = z.infer<typeof SignInInputSchema>;

// „Person unbekannt" und „PIN falsch" sind bewusst beide `invalid_credentials`, ohne Existenz-Auskunft.
// Ein Geraet eines fremden Tenants sieht aus wie ein unbekanntes (ADR 0025).
export const SignInReasonSchema = z.enum(['invalid_credentials', 'locked', 'device_unknown']);
export type SignInReason = z.infer<typeof SignInReasonSchema>;

const SignInOkSchema = z
  .object({
    ok: z.literal(true),
    // Nur hier im Klartext, in der DB nur als Hash.
    session_token: z.string().min(1),
    user_id: z.uuid(),
    role: UserRoleSchema,
    // Die Anmeldung eroeffnet die Schicht.
    shift_id: z.uuid(),
  })
  .strict();
const SignInErrSchema = z.object({ ok: z.literal(false), reason: SignInReasonSchema }).strict();
export const SignInResultSchema = z.union([SignInOkSchema, SignInErrSchema]);
export type SignInResult = z.infer<typeof SignInResultSchema>;

// Unbekanntes und bereits beendetes Token sehen gleich aus.
const SignOutReasonSchema = z.enum(['session_unknown']);

const SignOutOkSchema = z.object({ ok: z.literal(true), changed: z.boolean() }).strict();
const SignOutErrSchema = z.object({ ok: z.literal(false), reason: SignOutReasonSchema }).strict();
export const SignOutResultSchema = z.union([SignOutOkSchema, SignOutErrSchema]);
export type SignOutResult = z.infer<typeof SignOutResultSchema>;
