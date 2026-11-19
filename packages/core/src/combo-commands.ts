import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ComboOfferCreatedPayloadSchema,
  CreateComboOfferInputSchema,
  type ComboOfferCreatedPayload,
  type CreateComboOfferInput,
  type OfferKind,
} from '@fluvo/schemas';
import { checkComboComponents, insertComboComponents } from './combo-components.js';
import {
  comboDraftOf,
  componentPayloadOf,
  type ComboDraft,
  type ComboOfferRejection,
} from './combo-maintenance-rule.js';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { paramList } from './offer-selection.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Kombi-Angebote anlegen (ADR 0065, Nachtrag 2026-11-19), nur der Inhaber, nach dem Muster des Tagespreises
// (`createOffer`): Die Kombi ist eine Zeile von `offers` der Art `combo` ohne eigene Auswahl; ihre Bestandteile, deren
// Gerichte und die inklusiven Belaege stehen in den Tabellen der Migration 0045. Alles in der Transaktion des Aufrufers
// (`withTenant`). Unbekanntes, Entferntes und Fremdes ist nach aussen gleich `not_found`.
//
// Sperren wie beim Tagespreis: Karte → Kategorien nach ID → Gerichte nach ID, geteilt, ueber alle Bestandteile zugleich
// (`checkComboComponents`). Ein Kombipreis, der nicht unter der Summe der Kartenpreise liegt, wird angenommen; er wirkt
// nur nicht (ADR 0065, Bauannahme). Das Ereignis traegt den ganzen Anfangsstand, aber nur IDs und Zahlen: weder den
// Namen der Kombi noch die Namen der Belaege (ADR 0052).

const COMBO: OfferKind = 'combo';

export type CreateComboOfferResult =
  { readonly ok: true; readonly offerId: string } | ComboOfferRejection;

// Der Anfangsstand im Ereignis, Feld fuer Feld in der Reihenfolge des Schemas.
function startOf(offerId: string, draft: ComboDraft): ComboOfferCreatedPayload {
  return {
    offer_id: offerId,
    price_cents: draft.price_cents,
    weekdays: [...draft.weekdays],
    holidays: draft.holidays,
    order_types: [...draft.order_types],
    active: draft.active,
    kind: 'combo',
    components: draft.components.map(componentPayloadOf),
  };
}

// Eine Wiederholung ist dieselbe Anlage, wenn ihr Anfangsstand mit dem im Ereignis uebereinstimmt. Namen stehen bewusst
// nicht im Ereignis (ADR 0052); andere Belag-Namen erkennt die Pruefsumme, nur ein anderer Kombi-Name bleibt unerkannt.
function sameStart(earlier: ComboOfferCreatedPayload, draft: ComboDraft): boolean {
  const canonical = (start: ComboOfferCreatedPayload) =>
    JSON.stringify(ComboOfferCreatedPayloadSchema.parse(start));
  return canonical(startOf(earlier.offer_id, draft)) === canonical(earlier);
}

// Das Ereignis zu einem Schluessel. `other`: Er gehoert zu einem anderen Ereignis, auch zu einem Tagespreis.
async function earlierCreation(
  tx: Tx,
  key: string,
): Promise<ComboOfferCreatedPayload | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_offer.created') return 'other';
  const earlier = ComboOfferCreatedPayloadSchema.safeParse(row.payload);
  return earlier.success ? earlier.data : 'other';
}

export async function createComboOffer(
  tx: Tx,
  input: CreateComboOfferInput,
  deps: Clock & IdSource,
): Promise<CreateComboOfferResult> {
  const parsed = CreateComboOfferInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_offers').ok) return { ok: false, error: 'forbidden' };

  // Der Schluessel zuerst, wie beim Tagespreis: Eine Wiederholung bekommt nie einen Befund ueber die Karte von heute.
  // Der Entwurf ist rein und deshalb schon hier berechenbar; laesst er sich nicht bilden, war es nicht dieselbe Eingabe.
  const earlier =
    data.idempotency_key === undefined
      ? undefined
      : await earlierCreation(tx, data.idempotency_key);
  if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
  const drafted = comboDraftOf(data);
  if (earlier !== undefined) {
    return drafted.ok && sameStart(earlier, drafted.draft)
      ? { ok: true, offerId: earlier.offer_id }
      : { ok: false, error: 'idempotency_key_reused' };
  }
  if (!drafted.ok) return drafted;
  const { draft } = drafted;

  const check = await checkComboComponents(tx, draft.components);
  if (!check.ok) return check;

  const offerId = deps.newId().toLowerCase();
  await tx.execute(sql`
    insert into offers
      (id, tenant_id, kind, name, price_cents, weekdays, holidays, order_types, active, category_id, size_id,
       created_at)
    values (${offerId}, ${TENANT}, ${COMBO}, ${draft.name}, ${draft.price_cents},
            array[${paramList(draft.weekdays)}]::integer[], ${draft.holidays},
            array[${paramList(draft.order_types)}]::text[],
            ${draft.active}, null, null, ${deps.now()})
  `);
  await insertComboComponents(tx, offerId, draft.components, deps);

  const event = await appendOrderEvent(tx, {
    type: 'menu_offer.created',
    actor: data.actor,
    payload: startOf(offerId, draft),
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  // Zwei gleichzeitige Anlagen mit demselben Schluessel: Die zweite trifft hier den Unique-Index, und nur der Wurf
  // rollt ihre schon geschriebene Kombi zurueck (wie bei `createOffer`).
  assertRecorded(event, 'createComboOffer: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, offerId };
}
