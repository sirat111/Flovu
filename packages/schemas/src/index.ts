// Zentrale Datenformen (Zod). Eine Definition je Datenform; Typen per z.infer.

export { TenantSchema, type Tenant } from './tenant.js';
export {
  ActorSchema,
  type Actor,
  HistoryActorKindSchema,
  type HistoryActorKind,
  actorKindOf,
} from './actor.js';
export {
  OrderEventTypeSchema,
  type OrderEventType,
  OrderEventInputSchema,
  type OrderEventInput,
  MinimumOrderWaiverSchema,
  type MinimumOrderWaiver,
  ManualTotalSchema,
  type ManualTotal,
  ManualTotalClearedSchema,
  type ManualTotalCleared,
  DeliveryZoneAreaEventPayloadSchema,
  type DeliveryZoneAreaEventPayload,
} from './order-event.js';
export {
  EventDispatchStatusSchema,
  type EventDispatchStatus,
  EventDispatchSchema,
  type EventDispatch,
} from './event-dispatch.js';

// Speisekarte und Preisrechnung
export { NonNegativeCentsSchema, type Cents } from './money.js';
export { UserRoleSchema, type UserRole } from './user-role.js';
export { PinSchema, type Pin } from './pin.js';
export { TaxRateSchema, type TaxRate } from './tax-rate.js';
export { AllergenSchema, type Allergen, AllergensSchema, type Allergens } from './allergen.js';
export {
  MAX_ITEM_NUMBER_LENGTH,
  MenuCategorySchema,
  type MenuCategory,
  MenuItemSchema,
  type MenuItem,
  MenuItemVariantSchema,
  type MenuItemVariant,
  MenuItemIngredientSchema,
  type MenuItemIngredient,
  MenuOptionSchema,
  type MenuOption,
  MenuOptionVariantPriceSchema,
  type MenuOptionVariantPrice,
} from './menu.js';
export {
  MAX_MENU_ITEM_NAME_LENGTH,
  MAX_MENU_VARIANT_NAME_LENGTH,
  MAX_MENU_ITEM_SIZES,
  CreateMenuItemInputSchema,
  type CreateMenuItemInput,
  CreateMenuItemResponseSchema,
  type CreateMenuItemResponse,
  MenuItemCommandResponseSchema,
  type MenuItemCommandResponse,
  MenuItemCreatedPayloadSchema,
  type MenuItemCreatedPayload,
  MenuItemActionInputSchema,
  type MenuItemActionInput,
  SetAvailabilityInputSchema,
  type SetAvailabilityInput,
  UpdateMenuItemInputSchema,
  type UpdateMenuItemInput,
  ChangeMenuItemDetailsInputSchema,
  type ChangeMenuItemDetailsInput,
  ChangeMenuItemLegalInputSchema,
  type ChangeMenuItemLegalInput,
  LegalWarningSchema,
  type LegalWarning,
} from './menu-commands.js';
export {
  MAX_INGREDIENT_NAME_LENGTH,
  MAX_INGREDIENT_CREDIT_CENTS,
  CreateMenuItemIngredientInputSchema,
  type CreateMenuItemIngredientInput,
  UpdateMenuItemIngredientInputSchema,
  type UpdateMenuItemIngredientInput,
  ArchiveMenuItemIngredientInputSchema,
  type ArchiveMenuItemIngredientInput,
  CreateMenuItemIngredientResponseSchema,
  type CreateMenuItemIngredientResponse,
  MenuItemIngredientCommandResponseSchema,
  type MenuItemIngredientCommandResponse,
} from './menu-ingredient-commands.js';
export {
  MAX_MENU_OPTION_NAME_LENGTH,
  MAX_MENU_OPTION_SURCHARGE_CENTS,
  OptionSurchargeSchema,
  type OptionSurcharge,
  OptionSurchargesSchema,
  CreateMenuOptionInputSchema,
  type CreateMenuOptionInput,
  ChangeMenuOptionPricesInputSchema,
  type ChangeMenuOptionPricesInput,
  MenuOptionActionInputSchema,
  type MenuOptionActionInput,
  CreateMenuOptionResponseSchema,
  type CreateMenuOptionResponse,
  MenuOptionCommandResponseSchema,
  type MenuOptionCommandResponse,
  MenuOptionCreatedPayloadSchema,
  type MenuOptionCreatedPayload,
  MenuOptionPricePayloadSchema,
  MenuOptionRefPayloadSchema,
} from './menu-option-commands.js';

// Bestellung und createOrder
export {
  OrderStatusSchema,
  type OrderStatus,
  OPEN_STATES,
  TERMINAL_STATES,
  COMPLETED_STATES,
} from './order-status.js';
export { OrderTypeSchema, type OrderType, ChannelSchema, type Channel } from './order-type.js';
export {
  OrderSchema,
  type Order,
  OrderItemSchema,
  type OrderItem,
  OptionSnapshotSchema,
  RemovalSnapshotSchema,
  type RemovalSnapshot,
  type OptionSnapshot,
  OrderCustomerDetailsSchema,
  type OrderCustomerDetails,
} from './order.js';
export {
  CreateOrderInputSchema,
  type CreateOrderInput,
  type CreateOrderItem,
  CreateOrderErrorSchema,
  type CreateOrderError,
  CreateOrderResultSchema,
  type CreateOrderResult,
  MAX_ORDER_POSITIONS,
  MAX_UNIT_PRICE_CENTS,
  MAX_ORDER_TOTAL_CENTS,
  MAX_POSITION_QUANTITY,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_REMOVALS,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
} from './create-order.js';

// Lieferung: Zonen, Oeffnungszeiten, Lieferadresse
export {
  DeliveryZoneSchema,
  type DeliveryZone,
  DeliveryZoneAreaSchema,
  type DeliveryZoneArea,
  normalizeDistrict,
  MAX_ZONE_NAME_LENGTH,
  MAX_POSTAL_CODE_LENGTH,
  MAX_DISTRICT_LENGTH,
} from './delivery-zone.js';
// Pflege der Lieferzonen und der Abholzeit durch den Inhaber (FA-17, Q47, ADR 0053)
export {
  MAX_ZONE_AMOUNT_CENTS,
  CreateDeliveryZoneInputSchema,
  type CreateDeliveryZoneInput,
  UpdateDeliveryZoneInputSchema,
  type UpdateDeliveryZoneInput,
  ArchiveDeliveryZoneInputSchema,
  type ArchiveDeliveryZoneInput,
  SetPickupTimeInputSchema,
  type SetPickupTimeInput,
  CreateDeliveryZoneBodySchema,
  type CreateDeliveryZoneBody,
  UpdateDeliveryZoneBodySchema,
  type UpdateDeliveryZoneBody,
  EmptyCommandBodySchema,
  SetPickupTimeBodySchema,
  type SetPickupTimeBody,
  CreateDeliveryZoneResponseSchema,
  type CreateDeliveryZoneResponse,
  DeliveryZoneCommandResponseSchema,
  type DeliveryZoneCommandResponse,
  DeliveryZoneNameTakenResponseSchema,
  type DeliveryZoneNameTakenResponse,
  OwnerDeliveryZoneSchema,
  type OwnerDeliveryZone,
  OwnerDeliveryZoneIssueSchema,
  type OwnerDeliveryZoneIssue,
  DeliveryZonesResponseSchema,
  type DeliveryZonesResponse,
} from './delivery-zone-commands.js';
export {
  OPENING_LOOKAHEAD_DAYS,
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
export {
  MAX_OPENING_WINDOWS_PER_DAY,
  MAX_CLOSURE_DAYS,
  MAX_CONFIRMED_ORDERS,
  closureDays,
  ClockInputSchema,
  OpeningWindowInputSchema,
  type OpeningWindowInput,
  SetOpeningDayInputSchema,
  type SetOpeningDayInput,
  AddClosureInputSchema,
  type AddClosureInput,
  RemoveClosureInputSchema,
  type RemoveClosureInput,
  SetOpeningDayBodySchema,
  type SetOpeningDayBody,
  AddClosureBodySchema,
  type AddClosureBody,
  RemoveClosureBodySchema,
  type RemoveClosureBody,
  OpeningCommandResponseSchema,
  type OpeningCommandResponse,
  AddClosureResponseSchema,
  type AddClosureResponse,
  AffectedPreorderSchema,
  type AffectedPreorder,
  PreordersAffectedResponseSchema,
  type PreordersAffectedResponse,
  OpeningWindowProblemSchema,
  type OpeningWindowProblem,
  OpeningWindowIssueSchema,
  type OpeningWindowIssue,
  InvalidWindowsResponseSchema,
  type InvalidWindowsResponse,
  ClosureOverlapResponseSchema,
  type ClosureOverlapResponse,
  OwnerOpeningWindowSchema,
  type OwnerOpeningWindow,
  OwnerOpeningDaySchema,
  type OwnerOpeningDay,
  OwnerClosureSchema,
  type OwnerClosure,
  OpeningHoursResponseSchema,
  type OpeningHoursResponse,
  OpeningHoursChangedPayloadSchema,
  type OpeningHoursChangedPayload,
  ClosureEventPayloadSchema,
  type ClosureEventPayload,
} from './opening-hours-commands.js';
export {
  DeliveryAddressSchema,
  type DeliveryAddress,
  MAX_FLOOR_LENGTH,
  MAX_HOUSE_NUMBER_LENGTH,
  MAX_STREET_LENGTH,
} from './delivery-address.js';
// Gemeinsame Strassenliste (ADR 0029): Zeilenform und die eine Normalisierung fuer Import und Suche
export {
  StreetRowSchema,
  type StreetRow,
  normalizeStreetName,
  NO_CONTROL_OR_FORMAT_CHARS,
  NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS,
  OPENSTREETMAP_ATTRIBUTION,
  normalizePostalCode,
  normalizeLocality,
} from './street.js';
export { parseStreetCsv, streetRowsToCsv } from './street-csv.js';
// Gemeinsame Such-Normalisierung fuer Strassen- und Artikelsuche
export { normalizeSearchText } from './search-normalize.js';

// Zustandsmaschine: Endzustaende, Storno, Pflichtgruende
export {
  EndedUnpaidReasonSchema,
  type EndedUnpaidReason,
  CancelReasonSchema,
  type CancelReason,
  EndedUnpaidReasonCodeSchema,
  type EndedUnpaidReasonCode,
  CancelReasonCodeSchema,
  type CancelReasonCode,
  OrderEndReasonCodeSchema,
  type OrderEndReasonCode,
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
export { IdempotencyKeyReusedSchema, type IdempotencyKeyReused } from './idempotency-key.js';
export { OrderIdSchema } from './order-id.js';
export {
  AcknowledgeOrderInputSchema,
  type AcknowledgeOrderInput,
  AcknowledgeOrderErrorSchema,
  type AcknowledgeOrderError,
  AcknowledgeOrderResultSchema,
  type AcknowledgeOrderResult,
} from './acknowledge-order.js';
export {
  CompleteDeliveryAddressInputSchema,
  type CompleteDeliveryAddressInput,
  CompleteDeliveryAddressErrorSchema,
  type CompleteDeliveryAddressError,
  CompleteDeliveryAddressResultSchema,
  type CompleteDeliveryAddressResult,
} from './complete-delivery-address.js';
export {
  MAX_CONFIRMED_MINUTES,
  ConfirmedMinutesSchema,
  RequestedTimeSchema,
  type RequestedTime,
  RequestedTimeDraftSchema,
  type RequestedTimeDraft,
  RescheduleOrderInputSchema,
  type RescheduleOrderInput,
  RescheduleOrderErrorSchema,
  type RescheduleOrderError,
  RescheduleOrderResultSchema,
  type RescheduleOrderResult,
} from './order-time.js';
export {
  ChangeOrderNoteInputSchema,
  type ChangeOrderNoteInput,
  ChangeOrderNoteErrorSchema,
  type ChangeOrderNoteError,
  ChangeOrderNoteResultSchema,
  type ChangeOrderNoteResult,
} from './change-order-note.js';
export {
  CancelOrderInputSchema,
  type CancelOrderInput,
  CancelOrderErrorSchema,
  type CancelOrderError,
  CancelOrderResultSchema,
  type CancelOrderResult,
} from './cancel-order.js';

// Bestellung aendern und Nachdruck-Entscheidung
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

// Schicht, Kassierung, Abschluss je Mitarbeiter und Tagesabschluss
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
export { BusinessDateSchema, type BusinessDate } from './business-date.js';
export {
  CloseBusinessDayInputSchema,
  type CloseBusinessDayInput,
  CloseBusinessDayErrorSchema,
  type CloseBusinessDayError,
  CloseBusinessDayResultSchema,
  type CloseBusinessDayResult,
} from './close-business-day.js';
export { UnclosedBusinessDaySchema, type UnclosedBusinessDay } from './business-day-reads.js';

// Geraete und Anmelde-Sitzung
export { DeviceKindSchema, type DeviceKind } from './device.js';
export {
  RegisterDeviceInputSchema,
  type RegisterDeviceInput,
  RegisterDeviceErrorSchema,
  type RegisterDeviceError,
  RegisterDeviceResultSchema,
  type RegisterDeviceResult,
  DeviceRegisteredPayloadSchema,
  type DeviceRegisteredPayload,
} from './register-device.js';
export {
  SignInInputSchema,
  type SignInInput,
  SignInReasonSchema,
  type SignInReason,
  SignInResultSchema,
  type SignInResult,
  SignOutResultSchema,
  type SignOutResult,
} from './sign-in.js';
// Einladung des Inhabers, Personen- und Geraeteverwaltung
export { InvitationPurposeSchema, type InvitationPurpose } from './invitation.js';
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
  RedeemInvitationResponseSchema,
  type RedeemInvitationResponse,
} from './redeem-invitation.js';
export {
  CreateStaffUserInputSchema,
  type CreateStaffUserInput,
  CreateStaffUserErrorSchema,
  type CreateStaffUserError,
  CreateStaffUserResultSchema,
  type CreateStaffUserResult,
  StaffCreatedPayloadSchema,
  type StaffCreatedPayload,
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
export {
  StaffPersonSchema,
  type StaffPerson,
  StaffPeopleResponseSchema,
  type StaffPeopleResponse,
  StaffDeviceSchema,
  type StaffDevice,
  StaffDevicesResponseSchema,
  type StaffDevicesResponse,
} from './http/staff-reads.js';

// HTTP-Grenze: Route-Bodies als abgeleitete, engere Projektionen der Kern-Eingaben
export {
  RegisterDeviceBodySchema,
  type RegisterDeviceBody,
  SignInBodySchema,
  type SignInBody,
  CreateOrderBodySchema,
  type CreateOrderBody,
  AdvanceOrderBodySchema,
  type AdvanceOrderBody,
  AcknowledgeOrderBodySchema,
  type AcknowledgeOrderBody,
  CompleteDeliveryAddressBodySchema,
  type CompleteDeliveryAddressBody,
  ChangeOrderNoteBodySchema,
  type ChangeOrderNoteBody,
  RescheduleOrderBodySchema,
  type RescheduleOrderBody,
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
  // Einladung und Inhaber-Verwaltung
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
  // Kartenpflege
  CreateMenuItemBodySchema,
  type CreateMenuItemBody,
  ChangeMenuItemPricesBodySchema,
  type ChangeMenuItemPricesBody,
  ChangeMenuItemDetailsBodySchema,
  type ChangeMenuItemDetailsBody,
  ChangeMenuItemLegalBodySchema,
  type ChangeMenuItemLegalBody,
  SetMenuItemAvailabilityBodySchema,
  type SetMenuItemAvailabilityBody,
  MenuItemActionBodySchema,
  type MenuItemActionBody,
  // Zutatenpflege des Inhabers
  CreateMenuItemIngredientBodySchema,
  type CreateMenuItemIngredientBody,
  UpdateMenuItemIngredientBodySchema,
  type UpdateMenuItemIngredientBody,
  ArchiveMenuItemIngredientBodySchema,
  type ArchiveMenuItemIngredientBody,
  // Extras des Inhabers
  CreateMenuOptionBodySchema,
  type CreateMenuOptionBody,
  ChangeMenuOptionPricesBodySchema,
  type ChangeMenuOptionPricesBody,
  MenuOptionActionBodySchema,
  type MenuOptionActionBody,
  // Suche nach dem Ende der Rufnummer (Seite „Heute")
  PhoneSuffixSchema,
  PhoneSuffixSearchBodySchema,
  type PhoneSuffixSearchBody,
} from './http/route-bodies.js';

// HTTP-Grenze: Antwort 400 (Feldpfade und Codes, nie Werte)
export {
  ValidationIssueSchema,
  type ValidationIssue,
  InvalidInputResponseSchema,
  type InvalidInputResponse,
  ErrorCodeResponseSchema,
  type ErrorCodeResponse,
} from './http/invalid-input.js';

// HTTP-Grenze: Antwort der Erreichbarkeitsprüfung `GET /api/health`
export {
  HealthOkSchema,
  HealthUnavailableSchema,
  HealthResponseSchema,
  type HealthResponse,
} from './http/health.js';

// HTTP-Grenze: Lesesicht der Oberfläche auf die Antwort 201 beim Anlegen
export { CreateOrderReceiptSchema, type CreateOrderReceipt } from './http/create-order-receipt.js';

// HTTP-Grenze: Lesewege der Anmelde-Oberflaeche (Personen je Geraet, „wer ist angemeldet")
export {
  AuthPeopleBodySchema,
  type AuthPeopleBody,
  PersonForDeviceSchema,
  type PersonForDevice,
  AuthPeopleResponseSchema,
  type AuthPeopleResponse,
  SignInResponseSchema,
  type SignInResponse,
  SessionInfoSchema,
  type SessionInfo,
} from './http/session-reads.js';

// HTTP-Grenze: Lesewege der Bestelluebersicht (offen, erledigt heute, Detail)
export {
  OverviewListViewSchema,
  type OverviewListView,
  OrderListViewSchema,
  type OrderListView,
  DoneOrderStatusSchema,
  type DoneOrderStatus,
  OrderListAddressSchema,
  type OrderListAddress,
  OpenOrderListItemSchema,
  type OpenOrderListItem,
  DoneOrderListItemSchema,
  type DoneOrderListItem,
  OrderListProblemSchema,
  type OrderListProblem,
  IncompleteOrderListItemSchema,
  type IncompleteOrderListItem,
  OpenOrdersResponseSchema,
  type OpenOrdersResponse,
  DoneOrdersResponseSchema,
  type DoneOrdersResponse,
  OrderDetailAddressSchema,
  type OrderDetailAddress,
  OrderDetailPositionSchema,
  type OrderDetailPosition,
  OrderDetailCustomerSchema,
  type OrderDetailCustomer,
  OrderDetailDeliverySchema,
  type OrderDetailDelivery,
  OrderDetailManualTotalSchema,
  type OrderDetailManualTotal,
  OrderDetailSchema,
  type OrderDetail,
  OrderTimeOptionSchema,
  type OrderTimeOption,
  OrderTimeOptionsSchema,
  type OrderTimeOptions,
} from './http/order-reads.js';

// HTTP-Grenze und Geraet: Lese-Stand fuer den Internetausfall (ohne Name, Rufnummer und Freitext)
export {
  OUTAGE_SNAPSHOT_VERSION,
  OutagePositionSchema,
  type OutagePosition,
  OutagePositionRowsSchema,
  OutageOrderSchema,
  type OutageOrder,
  OutageOrdersResponseSchema,
  type OutageOrdersResponse,
  OutageSnapshotSchema,
  type OutageSnapshot,
} from './http/outage-snapshot.js';

// HTTP-Grenze: Leseweg der Seite „Heute" (alle Bestellungen des Geschaeftstags)
export {
  DayOrderListItemSchema,
  type DayOrderListItem,
  DayOrdersResponseSchema,
  type DayOrdersResponse,
  PhoneSuffixSearchResponseSchema,
  type PhoneSuffixSearchResponse,
} from './http/day-reads.js';

// HTTP-Grenze: Tageszahlen mit Summe laut Bons (nur Anzeige, ADR 0033) und Öffnungsstand der Inhaber-Übersicht
export {
  DayCountsSchema,
  type DayCounts,
  OpeningNowSchema,
  type OpeningNow,
  UnclosedEarlierSchema,
  type UnclosedEarlier,
  OwnerIncompleteOrderSchema,
  type OwnerIncompleteOrder,
  OwnerIncompleteOrdersSchema,
  type OwnerIncompleteOrders,
  IncompleteSourceNameSchema,
  type IncompleteSourceName,
  DaySummaryResponseSchema,
  type DaySummaryResponse,
} from './http/day-summary.js';

// HTTP-Grenze: Seite Tagesabschluss des Inhabers (ohne Geld, ADR 0033)
export {
  BusinessDayClosingQuerySchema,
  type BusinessDayClosingQuery,
  CLOSING_OPEN_ORDERS_LIMIT,
  ClosingOpenOrderSchema,
  type ClosingOpenOrder,
  ClosingActorSchema,
  type ClosingActor,
  ClosingPersonCountSchema,
  type ClosingPersonCount,
  ClosingClosedSchema,
  type ClosingClosed,
  BusinessDayClosingResponseSchema,
  type BusinessDayClosingResponse,
} from './http/business-day-closing.js';

// Thema des Geräts
export { ThemeChoiceSchema, type ThemeChoice } from './theme.js';

// HTTP-Grenze: Verlauf einer Bestellung (Akteur nur als Art, nur feste Codes aus dem Payload)
export {
  OrderHistoryEventTypeSchema,
  type OrderHistoryEventType,
  HISTORY_EXCLUDED_EVENT_TYPES,
  OrderHistoryEntrySchema,
  type OrderHistoryEntry,
  OrderHistoryResponseSchema,
  type OrderHistoryResponse,
} from './http/history-reads.js';

// HTTP-Grenze: Vorschau einer Bestellung (Rechnung und Urteil, ADR 0040)
export {
  OrderQuoteDraftSchema,
  type OrderQuoteDraft,
  DeliveryTermsErrorSchema,
  type DeliveryTermsError,
  OrderLinesErrorSchema,
  type OrderLinesError,
  OrderPreviewErrorSchema,
  type OrderPreviewError,
  DeliveryTermsSchema,
  type DeliveryTerms,
  AwaitingPlaceSchema,
  type AwaitingPlace,
  isAwaitingPlace,
  QuoteDeliverySchema,
  type QuoteDelivery,
  ItemTotalSchema,
  type ItemTotal,
  QuoteLineSchema,
  type QuoteLine,
  PricedGoodsSchema,
  type PricedGoods,
  RejectedGoodsSchema,
  type RejectedGoods,
  CollectChargeSchema,
  type CollectCharge,
  DeliveryChargeSchema,
  type DeliveryCharge,
  OpeningStateSchema,
  type OpeningState,
  OrderQuoteSchema,
  type OrderQuote,
  PreviewIncompleteReasonSchema,
  type PreviewIncompleteReason,
  OrderPreviewVerdictSchema,
  type OrderPreviewVerdict,
  OrderPreviewResponseSchema,
  type OrderPreviewResponse,
  PreviewManualTotalSchema,
  type PreviewManualTotal,
  OpeningWindowTextSchema,
  type OpeningWindowText,
  RestDayReasonSchema,
  type RestDayReason,
  RequestedTimeStateSchema,
  type RequestedTimeState,
  OrderTimeChoiceSchema,
  type OrderTimeChoice,
} from './http/order-preview.js';
// HTTP-Grenze: Karte zum Bestellen und Artikelsuche der Annahme
export {
  OrderingMenuVariantSchema,
  type OrderingMenuVariant,
  OrderingMenuIngredientSchema,
  type OrderingMenuIngredient,
  OrderingMenuOptionSchema,
  type OrderingMenuOption,
  OrderingMenuItemSchema,
  type OrderingMenuItem,
  OrderingMenuCategorySchema,
  type OrderingMenuCategory,
  IncompleteMenuItemSchema,
  type IncompleteMenuItem,
  incompleteMenuItemKey,
  OrderingMenuSchema,
  type OrderingMenu,
  MaintenanceCategorySchema,
  type MaintenanceCategory,
  ArchivedMenuItemSchema,
  type ArchivedMenuItem,
  RemovedMenuOptionSchema,
  type RemovedMenuOption,
  MaintenanceItemSchema,
  type MaintenanceItem,
  MenuMaintenanceSchema,
  type MenuMaintenance,
  MAX_MENU_QUERY_LENGTH,
  MenuSearchBodySchema,
  type MenuSearchBody,
  MenuItemSuggestionSchema,
  type MenuItemSuggestion,
  MenuSearchResponseSchema,
  type MenuSearchResponse,
} from './http/menu-reads.js';

// HTTP-Grenze: Orte des Liefergebiets und Strassenvorschlaege der Annahme
export {
  DeliveryPlaceSchema,
  type DeliveryPlace,
  MAX_PLACE_DISPLAY_NAME_LENGTH,
  DeliveryPlaceIssueSchema,
  type DeliveryPlaceIssue,
  DeliveryPlacesResponseSchema,
  type DeliveryPlacesResponse,
  MAX_STREET_PREFIX_LENGTH,
  MIN_STREET_PREFIX_LENGTH,
  StreetSearchBodySchema,
  type StreetSearchBody,
  StreetSuggestionSchema,
  type StreetSuggestion,
  StreetSearchResponseSchema,
  type StreetSearchResponse,
} from './http/delivery-reads.js';

// HTTP-Grenze: gemeinsame Bausteine der Lese-Schemas mit Einzelpruefung
export { StoredIdSchema, type FieldIssue, fieldIssuesOf } from './http/read-shared.js';

// Protokoll des Inhabers: Pflege- und Bestell-Ereignisse, Zuordnung Ereignisart → Bereich, Lese-Formen der Payloads,
// Antwort, Lese-Ansicht einer Bestellung
export {
  OwnerLogAreaSchema,
  type OwnerLogArea,
  OwnerLogEventTypeSchema,
  type OwnerLogEventType,
  OWNER_LOG_AREA,
  ownerLogTypesOf,
  OWNER_LOG_PAGE_LIMIT,
  MenuItemRefPayloadSchema,
  MenuItemAvailabilityPayloadSchema,
  MenuItemPricePayloadSchema,
  MenuItemAllergensPayloadSchema,
  MenuItemTaxRatePayloadSchema,
  MenuItemDetailsPayloadSchema,
  MenuIngredientCreatedPayloadSchema,
  MenuIngredientUpdatedPayloadSchema,
  MenuIngredientRefPayloadSchema,
  DeliveryZoneRefPayloadSchema,
  DeliveryZoneUpdatedPayloadSchema,
  PickupTimePayloadSchema,
  StaffRefPayloadSchema,
  DeviceRefPayloadSchema,
  OrderCancelledPayloadSchema,
  OrderEndedUnpaidPayloadSchema,
  OrderAmendedPayloadSchema,
  OwnerLogOrderRefSchema,
  type OwnerLogOrderRef,
  OwnerLogChangeSchema,
  type OwnerLogChange,
  OwnerLogActorSchema,
  type OwnerLogActor,
  OwnerLogCursorSchema,
  type OwnerLogCursor,
  OwnerLogEntrySchema,
  type OwnerLogEntry,
  OwnerLogResponseSchema,
  type OwnerLogResponse,
  OwnerLogQuerySchema,
  type OwnerLogQuery,
  OwnerOrderHistoryEntrySchema,
  isOwnerLogStep,
  type OwnerOrderHistoryEntry,
  OwnerOrderViewSchema,
  type OwnerOrderView,
} from './owner-log.js';
