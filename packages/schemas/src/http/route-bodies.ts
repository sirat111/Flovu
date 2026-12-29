import { z } from 'zod';
import { AcknowledgeOrderInputSchema } from '../acknowledge-order.js';
import {
  AdvanceToDeliveredSchema,
  AdvanceToEndedUnpaidSchema,
  AdvanceToHandedOverSchema,
} from '../advance-order.js';
import {
  AmendNoTypeChangeSchema,
  AmendToDeliverySchema,
  AmendToPickupLikeSchema,
  refineAmendCombos,
  refineCarriedLines,
} from '../amend-order.js';
import { CancelOrderInputSchema } from '../cancel-order.js';
import { ChangeOrderNoteInputSchema } from '../change-order-note.js';
import { CloseBusinessDayInputSchema } from '../close-business-day.js';
import { ReopenBusinessDayInputSchema } from '../reopen-business-day.js';
import { CompleteDeliveryAddressInputSchema } from '../complete-delivery-address.js';
import { ConfirmSettlementInputSchema } from '../confirm-settlement.js';
import { CreateInvitationInputSchema } from '../create-invitation.js';
import {
  CreateOrderDeliveryInputSchema,
  CreateOrderPickupInputSchema,
  CreateOrderTakeawayInputSchema,
  MAX_CONTACT_PHONE_LENGTH,
} from '../create-order.js';
import { IdempotencyKeySchema } from '../idempotency-key.js';
import { isOrderQuoteKey } from '../saved-quote.js';
import {
  changesDetails,
  changesLegal,
  CreateMenuItemFields,
  DETAILS_REQUIRED_MESSAGE,
  DROPPED_VARIANTS_MESSAGE,
  droppedWithCategory,
  LEGAL_REQUIRED_MESSAGE,
  MAX_MENU_ITEM_SIZES,
  MenuItemDetailsFields,
  MenuItemLegalFields,
  WARNING_MISMATCH_MESSAGE,
  warningNamesTheChange,
  MenuItemActionInputSchema,
  notSizesAndSinglePrice,
  SetAvailabilityInputSchema,
  SIZES_AND_SINGLE_PRICE_MESSAGE,
  uniqueVariantIds,
  uniqueSizeIds,
  VARIANT_IDS_MESSAGE,
  SIZE_IDS_MESSAGE,
  VariantPriceChangeSchema,
} from '../menu-commands.js';
import {
  ArchiveMenuItemIngredientInputSchema,
  CHANGE_REQUIRED_MESSAGE,
  changesSomething,
  CreateMenuItemIngredientInputSchema,
  IngredientChangeShape,
} from '../menu-ingredient-commands.js';
import { MenuOptionCreateFields, OptionSurchargesSchema } from '../menu-option-commands.js';
import {
  refineOneTime,
  RescheduleToClockSchema,
  RescheduleToMinutesSchema,
} from '../order-time.js';
import { RecordCollectionFieldsSchema } from '../record-collection.js';
import { RedeemInvitationInputSchema } from '../redeem-invitation.js';
import { RegisterDeviceInputSchema } from '../register-device.js';
import { RequestChangedBonInputSchema } from '../request-changed-bon.js';
import { RequestReprintInputSchema } from '../request-reprint.js';
import { NoticeSeqSchema, ReprintDecisionInputSchema } from '../reprint-decision.js';
import { SettleShiftInputSchema } from '../settle-shift.js';
import { BeginShiftInputSchema } from '../shift.js';
import { SignInInputSchema } from '../sign-in.js';
import {
  CreateStaffUserInputSchema,
  DeactivateUserInputSchema,
  RevokeDeviceInputSchema,
  SetStaffPinInputSchema,
} from '../staff-admin.js';
import { singleLineText } from '../street.js';

// Route-Bodies der HTTP-Grenze: jeder ist per `.omit()` aus der Kern-Eingabe abgeleitet, nie
// abgeschrieben. Entfernt werden genau die Felder, die die Route serverseitig aus der Sitzung oder dem
// Pfad setzt (Tenant, Rolle, Akteur, Personen-IDs, Ressourcen-ID), damit ein Client sie nicht vorgeben
// kann. `.strict()` wird nach dem `.omit()` erneut gesetzt: ein mitgeschicktes `role: "owner"` ist 400,
// nicht still ignoriert.
//
// Zod 4 erlaubt `.omit()` nicht auf verfeinerten Objekten. `recordCollection` wird deshalb aus den
// unverfeinerten Feldern abgeleitet; die Regel „occurred_at nur mit collected_late" prueft der Kern
// ueber das volle Schema, bevor etwas geschrieben wird.

// Kartenpflege (FA-12): Gericht im Pfad, Rolle und Akteur aus der Sitzung. Anlegen verlangt hier den Schluessel,
// den die Kern-Eingabe offen laesst: Ueber das Netz kann eine Antwort verloren gehen, und die Wiederholung darf kein
// zweites Gericht anlegen.
const {
  role: _createRole,
  actor: _createActor,
  ...createMenuItemBodyFields
} = CreateMenuItemFields;
export const CreateMenuItemBodySchema = z
  .object({ ...createMenuItemBodyFields, idempotency_key: IdempotencyKeySchema })
  .strict()
  .refine(notSizesAndSinglePrice, { message: SIZES_AND_SINGLE_PRICE_MESSAGE })
  .refine(uniqueSizeIds, { message: SIZE_IDS_MESSAGE });
export type CreateMenuItemBody = z.input<typeof CreateMenuItemBodySchema>;

// Nur der Preis je Groesse; Steuersatz und Allergene haben einen eigenen Weg mit Rueckfrage.
export const ChangeMenuItemPricesBodySchema = z
  .object({ variant_prices: z.array(VariantPriceChangeSchema).min(1).max(MAX_MENU_ITEM_SIZES) })
  .strict()
  .refine((d) => uniqueVariantIds(d.variant_prices), { message: VARIANT_IDS_MESSAGE });
export type ChangeMenuItemPricesBody = z.infer<typeof ChangeMenuItemPricesBodySchema>;

// Name, Nummer und Kategorie; Gericht im Pfad.
export const ChangeMenuItemDetailsBodySchema = z
  .object(MenuItemDetailsFields)
  .strict()
  .refine(changesDetails, { message: DETAILS_REQUIRED_MESSAGE })
  .refine(droppedWithCategory, { message: DROPPED_VARIANTS_MESSAGE });
export type ChangeMenuItemDetailsBody = z.infer<typeof ChangeMenuItemDetailsBodySchema>;

// Allergene und Steuersatz mit der bestaetigten Warnung; Gericht im Pfad.
export const ChangeMenuItemLegalBodySchema = z
  .object(MenuItemLegalFields)
  .strict()
  .refine(changesLegal, { message: LEGAL_REQUIRED_MESSAGE })
  .refine(warningNamesTheChange, { message: WARNING_MISMATCH_MESSAGE });
export type ChangeMenuItemLegalBody = z.infer<typeof ChangeMenuItemLegalBodySchema>;

export const SetMenuItemAvailabilityBodySchema = SetAvailabilityInputSchema.omit({
  role: true,
  actor: true,
  item_id: true,
}).strict();
export type SetMenuItemAvailabilityBody = z.infer<typeof SetMenuItemAvailabilityBodySchema>;

// Von der Karte nehmen und wiederherstellen: leerer Body.
export const MenuItemActionBodySchema = MenuItemActionInputSchema.omit({
  role: true,
  actor: true,
  item_id: true,
}).strict();
export type MenuItemActionBody = z.infer<typeof MenuItemActionBodySchema>;

// Zutatenpflege (Inhaber-Sitzung): Gericht und Zutat stehen im Pfad, Rolle und Akteur kommen aus der Sitzung.
export const CreateMenuItemIngredientBodySchema = CreateMenuItemIngredientInputSchema.omit({
  role: true,
  actor: true,
  item_id: true,
}).strict();
export type CreateMenuItemIngredientBody = z.infer<typeof CreateMenuItemIngredientBodySchema>;

export const UpdateMenuItemIngredientBodySchema = z
  .object(IngredientChangeShape)
  .strict()
  .refine(changesSomething, { message: CHANGE_REQUIRED_MESSAGE });
export type UpdateMenuItemIngredientBody = z.infer<typeof UpdateMenuItemIngredientBodySchema>;

export const ArchiveMenuItemIngredientBodySchema = ArchiveMenuItemIngredientInputSchema.omit({
  role: true,
  actor: true,
  ingredient_id: true,
}).strict();
export type ArchiveMenuItemIngredientBody = z.infer<typeof ArchiveMenuItemIngredientBodySchema>;

// Extras (Inhaber-Sitzung): Gericht und Extra stehen im Pfad. Anlegen verlangt den Schluessel wie beim Gericht: Eine
// verlorene Antwort darf beim Wiederholen kein zweites Extra anlegen.
export const CreateMenuOptionBodySchema = z
  .object({ ...MenuOptionCreateFields, idempotency_key: IdempotencyKeySchema })
  .strict();
export type CreateMenuOptionBody = z.infer<typeof CreateMenuOptionBodySchema>;

export const ChangeMenuOptionPricesBodySchema = z
  .object({ surcharges: OptionSurchargesSchema })
  .strict();
export type ChangeMenuOptionPricesBody = z.infer<typeof ChangeMenuOptionPricesBodySchema>;

// Entfernen und wiederherstellen: leerer Body.
export const MenuOptionActionBodySchema = z.object({}).strict();
export type MenuOptionActionBody = z.infer<typeof MenuOptionActionBodySchema>;

// POST /devices (Inhaber-Sitzung): ein `tenant_id` im Body ist ein Fremdfeld.
export const RegisterDeviceBodySchema = RegisterDeviceInputSchema.omit({
  tenantId: true,
  actor: true,
})
  .required({ idempotency_key: true })
  .strict();
export type RegisterDeviceBody = z.infer<typeof RegisterDeviceBodySchema>;

// POST /invitations: nur der Betreiber-Weg mit Pflicht-`tenant_id`, weil es noch keine Sitzung gibt.
// Bewusst keine Sitzungsvariante: der Inhaber-Code wird nur ueber den Betreiber neu gesetzt, nie aus
// einer Inhaber-Sitzung (ADR 0026).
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

// POST /invitations/redeem (oeffentlich): nur Laengengrenzen, kein Formatzwang, damit die Antwort kein
// Orakel fuer gueltige Token-Formen ist.
export const RedeemInvitationBodySchema = z
  .object({
    token: RedeemInvitationInputSchema.shape.token,
    pin: RedeemInvitationInputSchema.shape.pin,
    device_label: RedeemInvitationInputSchema.shape.deviceLabel,
  })
  .strict();
export type RedeemInvitationBody = z.infer<typeof RedeemInvitationBodySchema>;

// Inhaber-Verwaltung: Personen-/Geraete-ID aus dem Pfad.
export const CreateStaffUserBodySchema = CreateStaffUserInputSchema.omit({
  role_of_caller: true,
  actor: true,
})
  .required({ idempotency_key: true })
  .strict();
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
  session_device_id: true,
  role_of_caller: true,
  actor: true,
}).strict();
export type RevokeDeviceBody = z.infer<typeof RevokeDeviceBodySchema>;

// POST /auth/login: Person antippen + PIN am registrierten Geraet (ADR 0025).
export const SignInBodySchema = z
  .object({
    device_token: SignInInputSchema.shape.deviceToken,
    user_id: SignInInputSchema.shape.userId,
    pin: SignInInputSchema.shape.pin,
  })
  .strict();
export type SignInBody = z.infer<typeof SignInBodySchema>;

// POST /orders ist die manuelle Annahme: der Server setzt `channel='manual'` selbst, ein mitgeschicktes
// `channel` ist ein Fremdfeld. Der Voice-Kanal ruft `createOrder` ueber seinen eigenen Adapter.
// `acknowledged` setzt ebenfalls der Server: sonst koennte ein Client an der Quittierung vorbei anlegen.
// Die erwartete Summe gehoert zum Vorlesen am Telefon; wer von Hand annimmt, sieht die Summe auf dem Bildschirm. Auch
// die Fassung der Frage „Adresse merken?" nennt kein Client: Die Annahme stellt immer dieselbe, und dort hoert ein
// Mensch zu, darum ersetzt sie eine gemerkte Adresse.
const CREATE_ORDER_OMIT = {
  actor: true,
  channel: true,
  acknowledged: true,
  expected_total_cents: true,
  remember_customer_question_version: true,
  keep_known_address: true,
} as const;
export const CreateOrderBodySchema = z
  .discriminatedUnion('order_type', [
    CreateOrderPickupInputSchema.omit(CREATE_ORDER_OMIT).strict(),
    CreateOrderTakeawayInputSchema.omit(CREATE_ORDER_OMIT).strict(),
    CreateOrderDeliveryInputSchema.omit(CREATE_ORDER_OMIT).strict(),
  ])
  .superRefine((body, ctx) => {
    refineOneTime(body, ctx);
    // Der Schluessel einer Anlage aus einem Angebot (ADR 0070): Ueber ihn findet eine Wiederholung ihre Bestellung, die
    // Annahme von Hand darf ihn nicht belegen.
    if (isOrderQuoteKey(body.idempotency_key)) {
      ctx.addIssue({
        code: 'custom',
        path: ['idempotency_key'],
        message: 'the key prefix is reserved for orders from a quote',
      });
    }
  });
export type CreateOrderBody = z.infer<typeof CreateOrderBodySchema>;

// POST /orders/:id/advance → advanceOrder (order_id im Pfad; ohne role/actor).
const ADVANCE_ORDER_OMIT = { order_id: true, role: true, actor: true } as const;
export const AdvanceOrderBodySchema = z.discriminatedUnion('to', [
  AdvanceToDeliveredSchema.omit(ADVANCE_ORDER_OMIT).strict(),
  AdvanceToHandedOverSchema.omit(ADVANCE_ORDER_OMIT).strict(),
  AdvanceToEndedUnpaidSchema.omit(ADVANCE_ORDER_OMIT).strict(),
]);
export type AdvanceOrderBody = z.infer<typeof AdvanceOrderBodySchema>;

// POST /orders/:id/acknowledge → acknowledgeOrder (order_id im Pfad; ohne role/actor).
export const AcknowledgeOrderBodySchema = AcknowledgeOrderInputSchema.omit({
  order_id: true,
  role: true,
  actor: true,
}).strict();
export type AcknowledgeOrderBody = z.infer<typeof AcknowledgeOrderBodySchema>;

// POST /orders/:id/delivery-address → completeDeliveryAddress (order_id im Pfad; ohne role/actor). Die
// Adresse steht nur hier im Body, nie in der URL (Regel 8).
export const CompleteDeliveryAddressBodySchema = CompleteDeliveryAddressInputSchema.omit({
  order_id: true,
  role: true,
  actor: true,
}).strict();
export type CompleteDeliveryAddressBody = z.infer<typeof CompleteDeliveryAddressBodySchema>;

// POST /orders/:id/note → changeOrderNote (order_id im Pfad; ohne role/actor). Die Notiz steht nur hier im
// Body, nie in der URL (Regel 8).
export const ChangeOrderNoteBodySchema = ChangeOrderNoteInputSchema.omit({
  order_id: true,
  role: true,
  actor: true,
}).strict();
export type ChangeOrderNoteBody = z.infer<typeof ChangeOrderNoteBodySchema>;

// POST /orders/:id/reprint → requestReprint (order_id im Pfad; ohne actor). Nur Exemplar und Schluessel des Tipps.
export const RequestReprintBodySchema = RequestReprintInputSchema.omit({
  order_id: true,
  actor: true,
}).strict();
export type RequestReprintBody = z.infer<typeof RequestReprintBodySchema>;

// POST /orders/:id/changed-bon → requestChangedBon (order_id im Pfad; ohne actor). Nur Fassung und Schlüssel des Tipps.
export const RequestChangedBonBodySchema = RequestChangedBonInputSchema.omit({
  order_id: true,
  actor: true,
  only_copy: true,
}).strict();
export type RequestChangedBonBody = z.infer<typeof RequestChangedBonBodySchema>;

// POST /orders/:id/reprint-decision → recordReprintDecision (order_id im Pfad; ohne actor). Wahl, Schlüssel und der
// gesehene Hinweis (`notice_seq` aus `reprint_notice`): Ob ein Hinweis offen ist, den Grund und den gedruckten Betrag
// leitet der Server ab (ADR 0022 Punkt 9); die Wahl gilt nur, solange er derselbe ist.
export const ReprintDecisionBodySchema = ReprintDecisionInputSchema.omit({
  order_id: true,
  actor: true,
  from_total_cents: true,
  reason: true,
})
  .extend({ notice_seq: NoticeSeqSchema })
  .strict();
export type ReprintDecisionBody = z.infer<typeof ReprintDecisionBodySchema>;

// POST /orders/:id/time → rescheduleOrder (order_id im Pfad; ohne role/actor).
const RESCHEDULE_ORDER_OMIT = { order_id: true, role: true, actor: true } as const;
export const RescheduleOrderBodySchema = z.union([
  RescheduleToMinutesSchema.omit(RESCHEDULE_ORDER_OMIT).strict(),
  RescheduleToClockSchema.omit(RESCHEDULE_ORDER_OMIT).strict(),
]);
export type RescheduleOrderBody = z.infer<typeof RescheduleOrderBodySchema>;

// POST /orders/:id/cancel → cancelOrder (order_id im Pfad; ohne role/actor).
export const CancelOrderBodySchema = CancelOrderInputSchema.omit({
  order_id: true,
  role: true,
  actor: true,
}).strict();
export type CancelOrderBody = z.infer<typeof CancelOrderBodySchema>;

// POST /orders/:id/amend → amendOrder (order_id im Pfad; ohne role/actor).
const AMEND_ORDER_OMIT = { order_id: true, role: true, actor: true } as const;
export const AmendOrderBodySchema = z
  .union([
    AmendNoTypeChangeSchema.omit(AMEND_ORDER_OMIT).strict(),
    AmendToPickupLikeSchema.omit(AMEND_ORDER_OMIT).strict(),
    AmendToDeliverySchema.omit(AMEND_ORDER_OMIT).strict(),
  ])
  .superRefine((body, ctx) => {
    refineCarriedLines(body, ctx);
    refineAmendCombos(body, ctx);
  });
export type AmendOrderBody = z.infer<typeof AmendOrderBodySchema>;

// POST /orders/:id/collect → recordCollection (order_id im Pfad; collected_by/actor aus der Sitzung).
// Route stillgelegt (ADR 0033); das Schema bleibt fuer eine spaetere Rueckkehr.
export const RecordCollectionBodySchema = RecordCollectionFieldsSchema.omit({
  order_id: true,
  collected_by: true,
  actor: true,
}).strict();
export type RecordCollectionBody = z.infer<typeof RecordCollectionBodySchema>;

// POST /shifts: alle Felder kommen aus der Sitzung, der Body ist leer.
// Route stillgelegt (ADR 0033); das Schema bleibt fuer eine spaetere Rueckkehr.
export const BeginShiftBodySchema = BeginShiftInputSchema.omit({
  user_id: true,
  device_id: true,
  actor: true,
}).strict();
export type BeginShiftBody = z.infer<typeof BeginShiftBodySchema>;

// POST /shifts/:id/settle → settleShift (shift_id im Pfad; reported_by/actor aus der Sitzung).
// Route stillgelegt (ADR 0033); das Schema bleibt fuer eine spaetere Rueckkehr.
export const SettleShiftBodySchema = SettleShiftInputSchema.omit({
  shift_id: true,
  reported_by: true,
  actor: true,
}).strict();
export type SettleShiftBody = z.infer<typeof SettleShiftBodySchema>;

// POST /settlements/:id/confirm → confirmSettlement (settlement_id im Pfad; role/actor/confirmed_by aus
// der Sitzung). Route stillgelegt (ADR 0033); das Schema bleibt fuer eine spaetere Rueckkehr.
export const ConfirmSettlementBodySchema = ConfirmSettlementInputSchema.omit({
  settlement_id: true,
  role: true,
  actor: true,
  confirmed_by: true,
}).strict();
export type ConfirmSettlementBody = z.infer<typeof ConfirmSettlementBodySchema>;

// POST /orders/search: das Ende einer Rufnummer, nur Ziffern. Ab drei Ziffern, damit ein Begriff nicht
// fast jede Bestellung trifft; hoechstens 15 (laengste E.164-Nummer). Die Rufnummer steht nur in diesem
// Body, nie in Pfad oder Query; die Antwort (`day-reads.ts`) traegt nur IDs (Regel 8).
export const PhoneSuffixSchema = z.string().regex(/^[0-9]{3,15}$/);
export const PhoneSuffixSearchBodySchema = z.object({ phone_suffix: PhoneSuffixSchema }).strict();
export type PhoneSuffixSearchBody = z.infer<typeof PhoneSuffixSearchBodySchema>;

// POST /customers/search: die ganze Rufnummer in beliebiger Schreibweise, begrenzt wie `contact_phone` beim Anlegen.
// Der Server bildet daraus den Schluessel (`phoneKeyOf`) und sucht nur den genauen Treffer (ADR 0066 Abschnitt 3a).
// Die Rufnummer steht nur in diesem Body, nie in Pfad oder Query (ADR 0038).
export const CustomerSearchBodySchema = z
  .object({ phone: singleLineText(MAX_CONTACT_PHONE_LENGTH) })
  .strict();
export type CustomerSearchBody = z.infer<typeof CustomerSearchBodySchema>;

// POST /business-days/close → closeBusinessDay (role/actor/closed_by aus der Sitzung).
export const CloseBusinessDayBodySchema = CloseBusinessDayInputSchema.omit({
  role: true,
  actor: true,
  closed_by: true,
}).strict();
export type CloseBusinessDayBody = z.infer<typeof CloseBusinessDayBodySchema>;

// POST /business-days/reopen → reopenBusinessDay (role/actor/reopened_by aus der Sitzung).
export const ReopenBusinessDayBodySchema = ReopenBusinessDayInputSchema.omit({
  role: true,
  actor: true,
  reopened_by: true,
}).strict();
export type ReopenBusinessDayBody = z.infer<typeof ReopenBusinessDayBodySchema>;
