import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AmendOrderInputSchema,
  OrderStatusSchema,
  OrderTypeSchema,
  TaxRateSchema,
  type AmendOrderInput,
  type AmendOrderResult,
  type AmendOrderWarning,
  type CreateOrderItem,
  type DeliveryAddress,
  type OrderStatus,
  type OrderType,
} from '@fluvo/schemas';
import { mayAmend } from './amend-right.js';
import { cashCollectionExists } from './collection-fact.js';
import { resolveDeliveryTerms } from './delivery-terms.js';
import type { Clock, IdSource } from './deps.js';
import {
  positionNotesFromItems,
  readPositionNotes,
  writePositionNotes,
} from './order-item-notes.js';
import { resolveOrderLines } from './order-lines.js';
import {
  computedTotalOf,
  exceedsOrderLimits,
  freezeOrderLines,
  type FrozenOrder,
} from './order-pricing.js';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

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
};

type ItemRow = {
  position_no: string | number;
  item_name_snapshot: string;
  item_number_snapshot: string | null;
  variant_name_snapshot: string | null;
  quantity: string | number;
  unit_price_cents: string | number;
  tax_rate: string;
  tax_cents: string | number | null;
  options_snapshot: unknown;
  line_total_cents: string | number;
};

type LineToWrite = {
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly item_number_snapshot: string | null;
  readonly variant_name_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly tax_rate: string;
  readonly tax_cents: number | null;
  readonly options_snapshot: unknown;
  readonly line_total_cents: number;
};

type Rejected = Extract<AmendOrderResult, { ok: false }>;

async function readRevisionLines(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly LineToWrite[]> {
  const res = await tx.execute<ItemRow>(sql`
    select position_no, item_name_snapshot, item_number_snapshot, variant_name_snapshot, quantity,
           unit_price_cents, tax_rate, tax_cents, options_snapshot, line_total_cents
      from order_items
     where order_id = ${orderId} and revision = ${revision}
     order by position_no
  `);
  return res.rows.map((r) => ({
    position_no: Number(r.position_no),
    item_name_snapshot: r.item_name_snapshot,
    item_number_snapshot: r.item_number_snapshot,
    variant_name_snapshot: r.variant_name_snapshot,
    quantity: Number(r.quantity),
    unit_price_cents: Number(r.unit_price_cents),
    tax_rate: r.tax_rate,
    tax_cents: r.tax_cents === null ? null : Number(r.tax_cents),
    options_snapshot: r.options_snapshot,
    line_total_cents: Number(r.line_total_cents),
  }));
}

// Positionen der neuen Fassung: aus der Eingabe neu bepreisen ODER die gueltige Fassung kopieren.
// `frozen` ist auch im Kopier-Pfad gesetzt, weil ein Wechsel zu Lieferung eine Gebuehr aufschlaegt, die
// einen sonst gueltigen Abhol-Stand ueber die Gesamtobergrenze schieben kann.
type ResolvedLines = {
  readonly lines: readonly LineToWrite[];
  readonly subtotal_cents: number;
  readonly frozen: FrozenOrder;
};
async function resolveAmendedLines(
  tx: Tx,
  orderId: string,
  items: readonly CreateOrderItem[] | undefined,
  currentRevision: number,
): Promise<ResolvedLines | Rejected> {
  if (items !== undefined) {
    const resolved = await resolveOrderLines(tx, items);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const frozen = freezeOrderLines(resolved.lines);
    const lines = frozen.lines.map((line, index) => ({
      position_no: index + 1,
      item_name_snapshot: line.item_name,
      item_number_snapshot: line.item_number ?? null,
      variant_name_snapshot: line.variant_name,
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
      tax_rate: line.tax_rate,
      tax_cents: line.tax_cents,
      options_snapshot: line.options_snapshot,
      line_total_cents: line.line_total_cents,
    }));
    return { lines, subtotal_cents: frozen.subtotal_cents, frozen };
  }
  // Kopier-Pfad (reiner Bestellartwechsel): die Fassung unveraendert uebernehmen. Die Extras werden
  // fuer `frozen` bewusst nicht rekonstruiert: die Einzelpreise stammen aus einer bereits geprueften
  // Fassung, neu zu pruefen ist allein die Gesamtsumme mit Gebuehr.
  const lines = await readRevisionLines(tx, orderId, currentRevision);
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  const frozen: FrozenOrder = {
    lines: lines.map((l) => ({
      item_name: l.item_name_snapshot,
      item_number: l.item_number_snapshot,
      variant_name: l.variant_name_snapshot,
      quantity: l.quantity,
      unit_price_cents: l.unit_price_cents,
      tax_rate: TaxRateSchema.parse(l.tax_rate),
      tax_cents: l.tax_cents ?? 0,
      options_snapshot: [],
      line_total_cents: l.line_total_cents,
    })),
    subtotal_cents: subtotal,
    total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: null }),
    tax_cents: lines.reduce((sum, line) => sum + (line.tax_cents ?? 0), 0),
  };
  return { lines, subtotal_cents: subtotal, frozen };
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
      from order_revisions where order_id = ${orderId} and revision = ${revision}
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
    sql`select min_order_cents from delivery_zones where id = ${zoneId}`,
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

async function resolveDeliveryForAmend(
  tx: Tx,
  newType: OrderType,
  newAddress: DeliveryAddress | undefined,
  current: OrderRow,
  subtotal: number,
  now: Date,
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
    const tenantRes = await tx.execute<{ timezone: string }>(
      sql`select timezone from tenants where id = ${TENANT}`,
    );
    const tz = tenantRes.rows[0]?.timezone;
    if (tz === undefined) throw new Error('amendOrder: Tenant-Zeitzone nicht lesbar');
    const resolved = await resolveDeliveryTerms(tx, newAddress, tz, now);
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

  // Die Zeilensperre serialisiert gleichzeitige Aenderungen derselben Bestellung.
  const orderRes = await tx.execute<OrderRow>(sql`
    select status, current_revision, order_type, total_cents, manual_total_cents, delivery_zone_id,
           delivery_fee_cents
      from orders where id = ${data.order_id} for update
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
  // Treffer fuer eine andere Bestellung oder Ereignisart ist ein Programmierfehler und wird geworfen
  // (wie in appendOrderEvent), nicht als `changed:false` verschluckt.
  const dup = await tx.execute<{ order_id: string | null; type: string }>(
    // Der Tenant-Filter ist die zweite Sicherung neben RLS (Regel 6).
    sql`select order_id, type from order_events
         where tenant_id = ${TENANT} and idempotency_key = ${data.idempotency_key} limit 1`,
  );
  const dupRow = dup.rows[0];
  if (dupRow !== undefined) {
    if (dupRow.type !== 'order.amended' || dupRow.order_id !== data.order_id) {
      throw new Error('amendOrder: idempotency_key bereits für ein anderes Ereignis verwendet');
    }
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

  const resolvedLines = await resolveAmendedLines(tx, data.order_id, data.items, currentRevision);
  if ('ok' in resolvedLines) return resolvedLines;

  const newType: OrderType = inputOrderType ?? OrderTypeSchema.parse(order.order_type);
  const now = deps.now();
  const delivery = await resolveDeliveryForAmend(
    tx,
    newType,
    inputAddress,
    order,
    resolvedLines.subtotal_cents,
    now,
  );
  if ('ok' in delivery) return delivery;

  // Obergrenzen erst nach der Gebuehr pruefen: auch ein reiner Wechsel zu Lieferung kann die
  // Gesamtobergrenze reissen. Geprueft wird genau die Summe, die die neue Fassung traegt.
  const withFee: FrozenOrder = { ...resolvedLines.frozen, total_cents: delivery.total_cents };
  if (exceedsOrderLimits(withFee)) return { ok: false, error: 'invalid_input' };

  const newRevision = currentRevision + 1;
  // Notizen der neuen Fassung: aus der Eingabe, beim reinen Bestellartwechsel aus der gueltigen
  // Fassung kopiert (E3). Die alte Fassung behaelt ihre Notizen.
  const positionNotes =
    data.items !== undefined
      ? positionNotesFromItems(data.items)
      : await readPositionNotes(tx, data.order_id, currentRevision);

  for (const line of resolvedLines.lines) {
    await tx.execute(sql`
      insert into order_items
        (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
         item_number_snapshot, variant_name_snapshot, quantity, unit_price_cents, tax_rate,
         tax_cents, options_snapshot, line_total_cents)
      values
        (${deps.newId()}, ${TENANT}, ${data.order_id}, ${newRevision}, ${line.position_no},
         ${line.item_name_snapshot}, ${line.item_number_snapshot}, ${line.variant_name_snapshot},
         ${line.quantity}, ${line.unit_price_cents}, ${line.tax_rate}, ${line.tax_cents},
         ${JSON.stringify(line.options_snapshot ?? [])}::jsonb, ${line.line_total_cents})
    `);
  }

  await writePositionNotes(tx, data.order_id, newRevision, positionNotes);

  await tx.execute(sql`
    insert into order_revisions
      (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
       total_cents, manual_total_cents, delivery_zone_id, created_by, created_at)
    values
      (${deps.newId()}, ${TENANT}, ${data.order_id}, ${newRevision}, ${delivery.order_type},
       ${resolvedLines.subtotal_cents}, ${delivery.delivery_fee_cents}, ${delivery.total_cents},
       null, ${delivery.delivery_zone_id}, ${data.actor}, ${now})
  `);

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
    where id = ${data.order_id} and status = ${from} and current_revision = ${currentRevision}
  `);
  assertAffected(upd, 'amendOrder: Kopf-UPDATE ohne Wirkung trotz Sperre (Invariante verletzt)');

  // Payload personenfrei: nur Fassungen und Summen. Beide Summen sind zahlbar.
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
