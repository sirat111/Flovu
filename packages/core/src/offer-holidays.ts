import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AddOfferHolidayInputSchema,
  latestOfferHolidayDate,
  OfferHolidayEventPayloadSchema,
  RemoveOfferHolidayInputSchema,
  type AddOfferHolidayInput,
  type OfferHolidayEventPayload,
  type RemoveOfferHolidayInput,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { businessDayContext } from './order-list-rows.js';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Feiertage fuer Angebote eintragen und entfernen (ADR 0065, Variante B), nur der Inhaber auf der Seite der Angebote.
// Ein Feiertag ist eine eigene Tatsache neben den Schliesstagen: An diesem Geschaeftstag gelten zusaetzlich die
// Angebote mit Feiertags-Geltung. Die Befehle beruehren nur `offer_holidays`, nie Angebote, Karte oder Bestellungen;
// deshalb gibt es keine Sperrreihenfolge mit der Angebotspflege, die einen Kreis schliessen koennte. Bestellungen lesen
// Feiertage ohne Sperre und frieren ihren Preis ein; ein spaeter eingetragener oder entfernter Feiertag erreicht sie
// nicht.
//
// Die Ereignisse tragen nur Kennung und Datum, nie die Bezeichnung (ADR 0052); das Protokoll liest sie beim Anzeigen.

export type AddOfferHolidayResult =
  | { readonly ok: true; readonly holidayId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'invalid_input'
        // Am Datum steht schon ein nicht entfernter Eintrag.
        | 'holiday_exists'
        // Das Datum liegt vor dem laufenden Geschaeftstag des Restaurants.
        | 'date_in_past'
        // Das Datum liegt mehr als `MAX_OFFER_HOLIDAY_YEARS_AHEAD` Jahre nach dem laufenden Geschaeftstag.
        | 'date_too_far'
        | 'idempotency_key_reused';
    };

export type RemoveOfferHolidayResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' | 'not_found' };

const REUSED = { ok: false, error: 'idempotency_key_reused' } as const;

// Eingetragen hat immer eine Person (`created_by` ist Pflicht und zeigt auf `users`); ein Akteur ohne Person darf es
// nicht.
function userIdOf(actor: string): string | null {
  return actor.startsWith('user:') ? actor.slice('user:'.length) : null;
}

// Das Ereignis zu einem Schluessel. `other`: Er gehoert zu einem anderen Ereignis oder hat eine andere Form.
async function earlierAddition(
  tx: Tx,
  key: string,
): Promise<OfferHolidayEventPayload | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'offer_holiday.added') return 'other';
  const earlier = OfferHolidayEventPayloadSchema.safeParse(row.payload);
  return earlier.success ? earlier.data : 'other';
}

// Eine Wiederholung ist derselbe Auftrag, wenn sie dasselbe Datum nennt. Die Bezeichnung steht nicht im Ereignis; eine
// Wiederholung, die nur darin abweicht, bekommt wie beim Anlegen eines Angebots die erste Antwort.
function repeatAnswer(
  earlier: OfferHolidayEventPayload | 'other',
  date: string,
): AddOfferHolidayResult {
  if (earlier === 'other' || earlier.holiday_date !== date) return REUSED;
  return { ok: true, holidayId: earlier.holiday_id };
}

export async function addOfferHoliday(
  tx: Tx,
  input: AddOfferHolidayInput,
  deps: Clock & IdSource,
): Promise<AddOfferHolidayResult> {
  const parsed = AddOfferHolidayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };
  const createdBy = userIdOf(data.actor);
  if (createdBy === null) return { ok: false, error: 'forbidden' };

  // Der Schluessel zuerst: Eine Wiederholung bekommt nie einen Befund ueber heute, etwa „gibt es schon“ fuer ihren
  // eigenen Eintrag oder „vergangen“, weil der Tag inzwischen vorbei ist.
  const key = data.idempotency_key;
  const earlier = key === undefined ? undefined : await earlierAddition(tx, key);
  if (earlier !== undefined) return repeatAnswer(earlier, data.holiday_date);

  const { businessDate } = await businessDayContext(tx, deps.now());
  if (data.holiday_date < businessDate) return { ok: false, error: 'date_in_past' };
  if (data.holiday_date > latestOfferHolidayDate(businessDate))
    return { ok: false, error: 'date_too_far' };

  // Gleichzeitige Eintraege fuer dasselbe Datum entscheidet der Teil-Index `offer_holidays_tenant_date_uq`: Die zweite
  // Anfrage wartet auf die erste und schreibt dann nichts, statt am Index zu scheitern.
  const holidayId = deps.newId().toLowerCase();
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into offer_holidays (id, tenant_id, holiday_date, label, created_by, created_at)
    values (${holidayId}, ${TENANT}, ${data.holiday_date}::date, ${data.label ?? null},
            ${createdBy}::uuid, ${deps.now()})
    on conflict (tenant_id, holiday_date) where archived_at is null do nothing
    returning id
  `);
  if (inserted.rows.length === 0) {
    // Lief derselbe Schluessel gleichzeitig, hat diese Anfrage auf die erste gewartet und sieht jetzt ihr Ereignis.
    const committed = key === undefined ? undefined : await earlierAddition(tx, key);
    if (committed !== undefined) return repeatAnswer(committed, data.holiday_date);
    return { ok: false, error: 'holiday_exists' };
  }

  const event = await appendOrderEvent(tx, {
    type: 'offer_holiday.added',
    actor: data.actor,
    payload: { holiday_id: holidayId, holiday_date: data.holiday_date },
    ...(key === undefined ? {} : { idempotency_key: key }),
  });
  // Derselbe Schluessel gleichzeitig fuer ein anderes Datum oder einen anderen Befehl: Nur der Wurf rollt den schon
  // geschriebenen Eintrag zurueck (wie bei `createOffer`); die Route meldet ihn als wiederholbaren Konflikt.
  assertRecorded(event, 'addOfferHoliday: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, holidayId };
}

// Entfernen archiviert; ein zweites Entfernen ist `changed: false` ohne Ereignis, wie bei einem Angebot. Ein entfernter
// Eintrag kommt nicht zurueck; dasselbe Datum laesst sich neu eintragen.
export async function removeOfferHoliday(
  tx: Tx,
  input: RemoveOfferHolidayInput,
  deps: Clock,
): Promise<RemoveOfferHolidayResult> {
  const parsed = RemoveOfferHolidayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  const res = await tx.execute<{ id: string; holiday_date: string; archived: boolean }>(sql`
    select id, holiday_date::text as holiday_date, archived_at is not null as archived
      from offer_holidays
     where tenant_id = ${TENANT} and id = ${data.holiday_id}
       for no key update
  `);
  const holiday = res.rows[0];
  if (holiday === undefined) return { ok: false, error: 'not_found' };
  if (holiday.archived) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update offer_holidays set archived_at = ${deps.now()}
     where tenant_id = ${TENANT} and id = ${holiday.id} and archived_at is null
  `);
  assertAffected(upd, 'Feiertag trotz Zeilensperre nicht entfernt (Invariante verletzt)');
  await appendOrderEvent(tx, {
    type: 'offer_holiday.removed',
    actor: data.actor,
    payload: { holiday_id: holiday.id, holiday_date: holiday.holiday_date },
  });
  return { ok: true, changed: true };
}
