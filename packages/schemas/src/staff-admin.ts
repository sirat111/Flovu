import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { PinSchema } from './pin.js';
import { UserRoleSchema } from './user-role.js';

// Eingaben/Ergebnisse der Inhaber-Verwaltungsbefehle (AP-027, Plan B3; ADR 0026 Teilentscheidung 5).
// Alle laufen als `(tx, input, deps)` unter `withTenant` und tragen einen Rechte-Guard als EINGABE:
// `role_of_caller` muss `owner` sein (sonst `forbidden`, VOR DB-Zugriff — wie `confirmSettlement.role`).
// `actor` ist die Audit-ID fuer das Ereignis. Beides kommt an der Route aus `request.auth`, nie aus dem
// rohen Body (Q40). Ereignisse sind personenfrei (nur IDs + Rolle, nie `display_name`, nie PIN).
// `.strict()` ueberall.

// --- createStaffUser: Mitarbeiter anlegen -----------------------------------------------------------
// Die neue Person ist IMMER `annahme` — es gibt genau einen Inhaber je Restaurant (Sirat, 2026-10-13),
// der nur ueber die Betreiber-Einladung entsteht (`createInvitation`, `owner_setup`). Deshalb traegt die
// Eingabe KEINE `role`; ein mitgeschicktes `role` ist ein Fremdfeld (`.strict()` → `invalid_input`, an der
// Route 400 — Q40-Muster).
export const CreateStaffUserInputSchema = z
  .object({
    displayName: z.string().min(1).max(100),
    // Start-PIN optional, 4–6 Ziffern (ADR 0025 Punkt 3, `PinSchema` — nie gespeichert ausser als Hash,
    // nie geloggt). Fehlt er, wird die Person ohne PIN angelegt.
    pin: PinSchema.optional(),
    // Rechte-Guard (Rolle des Aufrufers) und Audit-Akteur.
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type CreateStaffUserInput = z.infer<typeof CreateStaffUserInputSchema>;

export const CreateStaffUserErrorSchema = z.enum(['forbidden', 'invalid_input']);
export type CreateStaffUserError = z.infer<typeof CreateStaffUserErrorSchema>;

const CreateStaffUserOkSchema = z.object({ ok: z.literal(true), user_id: z.uuid() }).strict();
const CreateStaffUserErrSchema = z
  .object({ ok: z.literal(false), error: CreateStaffUserErrorSchema })
  .strict();
export const CreateStaffUserResultSchema = z.union([
  CreateStaffUserOkSchema,
  CreateStaffUserErrSchema,
]);
export type CreateStaffUserResult = z.infer<typeof CreateStaffUserResultSchema>;

// --- setStaffPin: PIN einer Person neu setzen -------------------------------------------------------
export const SetStaffPinInputSchema = z
  .object({
    userId: z.uuid(),
    // 4–6 Ziffern beim Setzen (ADR 0025 Punkt 3).
    pin: PinSchema,
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type SetStaffPinInput = z.infer<typeof SetStaffPinInputSchema>;

// `not_found`: fremde/unbekannte Person (RLS: fremd == unbekannt). `forbidden` auch, wenn das ZIEL der
// Inhaber ist: der Inhaber-Code wird nur ueber die Betreiber-Einladung `owner_reset` neu gesetzt
// (Sirat, 2026-10-13: ein Inhaber je Restaurant; ADR 0026 Teilentscheidung 3/4).
export const SetStaffPinErrorSchema = z.enum(['forbidden', 'not_found', 'invalid_input']);
export type SetStaffPinError = z.infer<typeof SetStaffPinErrorSchema>;

const SetStaffPinOkSchema = z.object({ ok: z.literal(true), user_id: z.uuid() }).strict();
const SetStaffPinErrSchema = z
  .object({ ok: z.literal(false), error: SetStaffPinErrorSchema })
  .strict();
export const SetStaffPinResultSchema = z.union([SetStaffPinOkSchema, SetStaffPinErrSchema]);
export type SetStaffPinResult = z.infer<typeof SetStaffPinResultSchema>;

// --- deactivateUser: Person deaktivieren (nie loeschen) ---------------------------------------------
export const DeactivateUserInputSchema = z
  .object({
    userId: z.uuid(),
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type DeactivateUserInput = z.infer<typeof DeactivateUserInputSchema>;

// `last_owner`: der Inhaber kann nie deaktiviert werden — er ist immer der letzte, denn es gibt genau einen
// je Restaurant (Sirat, 2026-10-13). Ein Inhaberwechsel ist ein Betreiber-Vorgang (Folge-AP).
export const DeactivateUserErrorSchema = z.enum([
  'forbidden',
  'not_found',
  'last_owner',
  'invalid_input',
]);
export type DeactivateUserError = z.infer<typeof DeactivateUserErrorSchema>;

// `changed:false`, wenn die Person bereits deaktiviert war (doppelte Aktion wirkungslos).
const DeactivateUserOkSchema = z
  .object({ ok: z.literal(true), user_id: z.uuid(), changed: z.boolean() })
  .strict();
const DeactivateUserErrSchema = z
  .object({ ok: z.literal(false), error: DeactivateUserErrorSchema })
  .strict();
export const DeactivateUserResultSchema = z.union([
  DeactivateUserOkSchema,
  DeactivateUserErrSchema,
]);
export type DeactivateUserResult = z.infer<typeof DeactivateUserResultSchema>;

// --- revokeDevice: Gerät widerrufen -----------------------------------------------------------------
export const RevokeDeviceInputSchema = z
  .object({
    deviceId: z.uuid(),
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type RevokeDeviceInput = z.infer<typeof RevokeDeviceInputSchema>;

export const RevokeDeviceErrorSchema = z.enum(['forbidden', 'not_found', 'invalid_input']);
export type RevokeDeviceError = z.infer<typeof RevokeDeviceErrorSchema>;

// `changed:false`, wenn das Gerät bereits widerrufen war (doppelte Aktion wirkungslos).
const RevokeDeviceOkSchema = z
  .object({ ok: z.literal(true), device_id: z.uuid(), changed: z.boolean() })
  .strict();
const RevokeDeviceErrSchema = z
  .object({ ok: z.literal(false), error: RevokeDeviceErrorSchema })
  .strict();
export const RevokeDeviceResultSchema = z.union([RevokeDeviceOkSchema, RevokeDeviceErrSchema]);
export type RevokeDeviceResult = z.infer<typeof RevokeDeviceResultSchema>;
