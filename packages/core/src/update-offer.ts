import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  hasSomeDay,
  OfferUpdatedPayloadSchema,
  UpdateOfferInputSchema,
  type OfferItemRole,
  type OfferKind,
  type OfferUpdatedPayload,
  type OrderType,
  type UpdateOfferInput,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import {
  offerEntriesAfter,
  offerEntriesPatchOf,
  offerFieldsChangeOf,
  sortedOrderTypes,
  sortedWeekdays,
  type OfferEntriesPatch,
  type OfferFieldsChange,
  type StoredOfferEntry,
} from './offer-maintenance-rule.js';
import {
  checkExclusions,
  checkListEntries,
  paramList,
  type SelectionCheck,
} from './offer-selection.js';
import { assertRecorded, rowCountOf, TENANT } from './sql-helpers.js';

// Ein Tagespreis-Angebot aendern (ADR 0065 Punkt 2), nur der Inhaber: Name, Preis, Wochentage und Bestellarten als
// Patch, Gerichte als Zugaenge und Abgaenge. Ein Abgang archiviert den Eintrag, ein Zugang ist eine neue Zeile; ein
// archivierter Eintrag wird nie wiederbelebt. Art der Auswahl, Kategorie und Groesse bleiben, wie sie angelegt wurden.
// Ein entferntes Angebot ist `not_found`, ein ausgeschaltetes laesst sich aendern. Bestellungen tragen nur Kopien und
// bleiben unberuehrt (Regel 7).
//
// Reihenfolge: Schema → Rolle → reine Regel des Patches → Schluessel → Angebot lesen (Art der Auswahl) → Zugaenge
// gegen die Karte (eine Ablehnung bis hier erst nach erneutem Blick auf den Schluessel) → Angebot sperren → Schluessel
// erneut → Patch gegen den Bestand → Schreiben. Sperren wie beim Anlegen: Karte → Kategorien nach ID → Gerichte nach
// ID (geteilt, nur fuer Zugaenge) → Angebot (`FOR NO KEY UPDATE`, siehe `setOfferActive`) → Eintraege. Die Eintraege eines Angebots aendert nur, wer das Angebot gesperrt haelt;
// gelesen werden sie deshalb danach ohne eigene Sperre. Zwei gleichzeitige Aenderungen laufen so nacheinander, die zweite
// prueft gegen den Stand der ersten: kein doppelter, kein ueberlappender Eintrag.
//
// Das Ereignis traegt nur IDs und Zahlen: ob sich der Name aenderte (nie ihn selbst, ADR 0052), Preis und Geltung nur,
// wenn geaendert, die Eintraege und die angefragten Werte. Ohne wirksame Aenderung entsteht keins.

export type UpdateOfferResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'invalid_input'
        | 'not_found'
        // Die Liste haette kein Gericht mehr.
        | 'no_items'
        // Es bliebe weder Wochentag noch Feiertag (ADR 0065, Variante B).
        | 'no_days'
        | 'idempotency_key_reused';
    }
  // Die betroffenen eigenen Gerichte, sortiert.
  | {
      readonly ok: false;
      readonly error:
        | 'size_not_in_category'
        | 'size_not_priced'
        | 'exclude_outside_category'
        | 'overlapping_sizes'
        | 'item_duplicate';
      readonly item_ids: readonly string[];
    };

type Rejection = Exclude<UpdateOfferResult, { readonly ok: true }>;

const DAILY_PRICE: OfferKind = 'daily_price';

const NOT_FOUND: Rejection = { ok: false, error: 'not_found' };
const REUSED: Rejection = { ok: false, error: 'idempotency_key_reused' };
const UNCHANGED: UpdateOfferResult = { ok: true, changed: false };
const CHANGED: UpdateOfferResult = { ok: true, changed: true };

// Die Spalten-CHECKs der Migration 0041 halten Preis, Wochentage und Bestellarten in diesen Formen.
type LockedOffer = {
  id: string;
  name: string;
  price_cents: number;
  weekdays: number[];
  holidays: boolean;
  order_types: OrderType[];
  archived_at: Date | null;
};

// Die Rolle, die zur Art der Auswahl passt: Die Liste nimmt auf, die Kategorie nimmt aus.
const roleOf = (categoryId: string | null): OfferItemRole =>
  categoryId === null ? 'include' : 'exclude';

// Das Ereignis zu einem Schluessel. `other`: Er gehoert zu einem anderen Ereignis oder hat eine andere Form.
async function earlierUpdate(
  tx: Tx,
  key: string,
): Promise<OfferUpdatedPayload | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_offer.updated') return 'other';
  const earlier = OfferUpdatedPayloadSchema.safeParse(row.payload);
  return earlier.success ? earlier.data : 'other';
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Die Eintraege in der Form des Ereignisses, Feld fuer Feld in der Reihenfolge des Schemas.
const eventEntries = (list: OfferEntriesPatch['added']): OfferUpdatedPayload['items_added'] =>
  list.map((e) => ({ item_id: e.item_id, size_id: e.size_id, role: e.role }));

// Die angefragten Werte, wie sie ins Ereignis gehen: Zielwerte in gespeicherter Reihenfolge, nur wenn genannt; vom
// Namen nur, ob einer genannt war.
function requestOf(data: UpdateOfferInput): OfferUpdatedPayload['requested'] {
  return {
    name: data.name !== undefined,
    ...(data.price_cents === undefined ? {} : { price_cents: data.price_cents }),
    ...(data.weekdays === undefined ? {} : { weekdays: sortedWeekdays(data.weekdays) }),
    ...(data.holidays === undefined ? {} : { holidays: data.holidays }),
    ...(data.order_types === undefined ? {} : { order_types: sortedOrderTypes(data.order_types) }),
  };
}

// Eine Wiederholung ist derselbe Auftrag, wenn sie dasselbe Angebot, dieselben Zugaenge und Abgaenge und dieselben
// angefragten Werte nennt, auch solche, die nichts aenderten. Unerkannt bleibt nur ein anderer Name: Er steht nie im
// Ereignis (ADR 0052), nur ob einer angefragt war; eine Wiederholung, die nur darin abweicht, bekommt wie beim Anlegen
// die erste Antwort.
function sameUpdate(
  earlier: OfferUpdatedPayload,
  data: UpdateOfferInput,
  patch: OfferEntriesPatch,
): boolean {
  return (
    earlier.offer_id === data.offer_id.toLowerCase() &&
    sameJson(earlier.items_added, eventEntries(patch.added)) &&
    sameJson(earlier.items_removed, eventEntries(patch.removed)) &&
    sameJson(earlier.requested, requestOf(data))
  );
}

type Patched = ReturnType<typeof offerEntriesPatchOf>;

// Die Antwort auf eine Wiederholung: die erste, wenn es derselbe Auftrag ist; laesst sich der Patch nicht bilden, war
// es nicht dieselbe Eingabe, denn die erste wurde ausgefuehrt. War die erste Antwort `changed: false`, gibt es kein
// Ereignis: Die Wiederholung ist dann eine neue Anfrage gegen den heutigen Stand, was bei Zielwerten dasselbe meint.
function repeatAnswer(
  earlier: OfferUpdatedPayload | 'other',
  data: UpdateOfferInput,
  patched: Patched,
): UpdateOfferResult {
  if (earlier === 'other') return REUSED;
  return patched.ok && sameUpdate(earlier, data, patched.patch) ? CHANGED : REUSED;
}

// Art der Auswahl ohne Sperre: Kategorie und Groesse aendern sich nie, und ein entferntes Angebot kommt nie zurueck.
// Gesperrt und erneut geprueft wird nach den Karten-Sperren. Nur Tagespreise: Eine Kombi hat Bestandteile statt
// Eintraegen und aendert sich ueber `updateComboOffer`; hier ist sie `not_found`. Die Art aendert sich nie (Migration
// 0043 erlaubt kein Aendern von `kind`).
async function selectionOf(
  tx: Tx,
  offerId: string,
): Promise<{ readonly category_id: string | null } | undefined> {
  const res = await tx.execute<{ category_id: string | null }>(sql`
    select category_id from offers
     where tenant_id = ${TENANT} and id = ${offerId} and kind = ${DAILY_PRICE} and archived_at is null
  `);
  return res.rows[0];
}

async function lockOffer(tx: Tx, offerId: string): Promise<LockedOffer | undefined> {
  const res = await tx.execute<LockedOffer>(sql`
    select id, name, price_cents, weekdays, holidays, order_types, archived_at from offers
     where tenant_id = ${TENANT} and id = ${offerId} and kind = ${DAILY_PRICE}
       for no key update
  `);
  return res.rows[0];
}

// Die CHECK `offer_items_role_ck` haelt die Rolle in `include` | `exclude`.
async function activeEntries(tx: Tx, offerId: string): Promise<StoredOfferEntry[]> {
  const res = await tx.execute<StoredOfferEntry>(sql`
    select id, item_id, size_id, role from offer_items
     where tenant_id = ${TENANT} and offer_id = ${offerId} and archived_at is null
  `);
  return res.rows;
}

const changesFields = (fields: OfferFieldsChange): boolean =>
  fields.name_changed ||
  fields.price_cents !== undefined ||
  fields.weekdays !== undefined ||
  fields.holidays !== undefined ||
  fields.order_types !== undefined;

async function writeUpdate(
  tx: Tx,
  offerId: string,
  fields: OfferFieldsChange,
  patch: OfferEntriesPatch,
  archive: readonly string[],
  deps: Clock & IdSource,
): Promise<void> {
  if (changesFields(fields)) {
    const { to } = fields;
    const upd = await tx.execute(sql`
      update offers
         set name = ${to.name}, price_cents = ${to.price_cents},
             weekdays = array[${paramList(to.weekdays)}]::integer[], holidays = ${to.holidays},
             order_types = array[${paramList(to.order_types)}]::text[]
       where tenant_id = ${TENANT} and id = ${offerId} and archived_at is null
    `);
    if (rowCountOf(upd) !== 1) throw new Error('updateOffer: Angebot trotz Sperre nicht geändert');
  }
  if (archive.length > 0) {
    const upd = await tx.execute(sql`
      update offer_items set archived_at = ${deps.now()}
       where tenant_id = ${TENANT} and offer_id = ${offerId}
         and id in (${paramList(archive)}) and archived_at is null
    `);
    if (rowCountOf(upd) !== archive.length) {
      throw new Error('updateOffer: Einträge trotz Sperre nicht archiviert');
    }
  }
  if (patch.added.length > 0) {
    const rows = patch.added.map(
      (e) =>
        sql`(${deps.newId().toLowerCase()}, ${TENANT}, ${offerId}, ${e.item_id}, ${e.size_id}, ${e.role})`,
    );
    await tx.execute(sql`
      insert into offer_items (id, tenant_id, offer_id, item_id, size_id, role)
      values ${sql.join(rows, sql`, `)}
    `);
  }
}

function payloadOf(
  offerId: string,
  data: UpdateOfferInput,
  fields: OfferFieldsChange,
  patch: OfferEntriesPatch,
): OfferUpdatedPayload {
  return {
    offer_id: offerId,
    name_changed: fields.name_changed,
    ...(fields.price_cents === undefined ? {} : { price_cents: fields.price_cents }),
    ...(fields.weekdays === undefined ? {} : { weekdays: fields.weekdays }),
    ...(fields.holidays === undefined ? {} : { holidays: fields.holidays }),
    ...(fields.order_types === undefined ? {} : { order_types: fields.order_types }),
    items_added: eventEntries(patch.added),
    items_removed: eventEntries(patch.removed),
    requested: requestOf(data),
  };
}

// Zugaenge gegen die Karte, unter den Karten-Sperren. Abgaenge brauchen die Karte nicht: Auch ein inzwischen entferntes
// Gericht laesst sich aus dem Angebot nehmen.
function checkAdditions(
  tx: Tx,
  categoryId: string | null,
  patch: OfferEntriesPatch,
): Promise<SelectionCheck> {
  if (patch.added.length === 0) return Promise.resolve<SelectionCheck>({ ok: true });
  return categoryId === null
    ? checkListEntries(tx, patch.added)
    : checkExclusions(
        tx,
        categoryId,
        null,
        patch.added.map((e) => e.item_id),
      );
}

// Eine Ablehnung vor der Sperre des Angebots beurteilt den Stand von heute. Gibt es inzwischen ein Ereignis unter dem
// Schluessel, lief die erste Anfrage gleichzeitig und hat abgeschlossen, waehrend diese hier stand (etwa bevor ein
// dritter Befehl, der auf die erste wartete, das Angebot oder die Karte aenderte): Dann gilt die erste Antwort.
async function rejectedOrRepeated(
  tx: Tx,
  data: UpdateOfferInput,
  patched: Patched,
  rejection: Rejection,
): Promise<UpdateOfferResult> {
  const key = data.idempotency_key;
  const committed = key === undefined ? undefined : await earlierUpdate(tx, key);
  return committed === undefined ? rejection : repeatAnswer(committed, data, patched);
}

export async function updateOffer(
  tx: Tx,
  input: UpdateOfferInput,
  deps: Clock & IdSource,
): Promise<UpdateOfferResult> {
  const parsed = UpdateOfferInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  // Eine Wiederholung bekommt nie einen Befund ueber den Stand von heute, etwa „gibt es schon“ fuer ihren eigenen
  // Zugang. Darum der Schluessel zuerst wie beim Anlegen, jede Ablehnung bis zur Sperre des Angebots noch einmal gegen
  // ihn (`rejectedOrRepeated`) und nach der Sperre ein drittes Mal.
  const key = data.idempotency_key;
  const patched = offerEntriesPatchOf(data);
  const earlier = key === undefined ? undefined : await earlierUpdate(tx, key);
  if (earlier !== undefined) return repeatAnswer(earlier, data, patched);
  if (!patched.ok) return patched;
  const { patch } = patched;

  const selection = await selectionOf(tx, data.offer_id);
  if (selection === undefined) return rejectedOrRepeated(tx, data, patched, NOT_FOUND);
  const role = roleOf(selection.category_id);
  if (patch.role !== null && patch.role !== role) {
    return rejectedOrRepeated(tx, data, patched, { ok: false, error: 'invalid_input' });
  }
  const check = await checkAdditions(tx, selection.category_id, patch);
  if (!check.ok) return rejectedOrRepeated(tx, data, patched, check);

  const offer = await lockOffer(tx, data.offer_id);
  // Noch einmal nach der Sperre: Lief die erste Anfrage mit diesem Schluessel gleichzeitig, hat die Wiederholung hier
  // auf sie gewartet und sieht jetzt ihr Ereignis. Sie antwortet wie die erste, statt den neuen Bestand zu beurteilen.
  const committed = key === undefined ? undefined : await earlierUpdate(tx, key);
  if (committed !== undefined) return repeatAnswer(committed, data, patched);
  if (offer === undefined || offer.archived_at !== null) return NOT_FOUND;
  const after = offerEntriesAfter(await activeEntries(tx, offer.id), patch, role);
  if (!after.ok) return after;
  const fields = offerFieldsChangeOf(offer, data);
  // Gegen den gespeicherten Stand: Nach dem Patch bleibt ein Wochentag oder der Feiertag.
  if (!hasSomeDay(fields.to)) return { ok: false, error: 'no_days' };
  if (!changesFields(fields) && patch.added.length === 0 && after.archive.length === 0) {
    return UNCHANGED;
  }

  await writeUpdate(tx, offer.id, fields, patch, after.archive, deps);
  const event = await appendOrderEvent(tx, {
    type: 'menu_offer.updated',
    actor: data.actor,
    payload: payloadOf(offer.id, data, fields, patch),
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  // Gleichzeitige Anfragen mit demselben Schluessel an dasselbe Angebot warten an der Sperre und antworten oben. Trifft
  // der Schluessel hier doch den Unique-Index (gleichzeitig fuer ein anderes Angebot oder einen anderen Befehl
  // verwendet), rollt nur der Wurf die schon geschriebene Aenderung zurueck (wie bei `createOffer`). Die Route muss
  // diesen Wurf als Konflikt (409) melden, nicht als Serverfehler, sonst wiederholt die Offline-Warteschlange endlos.
  assertRecorded(event, 'updateOffer: Ereignis wurde nicht neu aufgezeichnet');
  return CHANGED;
}
