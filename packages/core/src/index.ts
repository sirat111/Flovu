// Fachkern von fluvo. Reine Rechenkerne (DB-frei) und orchestrierende Kern-Befehle (mit
// hereingereichtem tx/Uhr/ID-Erzeuger, ADR 0020).

// Preise, Kartenrechte, Varianten
export {
  priceLine,
  includedTax,
  priceGoods,
  type PriceLineInput,
  type GoodsTotal,
} from './price.js';
export {
  assertMenuEditRole,
  type MenuEditAction,
  type MenuEditPermission,
} from './menu-edit-role.js';
export { resolveItemVariants, type VariantDraft, type ResolveVariantsInput } from './variants.js';
export { planMenuImport, type MenuImportPlanResult } from './plan-menu-import.js';
export { planTenantImport, type TenantImportPlanResult } from './plan-tenant-import.js';
export {
  planDeliveryZonesImport,
  type DeliveryZonesImportPlanResult,
} from './plan-delivery-zones-import.js';
export {
  planOpeningHoursImport,
  type OpeningHoursImportPlanResult,
} from './plan-opening-hours-import.js';
export {
  importMenu,
  menuIsEmpty,
  type ImportMenuOptions,
  type ImportMenuResult,
  type ImportStepError,
} from './import-menu.js';
export {
  importDeliverySetup,
  type DeliverySetupImportPlan,
  type DeliverySetupSource,
  type ImportDeliverySetupOptions,
  type ImportDeliverySetupResult,
  type ImportDeliverySetupStepError,
} from './import-delivery-setup.js';

// Kartenpflege
export {
  createMenuItem,
  type CreateMenuItemResult,
  archiveMenuItem,
  restoreMenuItem,
  setMenuItemAvailability,
  updateMenuItem,
  listMenuForOrdering,
  readMenuMaintenance,
  type MenuMaintenanceOptions,
  type MenuItemCommandResult,
  type RestoreMenuItemResult,
  type OrderableMenuItem,
} from './menu-item-commands.js';
export {
  changeMenuItemDetails,
  changeMenuItemLegal,
  type ChangeMenuItemDetailsResult,
  type ChangeMenuItemLegalResult,
} from './menu-item-details.js';
export {
  createMenuItemIngredient,
  updateMenuItemIngredient,
  archiveMenuItemIngredient,
  type CreateMenuItemIngredientResult,
  type MenuItemIngredientCommandResult,
} from './menu-ingredient-commands.js';
export {
  createMenuOption,
  changeMenuOptionPrices,
  archiveMenuOption,
  restoreMenuOption,
  type CreateMenuOptionResult,
  type MenuOptionCommandResult,
  type RestoreMenuOptionResult,
} from './menu-option-commands.js';
export {
  createMenuCategory,
  renameMenuCategory,
  moveMenuCategory,
  removeMenuCategory,
  type CreateMenuCategoryResult,
  type MenuCategoryCommandResult,
} from './menu-category-commands.js';
export {
  createCategorySize,
  renameCategorySize,
  moveCategorySize,
  removeCategorySize,
  setMenuItemSizePrice,
  removeMenuItemSizePrice,
  type CreateCategorySizeResult,
  type CategorySizeCommandResult,
  type SetMenuItemSizePriceResult,
  type RemoveMenuItemSizePriceResult,
  setMenuItemSinglePrice,
  assignMenuItemPriceSize,
  type SetMenuItemSinglePriceResult,
  type AssignMenuItemPriceSizeResult,
} from './menu-size-commands.js';
// Tagespreis-Angebote pflegen (ADR 0065)
export {
  createOffer,
  setOfferActive,
  archiveOffer,
  type CreateOfferResult,
  type SetOfferActiveResult,
  type ArchiveOfferResult,
} from './offer-commands.js';
export { updateOffer, type UpdateOfferResult } from './update-offer.js';
export { readOwnerOffers } from './offer-owner-reads.js';
// Kombi-Angebote pflegen und fuer die Rechnung lesen (ADR 0065, Nachtrag 2026-11-19)
export { createComboOffer, type CreateComboOfferResult } from './combo-commands.js';
export { updateComboOffer, type UpdateComboOfferResult } from './update-combo-offer.js';
export type { ComboComponentRejection, ComboOfferRejection } from './combo-maintenance-rule.js';
export { readComboOffers } from './combo-reads.js';
export {
  saveConversationQuote,
  type ConversationDraft,
  type ConversationQuote,
  type SaveConversationQuoteInput,
} from './combo-quote.js';
export { readOwnerCombos } from './combo-owner-reads.js';
export { readSelectionToppings, type SelectionToppingsResult } from './combo-selection-toppings.js';
// Feiertage fuer Angebote pflegen (ADR 0065, Variante B)
export {
  addOfferHoliday,
  removeOfferHoliday,
  type AddOfferHolidayResult,
  type RemoveOfferHolidayResult,
} from './offer-holidays.js';
// Derselbe Idempotenz-Schluessel gleichzeitig in zwei Anfragen; die HTTP-Schicht meldet ihn als Konflikt.
export { ConcurrentKeyUseError } from './concurrent-key-use.js';
export {
  createMenuChoiceGroup,
  renameMenuChoiceGroup,
  archiveMenuChoiceGroup,
  createMenuChoice,
  updateMenuChoice,
  archiveMenuChoice,
  copyMenuChoiceGroups,
  type CreateMenuChoiceGroupResult,
  type CreateMenuChoiceResult,
  type MenuChoiceCommandResult,
  type ArchiveMenuChoiceResult,
  type CopyMenuChoiceGroupsResult,
} from './menu-choice-commands.js';

// Hereingereichte Abhaengigkeiten der Kern-Befehle (Uhr, ID-Erzeuger, Zufall)
export type { Clock, IdSource, RandomBytes } from './deps.js';

// Ereignis-Weg zu den Modulen (ADR 0056): Anmeldung der Handler, Entitlement und Verteiler
export {
  createEventRegistry,
  type EventHandler,
  type EventRegistry,
  type EventSelector,
  type ModuleContext,
  type ModuleTimer,
  type RegisteredHandler,
  type RegisteredModule,
  type RegisteredTimer,
  type TenantScope,
  type TimerLogInput,
  type TimerNoticeInput,
  type TimerTenantResult,
} from './event-registry.js';
export {
  runTimerPass,
  tenantScope,
  type TimerFailure,
  type TimerLog,
  type TimerNotice,
  type TimerPassDeps,
  type TimerPassSummary,
  type TimerRun,
} from './timer-pass.js';
export { hasEntitlement } from './entitlement.js';
export {
  DispatchPassError,
  runDispatchPass,
  type DispatchPassDeps,
  type DispatchPassSummary,
  type TenantPassFailure,
} from './dispatch-pass.js';
export {
  DISPATCH_MAX_ATTEMPTS,
  DISPATCH_RETRY_BASE_DELAY_MS,
  DISPATCH_RETRY_MAX_DELAY_MS,
  dispatchRetryDelayMs,
  type DispatchDeliveryFailure,
} from './dispatch-bookkeeping.js';
export { classifyHandlerError, type HandlerErrorClass } from './dispatch-failure-class.js';
export { requeueFailedDispatch } from './requeue-failed-dispatch.js';
export type { DispatchedEvent } from '@fluvo/schemas';

// Bestellung: reine Logik
export {
  businessDateFor,
  businessDayBoundsForDate,
  businessDayBoundsUtc,
  shiftBusinessDate,
} from './business-date.js';
export { expectsContactName, tenantExpectsContactName } from './contact-name-rule.js';
export {
  freezeOrderLines,
  exceedsOrderLimits,
  itemTotalsOf,
  type OrderLineInput,
  type OrderLineOption,
  type OrderLineRemoval,
  type OrderLineOffer,
  type FrozenOrderLine,
  type FrozenOrder,
} from './order-pricing.js';

// Lieferung: reine Logik
export {
  resolveDeliveryZone,
  type ZoneLookupAddress,
  type ZoneCandidate,
  type ZoneResolution,
} from './zone-assignment.js';
export {
  isOpenAt,
  nextOpeningAt,
  windowCarrying,
  openingWindowsOn,
  type OpeningWindow,
  type DatedClosure,
} from './opening-hours-rule.js';
export {
  businessClockInstant,
  clockIn,
  dueAtOf,
  isOnRaster,
  rasterOf,
  rasterValues,
  requestedInstantOf,
  requestedScheduleOf,
  requestedTimeStateOf,
  type RequestedSchedule,
  type TimeRaster,
  type TimeRasterSettings,
} from './order-time.js';
export { resolveOpeningState, type OpeningState } from './opening-state.js';
// Strassenvorschlaege aus der gemeinsamen Liste, begrenzt auf das eigene Liefergebiet (ADR 0029)
export { findStreetSuggestions, postalCodesWithoutZone } from './street-suggestions.js';
// Orte des Liefergebiets und Strassenvorschlaege mit Ort fuer die Annahme
export {
  listDeliveryPlaces,
  suggestDeliveryStreets,
  placeForStreet,
  type PlaceIssue,
  type PlaceNote,
  type ListDeliveryPlacesOptions,
  type SuggestDeliveryStreetsOptions,
} from './delivery-places.js';
// Pflege der Lieferzonen und der Abholzeit durch den Inhaber (FA-17, Q47, ADR 0053)
export {
  createDeliveryZone,
  updateDeliveryZone,
  archiveDeliveryZone,
  setPickupTime,
  type CreateDeliveryZoneResult,
  type UpdateDeliveryZoneResult,
  type DeliveryZoneCommandResult,
  type SetPickupTimeResult,
} from './delivery-zone-commands.js';
export { readDeliveryZones, type ReadDeliveryZonesOptions } from './delivery-zone-reads.js';
// Profil des Restaurants: Name, Zeitzone, Adresse und Telefon (Bon-Fuss)
export {
  findTenantIdentity,
  readTenantProfile,
  setTenantContact,
  type SetTenantContactResult,
} from './tenant-profile.js';
// Testmarke des Restaurants der Sitzung
export { tenantIsTest } from './tenant-test-mark.js';
// Pflege der Oeffnungszeiten und der datierten Ausnahmen (FA-18, Q47)
export {
  openingWindowIssues,
  specialHoursIssue,
  preordersClosedBy,
  type OpeningRulesSnapshot,
} from './opening-hours-maintenance-rule.js';
export {
  setOpeningDay,
  addClosure,
  removeClosure,
  type SetOpeningDayResult,
  type AddClosureResult,
  type RemoveClosureResult,
} from './opening-hours-commands.js';
export { readOpeningHours } from './opening-hours-reads.js';
// Artikelsuche fuer die Annahme per Nummer oder Name
export { findMenuItemSuggestions } from './menu-item-suggestions.js';
// Karte zum Bestellen fuer die Annahme
export {
  readOrderingMenu,
  searchOrderingMenu,
  type MenuIssue,
  type ReadOrderingMenuOptions,
} from './ordering-menu.js';
// Oeffentliche Karte fuer die Website (ADR 0078)
export { readPublicMenu, type ReadPublicMenuOptions } from './public-menu.js';
// Namensliste der Karte: nur Namen, als Hörhilfe und zum Messen (ADR 0068)
export { collectMenuNames, importPlanMenuNames, readMenuNames } from './menu-names.js';
export { applyDeliveryFee, meetsMinimumOrder } from './order-pricing.js';

// Der eine Eingang fuer Bestellungen
export { createOrder } from './create-order.js';
// Eingangsschicht der Website: Grenzen und Tablet pruefen, dann ueber denselben Weg anlegen (ADR 0081)
export { createWebsiteOrder } from './website-order.js';
export { previewWebsiteOrder } from './website-preview.js';
export {
  readWebsiteOrderLimits,
  setWebsiteOrderLimits,
  type SetWebsiteOrderLimitsResult,
} from './website-order-limits.js';
// Angebot mit Nummer: ablegen, daraus anlegen, verwerfen und aufraeumen (ADR 0070)
export {
  saveOrderQuote,
  createOrderFromQuote,
  orderForQuote,
  readQuoteDraft,
  readQuotedTerms,
  discardConversationQuotes,
  countValidConversationQuotes,
  supersedeConversationQuotes,
  deleteExpiredOrderQuotes,
} from './saved-quotes.js';
export {
  runOrderQuoteCleanup,
  OrderQuoteCleanupError,
  type OrderQuoteCleanupDeps,
  type OrderQuoteCleanupSummary,
  type OrderQuoteCleanupTenantFailure,
} from './order-quote-cleanup.js';
// Die eine Rechnung einer Bestellung (lesend) und das Urteil darueber
export {
  quoteOrder,
  createOrderVerdict,
  type OrderQuote,
  type OrderQuoteDraft,
  type QuoteDelivery,
  type PricedGoods,
  type RejectedGoods,
  type CollectCharge,
  type DeliveryCharge,
  type CreateOrderVerdict,
  type CreateOrderVerdictError,
  type VerdictOrder,
} from './order-quote.js';
// Vorschau fuer die Annahme: Rechnung und Urteil, nur lesend
export { previewOrder, type OrderPreview, type PreviewOptions } from './preview-order.js';
export { previewAmendment, type AmendmentPreview } from './preview-amendment.js';
export {
  type DeliveryTerms,
  type DeliveryTermsError,
  type DeliveryTermsResult,
} from './delivery-terms.js';
export { type OrderLinesError, type OrderLinesResult } from './order-lines.js';

// Zustandsmaschine
export { canTransition, type TransitionCheck } from './order-transitions.js';
export { mayCancel, type CancelRight, type CancelRightInput } from './cancel-right.js';
export { checkEndReason, type EndReasonCheck, type EndReasonInput } from './end-reason-rule.js';
export { advanceOrder } from './advance-order.js';
export { acknowledgeOrder } from './acknowledge-order.js';
export {
  countExpiredUnacknowledgedOrders,
  listDueUnacknowledgedOrders,
  listRecordedUnacknowledgedPrints,
  recordUnacknowledgedPrint,
  UNACKNOWLEDGED_PRINT_AFTER_MS,
  UNACKNOWLEDGED_PRINT_MAX_AGE_MS,
} from './record-unacknowledged-print.js';
export { completeDeliveryAddress } from './complete-delivery-address.js';
export { changeOrderNote } from './change-order-note.js';
export { rescheduleOrder } from './reschedule-order.js';
export { readOrderTimeOptions, type OrderTimeOptionsResult } from './order-time-reads.js';
export { cancelOrder } from './cancel-order.js';

// Bestellung aendern und Nachdruck-Entscheidung
export { mayAmend, type AmendRight, type AmendRightInput } from './amend-right.js';
export { amendOrder } from './amend-order.js';
export {
  CARRIED_QUANTITY_INCREASE_RULE,
  mayCarryQuantity,
  type CarriedQuantityFacts,
  type CarriedQuantityIncreaseRule,
  type CarriedQuantityVerdict,
  keepsComboQuantity,
} from './carried-quantity-rule.js';
export {
  lockOrderForDecision,
  readRecordedReprintDecision,
  recordReprintDecision,
  type RecordedReprintDecision,
} from './record-reprint-decision.js';
export { isReprintRequested, requestReprint, type ReprintRequestKey } from './request-reprint.js';
// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11): nur das Ereignis, die Aufträge legt das Druck-Modul an.
export {
  isChangedBonRequested,
  lockOrderForChangedBon,
  readChangedBonRequest,
  requestChangedBon,
  type ChangedBonRequestKey,
} from './request-changed-bon.js';

// Schicht, Kassierung, Abschluss je Mitarbeiter und Tagesabschluss
export { hasCashDiscrepancy } from './settlement-rules.js';
export { closingLockKey } from './closing-lock.js';
export { beginShift } from './begin-shift.js';
export { recordCollection } from './record-collection.js';
export { settleShift } from './settle-shift.js';
export { confirmSettlement } from './confirm-settlement.js';
export { closeBusinessDay } from './close-business-day.js';
export { reopenBusinessDay } from './reopen-business-day.js';
export { listUnclosedBusinessDays, readUnclosedEarlier } from './business-day-reads.js';
export {
  readBusinessDayClosing,
  type ReadBusinessDayClosingResult,
} from './business-day-closing.js';
// „Gesehen“ an unvollständig gespeicherten, beendeten Bestellungen (ADR 0041)
export { reviewIncompleteOrders } from './review-incomplete-orders.js';
export { readReviewedIncompleteIds } from './reviewed-incomplete.js';
// Beginn und Ende eines Betreiber-Zugriffs im Event-Log des Restaurants (ADR 0075 Punkt 4)
export { recordOperatorAccess } from './record-operator-access.js';
// Lesewege der Bestelluebersicht: offene/erledigte Listen des Geschaeftstags und das Detail
export {
  ORDER_LIST_LIMIT,
  readTodayOrders,
  readOrderDetail,
  type OrderDetailResult,
  readRevisionPositions,
  type RevisionPositions,
  type RevisionPositionsResult,
  type OverviewReadOptions,
} from './order-reads.js';
// Leseweg des Stands fuer den Internetausfall: offene Bestellungen mit Gerichten, ohne Personendaten
export {
  readOutageOrders,
  type OutageOrdersPage,
  type OutageReadOptions,
} from './outage-orders.js';
// Leseweg der Seite „Heute": alle Bestellungen des Geschaeftstags und die Suche nach dem Rufnummern-Ende
export { readDayOrders, type DayOrdersPage, type DayReadOptions } from './day-orders.js';
export { readDaySummary } from './day-summary.js';
export {
  searchOrderIdsByPhoneSuffix,
  type PhoneSuffixSearchResult,
} from './phone-suffix-search.js';
// Gemerkter Kunde bei der Uebernahme: nur der genaue Treffer auf die ganze Rufnummer
export { findRememberedCustomerByPhone } from './find-remembered-customer.js';
// Rueckruf-Zettel: ein Gespraech braucht einen Menschen (ADR 0074)
export {
  attachOrderToCallbackTicket,
  openCallbackTicket,
  resolveCallbackTicket,
} from './callback-tickets.js';
export { readCallbackTickets, type CallbackTicketLimits } from './read-callback-tickets.js';
// Live-Meldung: Kennungen fuer „neu laden“ und was klingelt, ohne Personendaten (ADR 0076)
export { readLiveState } from './read-live-state.js';
export {
  isIntakeDeviceReachable,
  readIntakeStaffing,
  recordIntakeSignOfLife,
  type IntakeSignOfLife,
  type IntakeStaffing,
} from './intake-device.js';
// Loeschweg fuer Personendaten: jede harte Loeschung samt Loeschregister und Ereignis
export { ErasureOvertakenError, eraseCustomerData, replayErasures } from './erase-customer-data.js';
// Auskunft fuer den Inhaber: Kundeneintrag und Kundendaten der Bestellungen zu Rufnummer oder Bestellnummer
export { readCustomerData } from './read-customer-data.js';
// Loeschfristen: Einstellung des Inhabers und taegliche Durchsicht (ADR 0066 Abschnitt 6).
export {
  readRetentionSettings,
  setRetentionSettings,
  type SetRetentionSettingsResult,
} from './retention-settings.js';
export {
  CUSTOMER_ENTRY_RETENTION_TRIGGER,
  type CustomerEntryRetentionTrigger,
} from './retention-trigger.js';
export {
  retentionCutoff,
  runRetentionPass,
  RetentionPassError,
  type RetentionPassDeps,
  type RetentionPassSummary,
  type RetentionTenantFailure,
} from './retention-pass.js';
// Verlauf einer Bestellung (Akteur nur als Art)
export {
  readOrderHistory,
  readOrderHistoryWithActors,
  type OrderHistoryWithActorsResult,
  type DegradedHistoryEntry,
  type OrderHistoryResult,
  type SkippedHistoryEntry,
} from './order-history.js';
// Geraeteregistrierung und PIN-Anmeldung
export { hashPin, verifyPin } from './pin-hash.js';
export { registerDevice } from './register-device.js';
export { signIn, SESSION_LIFETIME_MS } from './sign-in.js';
export { signOut } from './sign-out.js';
// Lesewege der Anmelde-Oberflaeche: Personen je Geraet und „wer ist angemeldet"
export {
  listPeopleForDevice,
  type ListPeopleResult,
  readSessionHead,
  type SessionHead,
  readRestaurantHead,
  type RestaurantHead,
} from './session-reads.js';

// Einladung des Inhabers, Personen- und Geraeteverwaltung
export { createInvitation } from './create-invitation.js';
export { readOwnerAccess, type OwnerAccess } from './owner-access.js';
export { redeemInvitation } from './redeem-invitation.js';
export { createStaffUser } from './create-staff-user.js';
export { setStaffPin } from './set-staff-pin.js';
export { deactivateUser } from './deactivate-user.js';
export { revokeDevice } from './revoke-device.js';
export { registerPrinter } from './register-printer.js';
export { listStaffDevices, listStaffPeople } from './staff-reads.js';
export { readOwnerLog, type OwnerLogRead, type ReadOwnerLogInput } from './owner-log.js';
export { readOwnerOrder, type OwnerOrderResult } from './owner-order.js';

// Pruef-Funktionen fuer eine KI im Gespraech: lesen nur, liefern Codes, IDs, Cents und Zeiten
export { type OrderCheckContext } from './order-check-context.js';
export { checkMenuItem } from './check-menu-item.js';
export { checkOrderQuote } from './check-order-quote.js';
export { checkDeliveryZone, type DeliveryZoneCheck } from './delivery-zone-check.js';
export { checkDeliveryAddress } from './check-delivery-address.js';
export { withConfirmedPlace } from './confirmed-place.js';
export { checkOpeningState } from './check-opening-state.js';
export {
  checkRequestedTime,
  requestedDateOf,
  spokenClockOf,
  type DatedDay,
} from './check-requested-time.js';
export { findKnownCustomer, rememberedAddressOf } from './find-known-customer.js';
export { isRestaurantPhone } from './phone-key-rule.js';
export { setTenantAreaCode } from './tenant-area-code.js';
// Zweite Nummer zum Durchstellen (Nachtrag ADR 0013)
export { readTenantTransferPhone, setTenantTransferPhone } from './tenant-transfer-phone.js';
export {
  readLargeOrderSettings,
  setLargeOrderSettings,
  type SetLargeOrderSettingsResult,
} from './large-order-settings.js';
