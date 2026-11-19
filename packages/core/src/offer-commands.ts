import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ArchiveOfferInputSchema,
  CreateOfferInputSchema,
  OfferCreatedPayloadSchema,
  SetOfferActiveInputSchema,
  type ArchiveOfferInput,
  type CreateOfferInput,
  type OfferCreatedPayload,
  type OfferKind,
  type SetOfferActiveInput,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { offerDraftOf, type OfferDraft } from './offer-maintenance-rule.js';
import { checkExclusions, checkListEntries, paramList } from './offer-selection.js';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Tagespreis-Angebote pflegen (ADR 0065 Punkt 2), nur der Inhaber. Ein Angebot ist Teil der einen Karte: Es nennt
// Kategorie, Groesse und Gerichte nur, solange es sie gibt; Unbekanntes, Entferntes und Fremdes (per RLS unsichtbar,
// dazu der Tenant-Filter an jeder Tabelle) ist nach aussen gleich `not_found`.
//
// Sperrreihenfolge wie die Karte (ADR 0054 Nachtrag): Karte → Kategorien nach ID → Gerichte nach ID → Angebot →
// Eintraege, in beiden Modi und alles geteilt (FOR SHARE), ueber `lockCategories` wie beim Umhaengen eines Gerichts.
// Die Karte zuerst: Das Verschieben einer Kategorie haelt sie exklusiv und schreibt die Kategorien in neuer Reihenfolge,
// nicht nach ID; ohne sie stuende ein Kreis offen. Bis das Angebot steht, warten: das Entfernen der Kategorie, im
// Kategorie-Modus zusaetzlich das Entfernen seiner Groesse sowie Umhaengen und Entfernen der Ausnahmen; im Listen-Modus
// das Entfernen der Kategorien und Groessen der Gerichte, ihrer Preise sowie Umhaengen und Entfernen der Gerichte.
// Die uebrigen Gerichte einer Kategorie sind im Kategorie-Modus nicht gesperrt.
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
        // Weder Wochentag noch Feiertag (ADR 0065, Variante B).
        | 'no_days'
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

// Der Anfangsstand im Ereignis: alles, was angelegt wird, ausser dem Namen.
function startOf(offerId: string, draft: OfferDraft): OfferCreatedPayload {
  return {
    offer_id: offerId,
    category_id: draft.category_id,
    size_id: draft.size_id,
    price_cents: draft.price_cents,
    weekdays: [...draft.weekdays],
    holidays: draft.holidays,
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
  // Das Protokoll ist unveraenderlich: Eine Nutzlast anderer Form beweist keine Wiederholung, sie bricht aber auch
  // nicht ab — es war ein anderer Vorgang.
  const earlier = OfferCreatedPayloadSchema.safeParse(row.payload);
  return earlier.success ? earlier.data : 'other';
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
      ? await checkListEntries(tx, draft.entries)
      : await checkExclusions(
          tx,
          draft.category_id,
          draft.size_id,
          draft.entries.map((e) => e.item_id),
        );
  if (!check.ok) return check;

  const offerId = deps.newId().toLowerCase();
  await tx.execute(sql`
    insert into offers
      (id, tenant_id, kind, name, price_cents, weekdays, holidays, order_types, active, category_id, size_id,
       created_at)
    values (${offerId}, ${TENANT}, ${DAILY_PRICE}, ${draft.name}, ${draft.price_cents},
            array[${paramList(draft.weekdays)}]::integer[], ${draft.holidays},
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

// --- Ein- und Ausschalten, Entfernen --------------------------------------------------------------------------------
// Idempotent ueber den Zustand wie `setMenuItemAvailability` und `archiveMenuItem`: Der Zielzustand noch einmal ist
// `changed: false` ohne Ereignis, deshalb ohne Schluessel. Gesperrt wird nur das Angebot, denn die Karte bleibt
// unberuehrt; `updateOffer` sperrt das Angebot ebenfalls erst nach allen Karten-Sperren, Bestellungen lesen Angebote
// ohne Sperre. `FOR NO KEY UPDATE` statt `FOR UPDATE`: Eine Bestellzeile, die das Angebot per Fremdschluessel nennt
// (`order_items_tenant_offer_fk`), braucht nur `FOR KEY SHARE` und wartet so nie auf die Pflege. Entfernen heisst
// archivieren; die Eintraege bleiben stehen, denn ein entferntes Angebot rechnet nicht mehr (`readDailyPriceOffers`
// liest nur nicht entfernte), und wiederhergestellt wird nicht. Ein zweites Entfernen ist wie bei Gericht und Zone
// `changed: false`; das Angebot behaelt seinen ersten Zeitpunkt.

export type OfferStateResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' | 'not_found' };
export type SetOfferActiveResult = OfferStateResult;
export type ArchiveOfferResult = OfferStateResult;

const OFFER_INVARIANT_MESSAGE =
  'Angebotsänderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

type OfferState = { id: string; active: boolean; archived_at: Date | null };

// `undefined`: kein Angebot des eigenen Restaurants.
async function lockOfferState(tx: Tx, offerId: string): Promise<OfferState | undefined> {
  const res = await tx.execute<OfferState>(sql`
    select id, active, archived_at from offers
     where tenant_id = ${TENANT} and id = ${offerId}
       for no key update
  `);
  return res.rows[0];
}

export async function setOfferActive(
  tx: Tx,
  input: SetOfferActiveInput,
  _deps: Clock,
): Promise<SetOfferActiveResult> {
  const parsed = SetOfferActiveInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  const offer = await lockOfferState(tx, data.offer_id);
  if (offer === undefined || offer.archived_at !== null) return { ok: false, error: 'not_found' };
  if (offer.active === data.active) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update offers set active = ${data.active}
     where tenant_id = ${TENANT} and id = ${offer.id} and archived_at is null
  `);
  assertAffected(upd, OFFER_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_offer.active_changed',
    actor: data.actor,
    payload: { offer_id: offer.id, active: data.active },
  });
  return { ok: true, changed: true };
}

export async function archiveOffer(
  tx: Tx,
  input: ArchiveOfferInput,
  deps: Clock,
): Promise<ArchiveOfferResult> {
  const parsed = ArchiveOfferInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  const offer = await lockOfferState(tx, data.offer_id);
  if (offer === undefined) return { ok: false, error: 'not_found' };
  if (offer.archived_at !== null) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update offers set archived_at = ${deps.now()}
     where tenant_id = ${TENANT} and id = ${offer.id} and archived_at is null
  `);
  assertAffected(upd, OFFER_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_offer.archived',
    actor: data.actor,
    payload: { offer_id: offer.id },
  });
  return { ok: true, changed: true };
}
