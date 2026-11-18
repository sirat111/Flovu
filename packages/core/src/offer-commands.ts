import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateOfferInputSchema,
  OfferCreatedPayloadSchema,
  type CreateOfferInput,
  type OfferCreatedPayload,
  type OfferKind,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { lockCategories } from './menu-item-details.js';
import { offerDraftOf, type OfferDraft } from './offer-maintenance-rule.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Tagespreis-Angebote pflegen (ADR 0065 Punkt 2), nur der Inhaber. Ein Angebot ist Teil der einen Karte: Es nennt
// Kategorie, Groesse und Gerichte nur, solange es sie gibt; Unbekanntes, Entferntes und Fremdes (per RLS unsichtbar,
// dazu der Tenant-Filter an jeder Tabelle) ist nach aussen gleich `not_found`.
//
// Sperrreihenfolge wie die Karte (ADR 0054 Nachtrag): Karte → Kategorien nach ID → Gerichte nach ID → Angebot →
// Eintraege, in beiden Modi und alles geteilt (FOR SHARE), ueber `lockCategories` wie beim Umhaengen eines Gerichts.
// Die Karte zuerst: Das Verschieben einer Kategorie haelt sie exklusiv und schreibt die Kategorien in neuer Reihenfolge,
// nicht nach ID; ohne sie stuende ein Kreis offen. Entfernen einer Groesse oder Kategorie, Entfernen eines Preises,
// Umhaengen und Entfernen eines Gerichts warten, bis das Angebot steht.
//
// Was die Sperren nicht leisten: Nach dem Anlegen sehen die Karten-Befehle das Angebot nicht. Wird eine Groesse, eine
// Kategorie oder ein Gericht spaeter entfernt, bleibt das Angebot stehen und zeigt auf Entferntes. Beim Rechnen ist das
// harmlos, denn keine aktive Variante passt mehr dazu. Das ist so gewollt: Die Inhaber-Liste zeigt solche Angebote als
// unvollstaendig.
//
// Ein Preis, der nicht unter dem Kartenpreis liegt, wird angenommen; er wirkt nur nicht (ADR 0065 Punkt 3), die Seite
// warnt. Das Ereignis traegt den ganzen Anfangsstand, aber nur IDs und Zahlen, nie den Namen (ADR 0052).

const DAILY_PRICE: OfferKind = 'daily_price';

export type CreateOfferResult =
  | { readonly ok: true; readonly offerId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'invalid_input'
        | 'not_found'
        // Liste ohne Gericht.
        | 'no_items'
        | 'idempotency_key_reused';
    }
  // Die betroffenen Gerichte, sortiert; leer, wenn die Groesse des Angebots selbst nicht passt.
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

type Rejection = Exclude<CreateOfferResult, { readonly ok: true }>;
type Check = { readonly ok: true } | Rejection;

const OK: Check = { ok: true };
const NOT_FOUND: Rejection = { ok: false, error: 'not_found' };

// Werte einzeln als Parameter, durch Komma getrennt; nie ein zusammengesetzter SQL-Text.
function paramList(values: readonly (string | number)[]): ReturnType<typeof sql> {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

const sortedUnique = (ids: Iterable<string>): string[] =>
  [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

type ItemRow = { id: string; category_id: string; archived_at: Date | null };

// Gerichte nach ID geteilt gesperrt. Nur nicht entfernte zaehlen als gefunden.
async function lockItems(tx: Tx, ids: readonly string[]): Promise<Map<string, ItemRow>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<ItemRow>(sql`
    select id, category_id, archived_at from menu_items
     where tenant_id = ${TENANT} and id in (${paramList(ids)})
     order by id
       for share
  `);
  return new Map(res.rows.filter((r) => r.archived_at === null).map((r) => [r.id, r]));
}

type SizeRow = { id: string; category_id: string };

// Nicht entfernte Groessen. Gesperrt werden sie nicht: Wer eine Groesse entfernt, sperrt zuerst ihre Kategorie, und die
// ist hier schon geteilt gesperrt — sonst gehoert die Groesse nicht zum Angebot und wird abgelehnt.
async function openSizes(tx: Tx, ids: readonly string[]): Promise<Map<string, SizeRow>> {
  if (ids.length === 0) return new Map();
  const res = await tx.execute<SizeRow>(sql`
    select id, category_id from menu_category_sizes
     where tenant_id = ${TENANT} and id in (${paramList(ids)}) and archived_at is null
  `);
  return new Map(res.rows.map((r) => [r.id, r]));
}

// Kategorie mit Groesse (oder jeder Variante) und Ausnahmen.
async function checkCategorySelection(
  tx: Tx,
  draft: OfferDraft,
  categoryId: string,
): Promise<Check> {
  if (!(await lockCategories(tx, [categoryId]))) return NOT_FOUND;
  if (draft.size_id !== null) {
    const size = (await openSizes(tx, [draft.size_id])).get(draft.size_id);
    if (size === undefined) return NOT_FOUND;
    if (size.category_id !== categoryId) {
      return { ok: false, error: 'size_not_in_category', item_ids: [] };
    }
  }
  const excluded = sortedUnique(draft.entries.map((e) => e.item_id));
  const items = await lockItems(tx, excluded);
  if (items.size < excluded.length) return NOT_FOUND;
  const outside = excluded.filter((id) => items.get(id)?.category_id !== categoryId);
  if (outside.length > 0) {
    return { ok: false, error: 'exclude_outside_category', item_ids: outside };
  }
  return OK;
}

// Einzelne Gerichte, je Eintrag jede Groesse oder eine Groesse aus der Kategorie des Gerichts mit aktivem Preis.
async function checkListSelection(tx: Tx, draft: OfferDraft): Promise<Check> {
  const itemIds = sortedUnique(draft.entries.map((e) => e.item_id));
  // Erst ohne Sperre die Kategorien lesen, um sie vor den Gerichten zu sperren; danach gilt der Stand unter der Sperre.
  const first = await tx.execute<{ id: string; category_id: string }>(sql`
    select id, category_id from menu_items
     where tenant_id = ${TENANT} and id in (${paramList(itemIds)}) and archived_at is null
  `);
  if (first.rows.length < itemIds.length) return NOT_FOUND;
  if (
    !(await lockCategories(
      tx,
      first.rows.map((r) => r.category_id),
    ))
  )
    return NOT_FOUND;
  const items = await lockItems(tx, itemIds);
  // Ein Gericht, das zwischen Lesen und Sperren entfernt wurde oder die Kategorie wechselte: Beim naechsten Versuch gilt
  // der neue Stand.
  const unchanged = first.rows.every((r) => items.get(r.id)?.category_id === r.category_id);
  if (items.size < itemIds.length || !unchanged) return NOT_FOUND;

  const sized = draft.entries.filter(
    (e): e is typeof e & { readonly size_id: string } => e.size_id !== null,
  );
  if (sized.length === 0) return OK;
  const sizeIds = sortedUnique(sized.map((e) => e.size_id));
  const sizes = await openSizes(tx, sizeIds);
  if (sizes.size < sizeIds.length) return NOT_FOUND;

  const foreignSize = sized.filter(
    (e) => sizes.get(e.size_id)?.category_id !== items.get(e.item_id)?.category_id,
  );
  if (foreignSize.length > 0) {
    return {
      ok: false,
      error: 'size_not_in_category',
      item_ids: sortedUnique(foreignSize.map((e) => e.item_id)),
    };
  }

  const priced = await tx.execute<{ item_id: string; size_id: string }>(sql`
    select item_id, size_id from menu_item_variants
     where tenant_id = ${TENANT} and archived_at is null
       and item_id in (${paramList(sortedUnique(sized.map((e) => e.item_id)))})
       and size_id in (${paramList(sizeIds)})
  `);
  const has = new Set(priced.rows.map((r) => `${r.item_id}/${r.size_id}`));
  const unpriced = sized.filter((e) => !has.has(`${e.item_id}/${e.size_id}`));
  if (unpriced.length > 0) {
    return {
      ok: false,
      error: 'size_not_priced',
      item_ids: sortedUnique(unpriced.map((e) => e.item_id)),
    };
  }
  return OK;
}

// Der Anfangsstand im Ereignis: alles, was angelegt wird, ausser dem Namen.
function startOf(offerId: string, draft: OfferDraft): OfferCreatedPayload {
  return {
    offer_id: offerId,
    category_id: draft.category_id,
    size_id: draft.size_id,
    price_cents: draft.price_cents,
    weekdays: [...draft.weekdays],
    order_types: [...draft.order_types],
    active: draft.active,
    items: draft.entries.map((e) => ({
      item_id: e.item_id,
      size_id: e.size_id,
      role: e.role,
    })),
  };
}

// Eine Wiederholung ist dieselbe Anlage, wenn ihr Anfangsstand mit dem im Ereignis uebereinstimmt, Feld fuer Feld in der
// Reihenfolge des Schemas. Der Name steht bewusst nicht im Ereignis (ADR 0052); eine Wiederholung, die nur im Namen
// abweicht, bekommt das erste Angebot.
function sameStart(earlier: OfferCreatedPayload, draft: OfferDraft): boolean {
  const canonical = (start: OfferCreatedPayload) =>
    JSON.stringify(OfferCreatedPayloadSchema.parse(start));
  return canonical(startOf(earlier.offer_id, draft)) === canonical(earlier);
}

// Das Ereignis zu einem Schluessel. `other`: Der Schluessel gehoert zu einem anderen Ereignis.
async function earlierCreation(
  tx: Tx,
  key: string,
): Promise<OfferCreatedPayload | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_offer.created') return 'other';
  return OfferCreatedPayloadSchema.parse(row.payload);
}

export async function createOffer(
  tx: Tx,
  input: CreateOfferInput,
  deps: Clock & IdSource,
): Promise<CreateOfferResult> {
  const parsed = CreateOfferInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  // Der Schluessel zuerst, wie bei den Karten-Befehlen: Eine Wiederholung bekommt nie einen Pflegefehler, den die erste
  // Anfrage nicht hatte, und keinen Befund ueber die Karte von heute (die Kategorie kann inzwischen entfernt sein).
  // Verglichen wird der aufbereitete Entwurf; er ist rein und deshalb schon hier berechenbar. Laesst er sich nicht
  // bilden, war es nicht dieselbe Eingabe, denn die erste wurde angelegt.
  const earlier =
    data.idempotency_key === undefined
      ? undefined
      : await earlierCreation(tx, data.idempotency_key);
  if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
  const drafted = offerDraftOf(data);
  if (earlier !== undefined) {
    return drafted.ok && sameStart(earlier, drafted.draft)
      ? { ok: true, offerId: earlier.offer_id }
      : { ok: false, error: 'idempotency_key_reused' };
  }
  if (!drafted.ok) return drafted;
  const { draft } = drafted;

  const check =
    draft.category_id === null
      ? await checkListSelection(tx, draft)
      : await checkCategorySelection(tx, draft, draft.category_id);
  if (!check.ok) return check;

  const offerId = deps.newId().toLowerCase();
  await tx.execute(sql`
    insert into offers
      (id, tenant_id, kind, name, price_cents, weekdays, order_types, active, category_id, size_id, created_at)
    values (${offerId}, ${TENANT}, ${DAILY_PRICE}, ${draft.name}, ${draft.price_cents},
            array[${paramList(draft.weekdays)}]::integer[],
            array[${paramList(draft.order_types)}]::text[],
            ${draft.active}, ${draft.category_id}, ${draft.size_id}, ${deps.now()})
  `);
  if (draft.entries.length > 0) {
    const rows = draft.entries.map(
      (e) =>
        sql`(${deps.newId().toLowerCase()}, ${TENANT}, ${offerId}, ${e.item_id}, ${e.size_id}, ${e.role})`,
    );
    await tx.execute(sql`
      insert into offer_items (id, tenant_id, offer_id, item_id, size_id, role)
      values ${sql.join(rows, sql`, `)}
    `);
  }

  const event = await appendOrderEvent(tx, {
    type: 'menu_offer.created',
    actor: data.actor,
    payload: startOf(offerId, draft),
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  // Zwei gleichzeitige Anlagen mit demselben Schluessel: Die zweite trifft hier den Unique-Index, und nur der Wurf
  // rollt ihr schon geschriebenes Angebot zurueck (wie bei `createMenuItem`). Die Route behandelt den Wurf als
  // wiederholbar; die Wiederholung liefert dann das erste Angebot.
  assertRecorded(event, 'createOffer: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, offerId };
}
