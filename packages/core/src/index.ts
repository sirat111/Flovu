// Fachkern von fluvo. Reine Rechenkerne (DB-frei) und orchestrierende Kern-Befehle (mit
// hereingereichtem tx/Uhr/ID-Erzeuger, ADR 0020).

// AP-018 — reine Rechenkerne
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

// AP-018 — Kern-Befehle der Kartenpflege
export {
  createMenuItem,
  type CreateMenuItemResult,
  archiveMenuItem,
  restoreMenuItem,
  setMenuItemAvailability,
  updateMenuItem,
  listMenuForOrdering,
  type MenuItemCommandResult,
  type OrderableMenuItem,
} from './menu-item-commands.js';

// Hereingereichte Abhaengigkeiten der Kern-Befehle (Uhr, ID-Erzeuger, Zufall)
export type { Clock, IdSource, RandomBytes } from './deps.js';

// AP-019 — reine Logik der Bestellung
export { businessDateFor, shiftBusinessDate } from './business-date.js';
export { requireContactName } from './contact-name-rule.js';
export {
  freezeOrderLines,
  exceedsOrderLimits,
  MAX_UNIT_PRICE_CENTS,
  MAX_ORDER_TOTAL_CENTS,
  type OrderLineInput,
  type OrderLineOption,
  type FrozenOrderLine,
  type FrozenOrder,
} from './order-pricing.js';

// AP-020 — reine Logik der Lieferung
export {
  resolveDeliveryZone,
  type ZoneLookupAddress,
  type ZoneArea,
  type ZoneResolution,
} from './zone-assignment.js';
export { isOpenAt, type OpeningWindow, type DatedClosure } from './opening-hours-rule.js';
export { applyDeliveryFee, meetsMinimumOrder } from './order-pricing.js';

// AP-019 — der eine Eingang fuer Bestellungen ([FEST 3])
export { createOrder } from './create-order.js';

// AP-022 — Zustandsmaschine: reine Regeln und Kern-Befehle
export { canTransition, type TransitionCheck } from './order-transitions.js';
export { mayCancel, type CancelRight, type CancelRightInput } from './cancel-right.js';
export { checkEndReason, type EndReasonCheck, type EndReasonInput } from './end-reason-rule.js';
export { advanceOrder } from './advance-order.js';
export { cancelOrder } from './cancel-order.js';

// AP-023 — Bestellung aendern (Fassungen, Bestellartwechsel), Aenderungs-Recht und Nachdruck-Entscheidung
export { mayAmend, type AmendRight, type AmendRightInput } from './amend-right.js';
export { amendOrder } from './amend-order.js';
export { recordReprintDecision } from './record-reprint-decision.js';

// AP-024 — Abschluss je Mitarbeiter und Tagesabschluss (Tresen): reine Regeln und Kern-Befehle
export { hasCashDiscrepancy } from './settlement-rules.js';
export { closingLockKey } from './closing-lock.js';
export { beginShift } from './begin-shift.js';
export { recordCollection } from './record-collection.js';
export { settleShift } from './settle-shift.js';
export { confirmSettlement } from './confirm-settlement.js';
export { closeBusinessDay } from './close-business-day.js';
export { listUnclosedBusinessDays, countEndReasonsByActor } from './business-day-reads.js';
// AP-026 — HTTP-Grenze: Geraeteregistrierung, PIN-Anmeldung/Abmeldung, PIN-Helfer (B2/B3)
export { hashPin, verifyPin } from './pin-hash.js';
export { registerDevice } from './register-device.js';
export { signIn } from './sign-in.js';
export { signOut } from './sign-out.js';

// AP-027 — Inhaber-Zugang per Einladung und regulaere Geraete-/Personenverwaltung (B2/B3)
export { createInvitation } from './create-invitation.js';
export { redeemInvitation } from './redeem-invitation.js';
export { createStaffUser } from './create-staff-user.js';
export { setStaffPin } from './set-staff-pin.js';
export { deactivateUser } from './deactivate-user.js';
export { revokeDevice } from './revoke-device.js';
