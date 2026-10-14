// Zentrale Datenformen (Zod). Eine Definition je Datenform; Typen per z.infer.
export const packageName = '@fluvo/schemas';

export { TenantSchema, type Tenant } from './tenant.js';
export { ActorSchema, type Actor } from './actor.js';
export {
  OrderEventTypeSchema,
  type OrderEventType,
  OrderEventInputSchema,
  type OrderEventInput,
} from './order-event.js';
export {
  EventDispatchStatusSchema,
  type EventDispatchStatus,
  EventDispatchSchema,
  type EventDispatch,
} from './event-dispatch.js';

// AP-018 — Speisekarte und Preisrechnung
export { NonNegativeCentsSchema, type Cents } from './money.js';
export { UserRoleSchema, type UserRole } from './user-role.js';
export { PinSchema, PIN_PATTERN, type Pin } from './pin.js';
export { TaxRateSchema, type TaxRate } from './tax-rate.js';
export { AllergenSchema, type Allergen, AllergensSchema, type Allergens } from './allergen.js';
export {
  MenuSchema,
  type Menu,
  MenuCategorySchema,
  type MenuCategory,
  MenuItemSchema,
  type MenuItem,
  MenuItemVariantSchema,
  type MenuItemVariant,
  MenuOptionSchema,
  type MenuOption,
  MenuOptionVariantPriceSchema,
  type MenuOptionVariantPrice,
} from './menu.js';
export {
  CreateMenuItemInputSchema,
  type CreateMenuItemInput,
  MenuItemActionInputSchema,
  type MenuItemActionInput,
  SetAvailabilityInputSchema,
  type SetAvailabilityInput,
  UpdateMenuItemInputSchema,
  type UpdateMenuItemInput,
} from './menu-commands.js';

// AP-019 — Bestellung und createOrder
export {
  OrderStatusSchema,
  type OrderStatus,
  OPEN_STATES,
  TERMINAL_STATES,
} from './order-status.js';
export { OrderTypeSchema, type OrderType, ChannelSchema, type Channel } from './order-type.js';
export {
  OrderSchema,
  type Order,
  OrderItemSchema,
  type OrderItem,
  OptionSnapshotSchema,
  type OptionSnapshot,
  OrderCustomerDetailsSchema,
  type OrderCustomerDetails,
} from './order.js';
export {
  CreateOrderInputSchema,
  type CreateOrderInput,
  type CreateOrderItem,
  CreateOrderTypeSchema,
  CreateOrderErrorSchema,
  type CreateOrderError,
  type CreateOrderResult,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_QUANTITY,
  MAX_POSITION_OPTIONS,
} from './create-order.js';

// AP-020 — Lieferung: Zonen, Oeffnungszeiten, Lieferadresse
export {
  DeliveryZoneSchema,
  type DeliveryZone,
  DeliveryZoneAreaSchema,
  type DeliveryZoneArea,
} from './delivery-zone.js';
export {
  TIME_OF_DAY_PATTERN,
  TimeOfDaySchema,
  type TimeOfDay,
  WeekdaySchema,
  type Weekday,
  OpeningHoursSchema,
  type OpeningHours,
  ClosureKindSchema,
  type ClosureKind,
  FullDayClosureSchema,
  SpecialHoursClosureSchema,
  ClosureSchema,
  type Closure,
} from './opening-hours.js';
export { DeliveryAddressSchema, type DeliveryAddress } from './delivery-address.js';

// AP-022 — Zustandsmaschine: Endzustaende, Storno, Pflichtgruende
export {
  EndedUnpaidReasonSchema,
  type EndedUnpaidReason,
  CancelReasonSchema,
  type CancelReason,
  EndedUnpaidReasonCodeSchema,
  type EndedUnpaidReasonCode,
  CancelReasonCodeSchema,
  type CancelReasonCode,
  MAX_END_REASON_NOTE_LENGTH,
} from './order-end-reason.js';
export {
  AdvanceOrderInputSchema,
  type AdvanceOrderInput,
  AdvanceOrderErrorSchema,
  type AdvanceOrderError,
  AdvanceOrderResultSchema,
  type AdvanceOrderResult,
} from './advance-order.js';
export {
  CancelOrderInputSchema,
  type CancelOrderInput,
  CancelOrderErrorSchema,
  type CancelOrderError,
  CancelOrderResultSchema,
  type CancelOrderResult,
} from './cancel-order.js';

// AP-023 — Bestellung aendern (Fassungen, Bestellartwechsel) und Nachdruck-Entscheidung
export {
  AmendOrderInputSchema,
  type AmendOrderInput,
  AmendOrderErrorSchema,
  type AmendOrderError,
  AmendOrderWarningSchema,
  type AmendOrderWarning,
  AmendOrderResultSchema,
  type AmendOrderResult,
} from './amend-order.js';
export {
  ReprintDecisionInputSchema,
  type ReprintDecisionInput,
  ReprintDecisionSchema,
  type ReprintDecision,
  ReprintDecisionErrorSchema,
  type ReprintDecisionError,
  ReprintDecisionResultSchema,
  type ReprintDecisionResult,
} from './reprint-decision.js';

// AP-024 — Abschluss je Mitarbeiter und Tagesabschluss (Tresen)
export {
  ShiftStatusSchema,
  type ShiftStatus,
  BeginShiftInputSchema,
  type BeginShiftInput,
  BeginShiftErrorSchema,
  type BeginShiftError,
  BeginShiftResultSchema,
  type BeginShiftResult,
} from './shift.js';
export {
  RecordCollectionInputSchema,
  type RecordCollectionInput,
  RecordCollectionErrorSchema,
  type RecordCollectionError,
  RecordCollectionResultSchema,
  type RecordCollectionResult,
} from './record-collection.js';
export {
  MAX_SETTLEMENT_COMMENT_LENGTH,
  SettleShiftInputSchema,
  type SettleShiftInput,
  SettleShiftErrorSchema,
  type SettleShiftError,
  SettleShiftResultSchema,
  type SettleShiftResult,
} from './settle-shift.js';
export {
  ConfirmSettlementInputSchema,
  type ConfirmSettlementInput,
  ConfirmSettlementErrorSchema,
  type ConfirmSettlementError,
  ConfirmSettlementResultSchema,
  type ConfirmSettlementResult,
} from './confirm-settlement.js';
export { BUSINESS_DATE_PATTERN, BusinessDateSchema, type BusinessDate } from './business-date.js';
export {
  CloseBusinessDayInputSchema,
  type CloseBusinessDayInput,
  CloseBusinessDayErrorSchema,
  type CloseBusinessDayError,
  CloseBusinessDayResultSchema,
  type CloseBusinessDayResult,
} from './close-business-day.js';
export {
  UnclosedBusinessDaySchema,
  type UnclosedBusinessDay,
  EndReasonActorCountSchema,
  type EndReasonActorCount,
} from './business-day-reads.js';

// AP-026 — HTTP-Grenze: Geraete, Nutzer, Anmelde-Sitzung (B1–B3)
export { DeviceKindSchema, type DeviceKind } from './device.js';
export { UserSchema, type User } from './user.js';
export {
  AuthSessionEndReasonSchema,
  type AuthSessionEndReason,
  AuthAttemptSubjectKindSchema,
  type AuthAttemptSubjectKind,
} from './auth-session.js';
export {
  RegisterDeviceInputSchema,
  type RegisterDeviceInput,
  RegisterDeviceErrorSchema,
  type RegisterDeviceError,
  RegisterDeviceResultSchema,
  type RegisterDeviceResult,
} from './register-device.js';
export {
  SignInInputSchema,
  type SignInInput,
  SignInReasonSchema,
  type SignInReason,
  SignInResultSchema,
  type SignInResult,
  SignOutReasonSchema,
  type SignOutReason,
  SignOutResultSchema,
  type SignOutResult,
} from './sign-in.js';
// AP-027 — Inhaber-Zugang per Einladung und regulaere Geraete-/Personenverwaltung (B1–B3)
export {
  InvitationPurposeSchema,
  type InvitationPurpose,
  InvitationSchema,
  type Invitation,
} from './invitation.js';
export {
  SendInvitationInputSchema,
  type SendInvitationInput,
  SendInvitationOutcomeSchema,
  type SendInvitationOutcome,
  InvitationDeliverySchema,
  type InvitationDelivery,
  type MailProvider,
} from './mail-provider.js';
export {
  CreateInvitationInputSchema,
  type CreateInvitationInput,
  CreateInvitationErrorSchema,
  type CreateInvitationError,
  CreateInvitationResultSchema,
  type CreateInvitationResult,
} from './create-invitation.js';
export {
  RedeemInvitationInputSchema,
  type RedeemInvitationInput,
  RedeemInvitationReasonSchema,
  type RedeemInvitationReason,
  RedeemInvitationResultSchema,
  type RedeemInvitationResult,
} from './redeem-invitation.js';
export {
  CreateStaffUserInputSchema,
  type CreateStaffUserInput,
  CreateStaffUserErrorSchema,
  type CreateStaffUserError,
  CreateStaffUserResultSchema,
  type CreateStaffUserResult,
  SetStaffPinInputSchema,
  type SetStaffPinInput,
  SetStaffPinErrorSchema,
  type SetStaffPinError,
  SetStaffPinResultSchema,
  type SetStaffPinResult,
  DeactivateUserInputSchema,
  type DeactivateUserInput,
  DeactivateUserErrorSchema,
  type DeactivateUserError,
  DeactivateUserResultSchema,
  type DeactivateUserResult,
  RevokeDeviceInputSchema,
  type RevokeDeviceInput,
  RevokeDeviceErrorSchema,
  type RevokeDeviceError,
  RevokeDeviceResultSchema,
  type RevokeDeviceResult,
} from './staff-admin.js';

// AP-026 — HTTP-Grenze: Route-Body-Schemas als abgeleitete, engere Projektionen der Kern-Eingaben (B4/B5)
export {
  RegisterDeviceBodySchema,
  type RegisterDeviceBody,
  SignInBodySchema,
  type SignInBody,
  CreateOrderBodySchema,
  type CreateOrderBody,
  AdvanceOrderBodySchema,
  type AdvanceOrderBody,
  CancelOrderBodySchema,
  type CancelOrderBody,
  AmendOrderBodySchema,
  type AmendOrderBody,
  RecordCollectionBodySchema,
  type RecordCollectionBody,
  BeginShiftBodySchema,
  type BeginShiftBody,
  SettleShiftBodySchema,
  type SettleShiftBody,
  ConfirmSettlementBodySchema,
  type ConfirmSettlementBody,
  CloseBusinessDayBodySchema,
  type CloseBusinessDayBody,
  // AP-027 B4/B5 — Einladung und Inhaber-Verwaltung
  CreateInvitationOperatorBodySchema,
  type CreateInvitationOperatorBody,
  RedeemInvitationBodySchema,
  type RedeemInvitationBody,
  CreateStaffUserBodySchema,
  type CreateStaffUserBody,
  SetStaffPinBodySchema,
  type SetStaffPinBody,
  DeactivateUserBodySchema,
  type DeactivateUserBody,
  RevokeDeviceBodySchema,
  type RevokeDeviceBody,
} from './http/route-bodies.js';
