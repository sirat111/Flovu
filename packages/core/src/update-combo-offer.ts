import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ComboOfferUpdatedPayloadSchema,
  hasSomeDay,
  UpdateComboOfferInputSchema,
  type ComboOfferUpdatedPayload,
  type OfferKind,
  type OrderType,
  type UpdateComboOfferInput,
} from '@fluvo/schemas';
import {
  archiveComboComponents,
  checkComboComponents,
  insertComboComponents,
  storedComboComponents,
} from './combo-components.js';
import {
  comboComponentsDraftOf,
  componentPayloadOf,
  sameComponents,
  type ComboComponentDraft,
  type ComboOfferRejection,
} from './combo-maintenance-rule.js';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import {
  offerFieldsChangeOf,
  sortedOrderTypes,
  sortedWeekdays,
  type OfferFieldsChange,
} from './offer-maintenance-rule.js';
import { paramList } from './offer-selection.js';
import { assertRecorded, rowCountOf, TENANT } from './sql-helpers.js';

// Ein Kombi-Angebot aendern (ADR 0065, Nachtrag 2026-11-19), nur der Inhaber: Name, Kombipreis, Wochentage, Feiertage
// und Bestellarten als Patch wie beim Tagespreis (`updateOffer`), die Bestandteile nur als Ganzes. Neue Bestandteile
// archivieren die alten samt Auswahl und Belaegen und werden neu angelegt; umsortieren heisst ebenso ersetzen. Gleichen
// sie den gespeicherten, aendert sich nichts. Ein Tagespreis, ein entferntes und ein fremdes Angebot sind `not_found`;
// ein ausgeschaltetes laesst sich aendern. Bestellungen tragen nur Kopien und bleiben unberuehrt (Regel 7).
//
// Reihenfolge wie beim Tagespreis: Schema → Rolle → reine Regel der Bestandteile → Schluessel → Kombi lesen → neue
// Bestandteile gegen die Karte (eine Ablehnung bis hier erst nach erneutem Blick auf den Schluessel) → Kombi sperren
// (`FOR NO KEY UPDATE`, siehe `setOfferActive`) → Schluessel erneut → Patch gegen den Bestand → Schreiben. Sperren:
// Karte → Kategorien nach ID → Gerichte nach ID → Kombi. Die Bestandteile einer Kombi aendert nur, wer sie gesperrt
// haelt; gelesen werden sie danach ohne eigene Sperre.
//
// Das Ereignis traegt nur IDs und Zahlen: ob sich der Name aenderte, Preis und Geltung nur, wenn geaendert, ob die
// Bestandteile ersetzt wurden, und die angefragten Werte samt Bestandteilen (ohne Belag-Namen, ADR 0052).

const COMBO: OfferKind = 'combo';

export type UpdateComboOfferResult =
  { readonly ok: true; readonly changed: boolean } | ComboOfferRejection;

type Rejection = Exclude<UpdateComboOfferResult, { readonly ok: true }>;

const NOT_FOUND: Rejection = { ok: false, error: 'not_found' };
const REUSED: Rejection = { ok: false, error: 'idempotency_key_reused' };
const UNCHANGED: UpdateComboOfferResult = { ok: true, changed: false };
const CHANGED: UpdateComboOfferResult = { ok: true, changed: true };

// Die Spalten-CHECKs der Migrationen 0041 und 0044 halten Preis, Wochentage und Bestellarten in diesen Formen.
type LockedCombo = {
  id: string;
  name: string;
  price_cents: number;
  weekdays: number[];
  holidays: boolean;
  order_types: OrderType[];
  archived_at: Date | null;
};

// Die neuen Bestandteile, wenn welche genannt sind; `null`: keine genannt.
type Components = readonly ComboComponentDraft[] | null;
type Drafted =
  | { readonly ok: true; readonly components: Components }
  | Exclude<ReturnType<typeof comboComponentsDraftOf>, { readonly ok: true }>;

function draftedOf(data: UpdateComboOfferInput): Drafted {
  if (data.components === undefined) return { ok: true, components: null };
  const drafted = comboComponentsDraftOf(data.components);
  return drafted.ok ? { ok: true, components: drafted.components } : drafted;
}

function requestOf(
  data: UpdateComboOfferInput,
  components: Components,
): ComboOfferUpdatedPayload['requested'] {
  return {
    name: data.name !== undefined,
    ...(data.price_cents === undefined ? {} : { price_cents: data.price_cents }),
    ...(data.weekdays === undefined ? {} : { weekdays: sortedWeekdays(data.weekdays) }),
    ...(data.holidays === undefined ? {} : { holidays: data.holidays }),
    ...(data.order_types === undefined ? {} : { order_types: sortedOrderTypes(data.order_types) }),
    ...(components === null ? {} : { components: components.map(componentPayloadOf) }),
  };
}

// Das Ereignis zu einem Schluessel. `other`: Er gehoert zu einem anderen Ereignis oder hat eine andere Form.
async function earlierUpdate(
  tx: Tx,
  key: string,
): Promise<ComboOfferUpdatedPayload | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_offer.updated') return 'other';
  const earlier = ComboOfferUpdatedPayloadSchema.safeParse(row.payload);
  return earlier.success ? earlier.data : 'other';
}

// Die Antwort auf eine Wiederholung: die erste, wenn sie dieselbe Kombi und dieselben angefragten Werte nennt. Unerkannt
// bleibt nur ein anderer Name der Kombi, der nie im Ereignis steht.
function repeatAnswer(
  earlier: ComboOfferUpdatedPayload | 'other',
  data: UpdateComboOfferInput,
  drafted: Drafted,
): UpdateComboOfferResult {
  if (earlier === 'other' || !drafted.ok) return REUSED;
  const same =
    earlier.offer_id === data.offer_id.toLowerCase() &&
    JSON.stringify(earlier.requested) ===
      JSON.stringify(
        ComboOfferUpdatedPayloadSchema.shape.requested.parse(requestOf(data, drafted.components)),
      );
  return same ? CHANGED : REUSED;
}

async function rejectedOrRepeated(
  tx: Tx,
  data: UpdateComboOfferInput,
  drafted: Drafted,
  rejection: Rejection,
): Promise<UpdateComboOfferResult> {
  const key = data.idempotency_key;
  const committed = key === undefined ? undefined : await earlierUpdate(tx, key);
  return committed === undefined ? rejection : repeatAnswer(committed, data, drafted);
}

async function comboExists(tx: Tx, offerId: string): Promise<boolean> {
  const res = await tx.execute<{ id: string }>(sql`
    select id from offers
     where tenant_id = ${TENANT} and id = ${offerId} and kind = ${COMBO} and archived_at is null
  `);
  return res.rows.length > 0;
}

async function lockCombo(tx: Tx, offerId: string): Promise<LockedCombo | undefined> {
  const res = await tx.execute<LockedCombo>(sql`
    select id, name, price_cents, weekdays, holidays, order_types, archived_at from offers
     where tenant_id = ${TENANT} and id = ${offerId} and kind = ${COMBO}
       for no key update
  `);
  return res.rows[0];
}

const changesFields = (fields: OfferFieldsChange): boolean =>
  fields.name_changed ||
  fields.price_cents !== undefined ||
  fields.weekdays !== undefined ||
  fields.holidays !== undefined ||
  fields.order_types !== undefined;

async function writeFields(tx: Tx, offerId: string, fields: OfferFieldsChange): Promise<void> {
  const { to } = fields;
  const upd = await tx.execute(sql`
    update offers
       set name = ${to.name}, price_cents = ${to.price_cents},
           weekdays = array[${paramList(to.weekdays)}]::integer[], holidays = ${to.holidays},
           order_types = array[${paramList(to.order_types)}]::text[]
     where tenant_id = ${TENANT} and id = ${offerId} and archived_at is null
  `);
  if (rowCountOf(upd) !== 1) throw new Error('updateComboOffer: Kombi trotz Sperre nicht geändert');
}

function payloadOf(
  offerId: string,
  data: UpdateComboOfferInput,
  fields: OfferFieldsChange,
  components: Components,
  replaced: boolean,
): ComboOfferUpdatedPayload {
  return {
    offer_id: offerId,
    kind: 'combo',
    name_changed: fields.name_changed,
    ...(fields.price_cents === undefined ? {} : { price_cents: fields.price_cents }),
    ...(fields.weekdays === undefined ? {} : { weekdays: fields.weekdays }),
    ...(fields.holidays === undefined ? {} : { holidays: fields.holidays }),
    ...(fields.order_types === undefined ? {} : { order_types: fields.order_types }),
    components_replaced: replaced,
    requested: requestOf(data, components),
  };
}

// Bis zur Sperre: Kombi vorhanden und neue Bestandteile passen zur Karte. Eine Ablehnung beurteilt den Stand von heute
// und gilt erst nach erneutem Blick auf den Schluessel (wie `updateOffer`); `null`: weiter.
async function precheck(
  tx: Tx,
  data: UpdateComboOfferInput,
  drafted: Extract<Drafted, { readonly ok: true }>,
): Promise<UpdateComboOfferResult | null> {
  if (!(await comboExists(tx, data.offer_id))) {
    return rejectedOrRepeated(tx, data, drafted, NOT_FOUND);
  }
  if (drafted.components === null) return null;
  const check = await checkComboComponents(tx, drafted.components);
  return check.ok ? null : rejectedOrRepeated(tx, data, drafted, check);
}

// Unter der Sperre: der Patch gegen den gespeicherten Stand und, wenn sich etwas aendert, das Schreiben samt Ereignis.
async function apply(
  tx: Tx,
  combo: LockedCombo,
  data: UpdateComboOfferInput,
  components: Components,
  deps: Clock & IdSource,
): Promise<UpdateComboOfferResult> {
  const fields = offerFieldsChangeOf(combo, data);
  // Gegen den gespeicherten Stand: Nach dem Patch bleibt ein Wochentag oder der Feiertag.
  if (!hasSomeDay(fields.to)) return { ok: false, error: 'no_days' };
  const replaced =
    components !== null && !sameComponents(await storedComboComponents(tx, combo.id), components);
  if (!changesFields(fields) && !replaced) return UNCHANGED;

  if (changesFields(fields)) await writeFields(tx, combo.id, fields);
  if (replaced) {
    await archiveComboComponents(tx, combo.id, deps);
    await insertComboComponents(tx, combo.id, components, deps);
  }
  const event = await appendOrderEvent(tx, {
    type: 'menu_offer.updated',
    actor: data.actor,
    payload: payloadOf(combo.id, data, fields, components, replaced),
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  // Wie bei `updateOffer`: Trifft der Schluessel hier doch den Unique-Index, rollt nur der Wurf die schon geschriebene
  // Aenderung zurueck; die Route meldet ihn als Konflikt.
  assertRecorded(event, 'updateComboOffer: Ereignis wurde nicht neu aufgezeichnet');
  return CHANGED;
}

export async function updateComboOffer(
  tx: Tx,
  input: UpdateComboOfferInput,
  deps: Clock & IdSource,
): Promise<UpdateComboOfferResult> {
  const parsed = UpdateComboOfferInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  // Der Schluessel zuerst, jede Ablehnung bis zur Sperre noch einmal gegen ihn und nach der Sperre ein drittes Mal: Eine
  // Wiederholung bekommt nie einen Befund ueber den Stand von heute.
  const key = data.idempotency_key;
  const drafted = draftedOf(data);
  const earlier = key === undefined ? undefined : await earlierUpdate(tx, key);
  if (earlier !== undefined) return repeatAnswer(earlier, data, drafted);
  if (!drafted.ok) return drafted;

  const early = await precheck(tx, data, drafted);
  if (early !== null) return early;

  const combo = await lockCombo(tx, data.offer_id);
  const committed = key === undefined ? undefined : await earlierUpdate(tx, key);
  if (committed !== undefined) return repeatAnswer(committed, data, drafted);
  if (combo === undefined || combo.archived_at !== null) return NOT_FOUND;
  return apply(tx, combo, data, drafted.components, deps);
}
