import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AmendOrderInputSchema,
  BusinessDateSchema,
  isCarriedLine,
  OrderStatusSchema,
  OrderTypeSchema,
  TaxRateSchema,
  type AmendOrderInput,
  type AmendOrderItem,
  type AmendOrderResult,
  type AmendOrderWarning,
  type ComboRejection,
  type DeliveryAddress,
  type OrderStatus,
  type OrderType,
} from '@fluvo/schemas';
import { mayAmend } from './amend-right.js';
import { cashCollectionExists } from './collection-fact.js';
import { resolveDeliveryTerms } from './delivery-terms.js';
import type { Clock, IdSource } from './deps.js';
import { positionNotesFromItems, readPositionNotes } from './order-item-notes.js';
import { readRevision, resolveAmendLines, type AmendLineRequest } from './amend-lines.js';
import type { OfferDay } from './offer-pricing.js';
import { computedTotalOf, exceedsOrderLimits, type LimitCheckedOrder } from './order-pricing.js';
import {
  type RevisionComboGroup,
  type RevisionLine,
  comboEventOf,
  revisionGroupsFrom,
  revisionLinesFrom,
  writeOrderRevision,
} from './order-revision-write.js';
import { assertAffected, assertRecorded, keyUseOf, TENANT } from './sql-helpers.js';

// Aendert Positionen und/oder Bestellart einer offenen, unbezahlten Bestellung. Nichts wird
// ueberschrieben: jede Aenderung legt eine neue Fassung an (order_items/order_revisions sind
// append-only), der Kopf in `orders` ist nur die Projektion der gueltigen Fassung. Kein Statuswechsel.
// Unterschreitet die Aenderung den Mindestbestellwert, wird sie trotzdem gespeichert und nur gewarnt —
// anders als createOrder, das ablehnt (FA-11, ADR 0022).

type OrderRow = {
  status: string;
  current_revision: string | number;
  order_type: string;
  total_cents: string | number;
  manual_total_cents: string | number | null;
  delivery_zone_id: string | null;
  delivery_fee_cents: string | number | null;
  business_date: string;
};

type Rejected = Extract<AmendOrderResult, { ok: false }>;

// Ein Verweis nennt nur Position und Menge; die Notiz geht getrennt in die Positionsnotizen.
function requestOf(item: AmendOrderItem): AmendLineRequest {
  return isCarriedLine(item)
    ? { kind: 'carried', from_position_no: item.from_position_no, quantity: item.quantity }
    : { kind: 'priced', item };
}

// Positionen der neuen Fassung: aus der Eingabe (uebernommene Positionen eingefroren, alle anderen neu bepreist)
// ODER die gueltige Fassung als Ganzes kopiert.
// `frozen` ist auch im Kopier-Pfad gesetzt, weil ein Wechsel zu Lieferung eine Gebuehr aufschlaegt, die
// einen sonst gueltigen Abhol-Stand ueber die Gesamtobergrenze schieben kann.
type ResolvedLines = {
  readonly lines: readonly RevisionLine[];
  // Alle Kombi-Gruppen der neuen Fassung: im Kopier-Pfad die der gueltigen Fassung, sonst die uebernommenen und die
  // neu gewaehlten.
  readonly comboGroups: readonly RevisionComboGroup[];
  // Eine abgelehnte neue Wahl. Sie zaehlt erst nach dem Liefergebiet, in derselben Reihenfolge wie das Urteil der
  // Vorschau (`createOrderVerdict`).
  readonly comboRejection: ComboRejection | null;
  readonly subtotal_cents: number;
  readonly frozen: LimitCheckedOrder;
};
async function resolveAmendedLines(
  tx: Tx,
  data: Pick<AmendOrderInput, 'order_id' | 'items' | 'combos' | 'actor'>,
  currentRevision: number,
  on: OfferDay,
): Promise<ResolvedLines | Rejected> {
  const orderId = data.order_id;
  if (data.items !== undefined) {
    // Eine neue Wahl von Kombis nimmt nur neue Positionen; uebernommene Gruppen gehen als Ganzes mit.
    const resolved = await resolveAmendLines(
      tx,
      orderId,
      currentRevision,
      { lines: data.items.map(requestOf), combos: data.combos ?? [], actor: data.actor },
      on,
    );
    if (!resolved.ok) {
      // Ein Verweis ins Leere ist ein Fehler der Eingabe, keine Auskunft ueber die Karte.
      if (resolved.error === 'carried_position_missing')
        return { ok: false, error: 'invalid_input' };
      if (resolved.error === 'combo_partially_carried') return resolved;
      return { ok: false, error: resolved.error };
    }
    return {
      lines: revisionLinesFrom(resolved.order.lines),
      comboGroups: resolved.combos.ok ? revisionGroupsFrom(resolved.combos.groups) : [],
      comboRejection: resolved.combos.ok ? null : resolved.combos,
      subtotal_cents: resolved.order.subtotal_cents,
      frozen: resolved.order,
    };
  }
  // Kopier-Pfad (reiner Bestellartwechsel): die Fassung unveraendert uebernehmen, auch Weglassungen und
  // Ausgleich (ADR 0049). Die Extras werden fuer `frozen` bewusst nicht rekonstruiert: die Einzelpreise stammen aus einer bereits geprueften
  // Fassung, neu zu pruefen ist allein die Gesamtsumme mit Gebuehr.
  const { lines, comboGroups } = await readRevision(tx, orderId, currentRevision);
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  const frozen: LimitCheckedOrder = {
    lines: lines.map((l) => ({
      item_name: l.item_name_snapshot,
      item_number: l.item_number_snapshot,
      variant_name: l.variant_name_snapshot,
      quantity: l.quantity,
      unit_price_cents: l.unit_price_cents,
      tax_rate: TaxRateSchema.parse(l.tax_rate),
    })),
    total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: null }),
  };
  return { lines, comboGroups, comboRejection: null, subtotal_cents: subtotal, frozen };
}

// Beim idempotenten Replay muss dieselbe Warnung zurueckkommen wie beim ersten Lauf, daher aus der
// gespeicherten Fassung abgeleitet. Warenwert ohne Gebuehr zaehlt (FA-11). Invariantenbrueche werden
// geworfen wie im Live-Pfad, nicht als `[]` verschluckt.
async function deriveWarnings(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly AmendOrderWarning[]> {
  const res = await tx.execute<{
    order_type: string;
    subtotal_cents: string | number;
    delivery_zone_id: string | null;
  }>(sql`
    select order_type, subtotal_cents, delivery_zone_id
      from order_revisions
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
  `);
  const row = res.rows[0];
  // Die Fassungszeile wurde beim ersten Lauf geschrieben und steht unter der Bestellzeilensperre.
  if (row === undefined) throw new Error('amendOrder: Fassungszeile fehlt (Invariante)');
  if (row.order_type !== 'delivery') return [];
  const minOrderCents = await readZoneMinOrderCents(tx, row.delivery_zone_id);
  return Number(row.subtotal_cents) < minOrderCents ? ['below_minimum_order'] : [];
}

// Eine Lieferung ohne Zone oder eine Zone ohne Mindestbestellwert ist eine verletzte Invariante (der
// zusammengesetzte FK orders → delivery_zones schuetzt davor), daher wird geworfen.
async function readZoneMinOrderCents(tx: Tx, zoneId: string | null): Promise<number> {
  if (zoneId === null) throw new Error('amendOrder: Lieferung ohne Zone (Invariante)');
  const zoneRes = await tx.execute<{ min_order_cents: string | number | null }>(
    sql`select min_order_cents from delivery_zones where tenant_id = ${TENANT} and id = ${zoneId}`,
  );
  const minRaw = zoneRes.rows[0]?.min_order_cents;
  if (minRaw === null || minRaw === undefined) {
    throw new Error('amendOrder: Zone ohne Mindestbestellwert (Invariante)');
  }
  return Number(minRaw);
}

type DeliveryOutcome = {
  readonly order_type: OrderType;
  readonly delivery_zone_id: string | null;
  readonly delivery_fee_cents: number | null;
  readonly total_cents: number;
  readonly warnings: readonly AmendOrderWarning[];
};

// Erst das Liefergebiet, dann eine abgelehnte neue Kombi-Wahl: dieselbe Reihenfolge wie das Urteil der Vorschau
// (`createOrderVerdict`), damit Speichern und Vorschau denselben Code nennen.
async function deliveryThenCombo(
  tx: Tx,
  newType: OrderType,
  newAddress: DeliveryAddress | undefined,
  current: OrderRow,
  lines: ResolvedLines,
): Promise<DeliveryOutcome | Rejected> {
  const delivery = await resolveDeliveryForAmend(
    tx,
    newType,
    newAddress,
    current,
    lines.subtotal_cents,
  );
  if ('ok' in delivery) return delivery;
  return lines.comboRejection ?? delivery;
}

async function resolveDeliveryForAmend(
  tx: Tx,
  newType: OrderType,
  newAddress: DeliveryAddress | undefined,
  current: OrderRow,
  subtotal: number,
): Promise<DeliveryOutcome | Rejected> {
  if (newType !== 'delivery') {
    return {
      order_type: newType,
      delivery_zone_id: null,
      delivery_fee_cents: null,
      total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: null }),
      warnings: [],
    };
  }

  let zoneId: string | null;
  let feeCents: number | null;
  let minOrderCents: number;
  if (newAddress !== undefined) {
    const resolved = await resolveDeliveryTerms(tx, newAddress);
    if (!resolved.ok) return resolved;
    const terms = resolved.terms;
    zoneId = terms.zone_id;
    feeCents = terms.delivery_fee_cents;
    minOrderCents = terms.min_order_cents;
  } else {
    // Ohne neue Adresse bleibt die Zone dieselbe, also bleiben Zone und Gebuehr eingefroren. Nur der
    // Mindestbestellwert wird fuer die Warnung aktuell aus der Zone gelesen.
    zoneId = current.delivery_zone_id;
    feeCents = current.delivery_fee_cents === null ? null : Number(current.delivery_fee_cents);
    minOrderCents = await readZoneMinOrderCents(tx, zoneId);
  }

  // Warenwert ohne Gebuehr; nur warnen, nicht ablehnen (FA-11).
  const warnings: AmendOrderWarning[] = subtotal < minOrderCents ? ['below_minimum_order'] : [];
  return {
    order_type: 'delivery',
    delivery_zone_id: zoneId,
    delivery_fee_cents: feeCents,
    total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: feeCents }),
    warnings,
  };
}

// Ob die geschickte Adresse von der gespeicherten abweicht, verglichen mit denselben Werten, die das Upsert schreibt.
// Fehlt die Zeile oder eine Angabe, ist auch das eine Änderung: Auf dem Bon stand dann keine vollständige Adresse.
// Gelesen unter der Sperre der Bestellung; der Tenant-Filter ist die zweite Sicherung neben RLS (Regel 6).
async function addressDiffers(
  tx: Tx,
  orderId: string,
  address: DeliveryAddress | undefined,
): Promise<boolean> {
  if (address === undefined) return false;
  const res = await tx.execute<{ same: boolean }>(sql`
    select (delivery_street, delivery_house_number, delivery_postal_code, delivery_city_district,
            delivery_floor)
           is not distinct from
           (${address.street}::text, ${address.house_number}::text, ${address.postal_code}::text,
            ${address.city_district ?? null}::text, ${address.floor ?? null}::text) as same
      from order_customer_details
     where tenant_id = ${TENANT} and order_id = ${orderId}
  `);
  return res.rows[0]?.same !== true;
}

export async function amendOrder(
  tx: Tx,
  input: AmendOrderInput,
  deps: Clock & IdSource,
): Promise<AmendOrderResult> {
  const parsed = AmendOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const inputOrderType: OrderType | undefined = 'order_type' in data ? data.order_type : undefined;
  const inputAddress: DeliveryAddress | undefined =
    'delivery_address' in data ? data.delivery_address : undefined;

  // Die Zeilensperre serialisiert gleichzeitige Aenderungen derselben Bestellung. Der Tenant-Filter ist
  // die zweite Sicherung neben RLS (Regel 6).
  const orderRes = await tx.execute<OrderRow>(sql`
    select status, current_revision, order_type, total_cents, manual_total_cents, delivery_zone_id,
           delivery_fee_cents, business_date::text as business_date
      from orders where tenant_id = ${TENANT} and id = ${data.order_id} for update
  `);
  const order = orderRes.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };
  const from = OrderStatusSchema.parse(order.status);
  const currentRevision = Number(order.current_revision);
  // Zahlbar vorher: der gesetzte Gesamtpreis, falls es einen gibt (ADR 0048).
  const fromTotalCents = Number(order.total_cents);
  // Einen gesetzten Gesamtpreis beim Aendern zu behalten oder neu zu setzen, gibt es noch nicht: er
  // entfaellt ausdruecklich, die neue Fassung traegt die berechnete Summe (ADR 0048).
  const manualTotalCleared = order.manual_total_cents !== null;

  // Idempotenz VOR dem Schreiben pruefen, damit beim Replay keine verwaiste Fassung entsteht. Ein
  // Schluessel einer anderen Bestellung oder Ereignisart ist keine Wiederholung und wird abgelehnt, nicht
  // als `changed:false` verschluckt.
  const keyUse = await keyUseOf(tx, data.idempotency_key, 'order.amended', data.order_id);
  if (keyUse === 'other') return { ok: false, error: 'idempotency_key_reused' };
  if (keyUse === 'same') {
    return {
      ok: true,
      order_id: data.order_id,
      revision: currentRevision,
      status: from,
      changed: false,
      warnings: await deriveWarnings(tx, data.order_id, currentRevision),
    };
  }

  // Der Zahlungsstand wird serverseitig aus einer vorhandenen Kassierung abgeleitet, nie vom Client
  // uebernommen (ADR 0023).
  const paymentRecorded = await cashCollectionExists(tx, data.order_id);
  if (mayAmend({ status: from, payment_recorded: paymentRecorded }) === 'not_amendable') {
    return { ok: false, error: 'not_amendable' };
  }

  // Unter der Sperre und nach der Wiederholungs-Pruefung: Eine Wiederholung traefe sonst auf die Fassung, die
  // sie selbst angelegt hat. Nach `not_amendable`, weil es bei einer beendeten Bestellung nichts neu zu laden gibt.
  if (data.expected_revision !== undefined && data.expected_revision !== currentRevision) {
    return { ok: false, error: 'revision_changed' };
  }

  const newType: OrderType = inputOrderType ?? OrderTypeSchema.parse(order.order_type);
  // Der Tagespreis gilt am Geschaeftstag der Bestellung, nicht am Tag der Aenderung, und fuer die Bestellart nach der
  // Aenderung (ADR 0065 Punkt 5). Die Belegspalte ist unveraenderlich (ADR 0022 Punkt 3).
  const on: OfferDay = {
    business_date: BusinessDateSchema.parse(order.business_date),
    order_type: newType,
  };
  const resolvedLines = await resolveAmendedLines(tx, data, currentRevision, on);
  if ('ok' in resolvedLines) return resolvedLines;

  const now = deps.now();
  const delivery = await deliveryThenCombo(tx, newType, inputAddress, order, resolvedLines);
  if ('ok' in delivery) return delivery;

  // Obergrenzen erst nach der Gebuehr pruefen: auch ein reiner Wechsel zu Lieferung kann die
  // Gesamtobergrenze reissen. Geprueft wird genau die Summe, die die neue Fassung traegt.
  const withFee: LimitCheckedOrder = {
    ...resolvedLines.frozen,
    total_cents: delivery.total_cents,
  };
  if (exceedsOrderLimits(withFee)) return { ok: false, error: 'invalid_input' };

  const newRevision = currentRevision + 1;
  // Notizen der neuen Fassung: aus der Eingabe, beim reinen Bestellartwechsel aus der gueltigen
  // Fassung kopiert (E3). Die alte Fassung behaelt ihre Notizen.
  const positionNotes =
    data.items !== undefined
      ? positionNotesFromItems(data.items)
      : await readPositionNotes(tx, data.order_id, currentRevision);

  await writeOrderRevision(tx, deps, {
    orderId: data.order_id,
    revision: newRevision,
    lines: resolvedLines.lines,
    comboGroups: resolvedLines.comboGroups,
    positionNotes,
    orderType: delivery.order_type,
    subtotalCents: resolvedLines.subtotal_cents,
    deliveryFeeCents: delivery.delivery_fee_cents,
    totalCents: delivery.total_cents,
    manualTotalCents: null,
    deliveryZoneId: delivery.delivery_zone_id,
    actor: data.actor,
    now,
  });

  const addressChanged = await addressDiffers(tx, data.order_id, inputAddress);
  // Upsert, weil die Klasse-a-Zeile bei einer Bestellung ohne Personenangaben noch fehlen kann. Die
  // Adresse steht nur hier, nie im Ereignis.
  if (inputAddress !== undefined) {
    await tx.execute(sql`
      insert into order_customer_details
        (order_id, tenant_id, delivery_street, delivery_house_number, delivery_postal_code,
         delivery_city_district, delivery_floor)
      values
        (${data.order_id}, ${TENANT}, ${inputAddress.street}, ${inputAddress.house_number},
         ${inputAddress.postal_code}, ${inputAddress.city_district ?? null},
         ${inputAddress.floor ?? null})
      on conflict (order_id) do update set
        delivery_street = ${inputAddress.street},
        delivery_house_number = ${inputAddress.house_number},
        delivery_postal_code = ${inputAddress.postal_code},
        delivery_city_district = ${inputAddress.city_district ?? null},
        delivery_floor = ${inputAddress.floor ?? null}
    `);
  }

  // Die Bedingung auf Status und Fassung verhindert, dass eine parallel durchgerutschte Aenderung
  // ueberschrieben wird; 0 Zeilen trotz Sperre ist eine verletzte Invariante.
  const upd = await tx.execute(sql`
    update orders set
      order_type = ${delivery.order_type},
      current_revision = ${newRevision},
      subtotal_cents = ${resolvedLines.subtotal_cents},
      total_cents = ${delivery.total_cents},
      manual_total_cents = null,
      delivery_fee_cents = ${delivery.delivery_fee_cents},
      delivery_zone_id = ${delivery.delivery_zone_id}
    where tenant_id = ${TENANT} and id = ${data.order_id} and status = ${from}
      and current_revision = ${currentRevision}
  `);
  assertAffected(upd, 'amendOrder: Kopf-UPDATE ohne Wirkung trotz Sperre (Invariante verletzt)');

  // Payload personenfrei: nur Fassungen, Summen und Kombi-Angebote. Beide Summen sind zahlbar.
  const event = await appendOrderEvent(tx, {
    type: 'order.amended',
    order_id: data.order_id,
    actor: data.actor,
    payload: {
      from_revision: currentRevision,
      to_revision: newRevision,
      from_total_cents: fromTotalCents,
      to_total_cents: delivery.total_cents,
      // Nur die Anzahl, nie der Notiztext (Klasse a).
      positions_with_note: positionNotes.length,
      manual_total_cleared: manualTotalCleared,
      // Alle Gruppen der neuen Fassung, uebernommene wie neue: nur Zahl und Angebots-IDs.
      combo_groups: comboEventOf(resolvedLines.comboGroups),
      // Nur das Merkmal, nie die Adresse: Ein Pflicht-Hinweis für den Fahrer-Bon braucht es (ADR 0022 Punkt 9).
      address_changed: addressChanged,
    },
    idempotency_key: data.idempotency_key,
  });
  assertRecorded(event, 'amendOrder: order.amended wurde nicht neu aufgezeichnet');

  const status: OrderStatus = from;
  return {
    ok: true,
    order_id: data.order_id,
    revision: newRevision,
    status,
    changed: true,
    warnings: delivery.warnings,
  };
}
