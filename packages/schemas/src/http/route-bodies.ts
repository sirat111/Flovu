import { z } from 'zod';
import {
  AdvanceToDeliveredSchema,
  AdvanceToEndedUnpaidSchema,
  AdvanceToHandedOverSchema,
} from '../advance-order.js';
import {
  AmendNoTypeChangeSchema,
  AmendToDeliverySchema,
  AmendToPickupLikeSchema,
} from '../amend-order.js';
import { CancelOrderInputSchema } from '../cancel-order.js';
import { CloseBusinessDayInputSchema } from '../close-business-day.js';
import { ConfirmSettlementInputSchema } from '../confirm-settlement.js';
import { CreateInvitationInputSchema } from '../create-invitation.js';
import {
  CreateOrderDeliveryInputSchema,
  CreateOrderPickupInputSchema,
  CreateOrderTakeawayInputSchema,
} from '../create-order.js';
import { RecordCollectionFieldsSchema } from '../record-collection.js';
import { RedeemInvitationInputSchema } from '../redeem-invitation.js';
import { RegisterDeviceInputSchema } from '../register-device.js';
import { SettleShiftInputSchema } from '../settle-shift.js';
import { BeginShiftInputSchema } from '../shift.js';
import { SignInInputSchema } from '../sign-in.js';
import {
  CreateStaffUserInputSchema,
  DeactivateUserInputSchema,
  RevokeDeviceInputSchema,
  SetStaffPinInputSchema,
} from '../staff-admin.js';

// Route-Body-Schemas der HTTP-Grenze (AP-026, Plan B4/B5; ADR 0025 Punkt 6). Jedes ist eine ENGERE
// Projektion der zugehoerigen Kern-Eingabe — ABGELEITET per `.omit()` aus derselben Definition, nie
// abgeschrieben (eine Definition je Datenform). Entfernt werden genau die Felder, die die Route
// serverseitig aus der Sitzung (`request.auth`) oder dem Pfad setzt: `tenant_id`/`role`/`actor`,
// Personen-IDs wie `collected_by`/`reported_by`/`confirmed_by`/`closed_by`/`user_id` und die Ressourcen-
// ID aus dem Pfad. `.strict()` wird nach dem `.omit()` ausdruecklich erneut gesetzt: ein mitgeschicktes
// `role: "owner"` oder sonstiges Fremdfeld ist `invalid_input` (400), nicht stilles Ignorieren (Q40).
//
// Hinweis zu `.omit()` in Zod 4: auf verfeinerten Objekten (`.refine`) ist es nicht erlaubt. Fuer
// `recordCollection` wird deshalb aus den unverfeinerten FELDERN abgeleitet; die Regel „occurred_at nur
// mit collected_late" prueft der Kern ueber das volle Schema und meldet `invalid_input` → 400, BEVOR
// etwas geschrieben wird.

// POST /devices (owner-Sitzung; AP-027 B5, ADR 0026 Teilentscheidung 6 — loest den Betreiber-Bootstrap
// aus ADR 0025 P9 ab): `tenantId` und `actor` kommen aus der Sitzung, ein `tenant_id` im Body ist ein
// Fremdfeld → 400.
export const RegisterDeviceBodySchema = RegisterDeviceInputSchema.omit({
  tenantId: true,
  actor: true,
}).strict();
export type RegisterDeviceBody = z.infer<typeof RegisterDeviceBodySchema>;

// POST /invitations → createInvitation (AP-027 B4; ADR 0026 Teilentscheidung 2/5/6, Nachtrag N1).
// HTTP-Form snake_case (wie /auth/login); Felder aus der Kern-Eingabe wiederverwendet, `actor` setzt die
// Route. GENAU EINE Projektion: der Betreiber-Schluessel-Weg MIT Pflicht-`tenant_id` (es gibt noch keine
// Sitzung). Die fruehere Sitzungsvariante ohne `tenant_id` ist entfernt (ADR 0026 N1 / security-reviewer
// R2): der Inhaber-Code wird ausschliesslich ueber den Betreiber-Pfad neu gesetzt, nie aus einer
// Inhaber-Sitzung.
export const CreateInvitationOperatorBodySchema = z
  .object({
    tenant_id: CreateInvitationInputSchema.shape.tenantId,
    purpose: CreateInvitationInputSchema.shape.purpose,
    user_id: CreateInvitationInputSchema.shape.userId,
    display_name: CreateInvitationInputSchema.shape.displayName,
    email: CreateInvitationInputSchema.shape.email,
  })
  .strict();
export type CreateInvitationOperatorBody = z.infer<typeof CreateInvitationOperatorBodySchema>;

// POST /invitations/redeem → redeemInvitation (oeffentlich, Token im Body — ADR 0026 Teilentscheidung
// 4/7). Reine Laengengrenzen aus der Kern-Eingabe, kein Formatzwang (kein Oracle).
export const RedeemInvitationBodySchema = z
  .object({
    token: RedeemInvitationInputSchema.shape.token,
    pin: RedeemInvitationInputSchema.shape.pin,
    device_label: RedeemInvitationInputSchema.shape.deviceLabel,
  })
  .strict();
export type RedeemInvitationBody = z.infer<typeof RedeemInvitationBodySchema>;

// Inhaber-Verwaltung (AP-027 B4; ADR 0026 Teilentscheidung 5): `role_of_caller`/`actor` aus der Sitzung,
// die Personen-/Geraete-ID aus dem Pfad.
export const CreateStaffUserBodySchema = CreateStaffUserInputSchema.omit({
  role_of_caller: true,
  actor: true,
}).strict();
export type CreateStaffUserBody = z.infer<typeof CreateStaffUserBodySchema>;

export const SetStaffPinBodySchema = SetStaffPinInputSchema.omit({
  userId: true,
  role_of_caller: true,
  actor: true,
}).strict();
export type SetStaffPinBody = z.infer<typeof SetStaffPinBodySchema>;

export const DeactivateUserBodySchema = DeactivateUserInputSchema.omit({
  userId: true,
  role_of_caller: true,
  actor: true,
}).strict();
export type DeactivateUserBody = z.infer<typeof DeactivateUserBodySchema>;

export const RevokeDeviceBodySchema = RevokeDeviceInputSchema.omit({
  deviceId: true,
  role_of_caller: true,
  actor: true,
}).strict();
export type RevokeDeviceBody = z.infer<typeof RevokeDeviceBodySchema>;

// POST /auth/login: Person antippen + PIN am registrierten Geraet (ADR 0025 Punkt 3).
export const SignInBodySchema = z
  .object({
    device_token: SignInInputSchema.shape.deviceToken,
    user_id: SignInInputSchema.shape.userId,
    pin: SignInInputSchema.shape.pin,
  })
  .strict();
export type SignInBody = z.infer<typeof SignInBodySchema>;

// POST /orders → createOrder (ohne `actor` und ohne `channel`): diese Route IST die manuelle Annahme —
// der Server setzt `channel='manual'` selbst; ein mitgeschicktes `channel` ist ein Fremdfeld → 400
// (Review AP-026 R1, C2). Der Voice-Kanal ruft `createOrder` spaeter ueber seinen eigenen Adapter.
const CREATE_ORDER_OMIT = { actor: true, channel: true } as const;
export const CreateOrderBodySchema = z.discriminatedUnion('order_type', [
  CreateOrderPickupInputSchema.omit(CREATE_ORDER_OMIT).strict(),
  CreateOrderTakeawayInputSchema.omit(CREATE_ORDER_OMIT).strict(),
  CreateOrderDeliveryInputSchema.omit(CREATE_ORDER_OMIT).strict(),
]);
export type CreateOrderBody = z.infer<typeof CreateOrderBodySchema>;

// POST /orders/:id/advance → advanceOrder (order_id im Pfad; ohne role/actor).
const ADVANCE_ORDER_OMIT = { order_id: true, role: true, actor: true } as const;
export const AdvanceOrderBodySchema = z.discriminatedUnion('to', [
  AdvanceToDeliveredSchema.omit(ADVANCE_ORDER_OMIT).strict(),
  AdvanceToHandedOverSchema.omit(ADVANCE_ORDER_OMIT).strict(),
  AdvanceToEndedUnpaidSchema.omit(ADVANCE_ORDER_OMIT).strict(),
]);
export type AdvanceOrderBody = z.infer<typeof AdvanceOrderBodySchema>;

// POST /orders/:id/cancel → cancelOrder (order_id im Pfad; ohne role/actor).
export const CancelOrderBodySchema = CancelOrderInputSchema.omit({
  order_id: true,
  role: true,
  actor: true,
}).strict();
export type CancelOrderBody = z.infer<typeof CancelOrderBodySchema>;

// POST /orders/:id/amend → amendOrder (order_id im Pfad; ohne role/actor).
const AMEND_ORDER_OMIT = { order_id: true, role: true, actor: true } as const;
export const AmendOrderBodySchema = z.union([
  AmendNoTypeChangeSchema.omit(AMEND_ORDER_OMIT).strict(),
  AmendToPickupLikeSchema.omit(AMEND_ORDER_OMIT).strict(),
  AmendToDeliverySchema.omit(AMEND_ORDER_OMIT).strict(),
]);
export type AmendOrderBody = z.infer<typeof AmendOrderBodySchema>;

// POST /orders/:id/collect → recordCollection (order_id im Pfad; collected_by/actor aus der Sitzung).
export const RecordCollectionBodySchema = RecordCollectionFieldsSchema.omit({
  order_id: true,
  collected_by: true,
  actor: true,
}).strict();
export type RecordCollectionBody = z.infer<typeof RecordCollectionBodySchema>;

// POST /shifts → beginShift: user_id/device_id/actor kommen ALLE aus der Sitzung → leer-strict.
export const BeginShiftBodySchema = BeginShiftInputSchema.omit({
  user_id: true,
  device_id: true,
  actor: true,
}).strict();
export type BeginShiftBody = z.infer<typeof BeginShiftBodySchema>;

// POST /shifts/:id/settle → settleShift (shift_id im Pfad; reported_by/actor aus der Sitzung).
export const SettleShiftBodySchema = SettleShiftInputSchema.omit({
  shift_id: true,
  reported_by: true,
  actor: true,
}).strict();
export type SettleShiftBody = z.infer<typeof SettleShiftBodySchema>;

// POST /settlements/:id/confirm → confirmSettlement (settlement_id im Pfad; role/actor/confirmed_by aus
// der Sitzung).
export const ConfirmSettlementBodySchema = ConfirmSettlementInputSchema.omit({
  settlement_id: true,
  role: true,
  actor: true,
  confirmed_by: true,
}).strict();
export type ConfirmSettlementBody = z.infer<typeof ConfirmSettlementBodySchema>;

// POST /business-days/close → closeBusinessDay (role/actor/closed_by aus der Sitzung).
export const CloseBusinessDayBodySchema = CloseBusinessDayInputSchema.omit({
  role: true,
  actor: true,
  closed_by: true,
}).strict();
export type CloseBusinessDayBody = z.infer<typeof CloseBusinessDayBodySchema>;
