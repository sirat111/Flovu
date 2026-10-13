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
import {
  CreateOrderDeliveryInputSchema,
  CreateOrderPickupInputSchema,
  CreateOrderTakeawayInputSchema,
} from '../create-order.js';
import { RecordCollectionFieldsSchema } from '../record-collection.js';
import { RegisterDeviceInputSchema } from '../register-device.js';
import { SettleShiftInputSchema } from '../settle-shift.js';
import { BeginShiftInputSchema } from '../shift.js';
import { SignInInputSchema } from '../sign-in.js';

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

// POST /devices (Betreiber-Bootstrap, ADR 0025 Punkt 9): HTTP-Form snake_case; `tenant_id` kommt hier
// ausnahmsweise aus dem Body, weil der Bootstrap-Pfad KEINE Sitzung hat — abgesichert ueber den
// Betreiber-Schluessel. Felder aus der Kern-Eingabe wiederverwendet (Form bleibt eine).
export const RegisterDeviceBodySchema = z
  .object({
    tenant_id: RegisterDeviceInputSchema.shape.tenantId,
    kind: RegisterDeviceInputSchema.shape.kind,
    label: RegisterDeviceInputSchema.shape.label,
  })
  .strict();
export type RegisterDeviceBody = z.infer<typeof RegisterDeviceBodySchema>;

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
