import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { PinSchema } from './pin.js';
import { UserRoleSchema } from './user-role.js';

// Inhaber-Verwaltung (ADR 0026). `role_of_caller` ist ein Rechte-Guard als Eingabe, `actor` die
// Audit-ID; beides setzt die Route aus der Sitzung, nie aus dem rohen Body.

// --- createStaffUser: Mitarbeiter anlegen -----------------------------------------------------------
// Keine `role` in der Eingabe: die neue Person ist immer `annahme`, denn der eine Inhaber je Restaurant
// entsteht nur ueber die Betreiber-Einladung. Ein mitgeschicktes `role` ist ein Fremdfeld.
export const CreateStaffUserInputSchema = z
  .object({
    displayName: z.string().min(1).max(100),
    // Optional: ohne Start-PIN wird die Person ohne PIN angelegt.
    pin: PinSchema.optional(),
    // Gleicher Schluessel mit gleichem Namen ist dieselbe Person; an der HTTP-Grenze Pflicht.
    idempotency_key: IdempotencyKeySchema.optional(),
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type CreateStaffUserInput = z.infer<typeof CreateStaffUserInputSchema>;

export const CreateStaffUserErrorSchema = z.enum([
  'forbidden',
  'invalid_input',
  'idempotency_key_reused',
]);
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

// Nutzlast des Ereignisses `staff.created`: nur IDs und Rolle, nie Name oder PIN. Gelesen, um eine Wiederholung zu
// erkennen.
export const StaffCreatedPayloadSchema = z.object({ user_id: z.uuid(), role: UserRoleSchema });
export type StaffCreatedPayload = z.infer<typeof StaffCreatedPayloadSchema>;

// --- setStaffPin: PIN einer Person neu setzen -------------------------------------------------------
export const SetStaffPinInputSchema = z
  .object({
    userId: z.uuid(),
    pin: PinSchema,
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type SetStaffPinInput = z.infer<typeof SetStaffPinInputSchema>;

// `forbidden` auch, wenn das Ziel der Inhaber ist: dessen Code wird nur ueber die Betreiber-Einladung
// `owner_reset` neu gesetzt (ADR 0026).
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

// `last_owner`: der Inhaber kann nie deaktiviert werden, denn es gibt genau einen je Restaurant. Ein
// Inhaberwechsel ist ein Betreiber-Vorgang.
export const DeactivateUserErrorSchema = z.enum([
  'forbidden',
  'not_found',
  'last_owner',
  'invalid_input',
]);
export type DeactivateUserError = z.infer<typeof DeactivateUserErrorSchema>;

// `changed:false`, wenn die Person bereits deaktiviert war.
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
    // Das Geraet der fragenden Sitzung: Es zu sperren hiesse, sich selbst auszusperren.
    session_device_id: z.uuid(),
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
  })
  .strict();
export type RevokeDeviceInput = z.infer<typeof RevokeDeviceInputSchema>;

// `own_device`: das Geraet der eigenen Sitzung.
export const RevokeDeviceErrorSchema = z.enum([
  'forbidden',
  'not_found',
  'invalid_input',
  'own_device',
]);
export type RevokeDeviceError = z.infer<typeof RevokeDeviceErrorSchema>;

// `changed:false`, wenn das Gerät bereits widerrufen war.
const RevokeDeviceOkSchema = z
  .object({ ok: z.literal(true), device_id: z.uuid(), changed: z.boolean() })
  .strict();
const RevokeDeviceErrSchema = z
  .object({ ok: z.literal(false), error: RevokeDeviceErrorSchema })
  .strict();
export const RevokeDeviceResultSchema = z.union([RevokeDeviceOkSchema, RevokeDeviceErrSchema]);
export type RevokeDeviceResult = z.infer<typeof RevokeDeviceResultSchema>;
