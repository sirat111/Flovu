import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AmendOrderInputSchema,
  OrderStatusSchema,
  TaxRateSchema,
  type AmendOrderInput,
  type AmendOrderResult,
  type AmendOrderWarning,
  type CreateOrderItem,
  type DeliveryAddress,
  type OrderStatus,
} from '@fluvo/schemas';
import { mayAmend } from './amend-right.js';
import { cashCollectionExists } from './collection-fact.js';
import { resolveDeliveryTerms } from './delivery-terms.js';
import type { Clock, IdSource } from './menu-item-commands.js';
import { resolveOrderLines } from './order-lines.js';
import {
  applyDeliveryFee,
  exceedsOrderLimits,
  freezeOrderLines,
  type FrozenOrder,
} from './order-pricing.js';

// Kern-Befehl `amendOrder` (AP-023, Plan B4/B5; FA-11, K3 Runde 56/64, K5 Runde 57, ADR 0022). Aendert
// Positionen und/oder die Bestellart einer offenen, unbezahlten Bestellung: der SERVER rechnet Summen,
// Liefergebuehr, Zone und Mindestbestellwert neu ([FEST 5]) und legt eine NEUE Fassung an (append-only),
// ohne etwas zu ueberschreiben. KEIN Statuswechsel. Transaktion/Uhr/ID hereingereicht; den Tenant setzt
// der Aufrufer ueber `withTenant`. Ablauf in EINER Transaktion:
//  1. Zod am Eingang (`.strict()`-Union) → `invalid_input`.
//  2. Bestellzeile `select … for update` sperren (serialisiert gleichzeitige Aenderungen, ADR 0022
//     Punkt 6) → unbekannt/fremd (RLS) `not_found`.
//  3. Idempotenz-Vorabpruefung ueber `order_events.idempotency_key`: schon angewandt → `{changed:false}`
//     (keine zweite Fassung, kein zweites Ereignis) — VOR dem Schreiben, damit keine Waisen entstehen.
//  4. `mayAmend` (abgeleitete Menge + „Zahlung erfasst") → `not_amendable` (nie stumm).
//  5. Positionen aufloesen (neu via order-lines.ts ODER die gueltige Fassung kopieren bei reinem
//     Bestellartwechsel, ADR 0022 Punkt 8) → `not_found`/`item_unavailable`/`price_missing`/
//     `invalid_input`.
//  6. Lieferbedingungen fuer die NEUE Bestellart: Wechsel zu Lieferung mit Adresse → delivery-terms.ts
//     (`outside_delivery_area`/`delivery_unavailable`/`closed`); bleibt Lieferung → bestehende Zone/
//     Gebuehr behalten. Unterschreitung des Mindestbestellwerts → WARNUNG `below_minimum_order`, ABER
//     gespeichert (anders als createOrder, FA-11-T17/T18).
//  7. Schreiben: neue `order_items`-Fassung, `order_revisions`-Zeile, Adresse per Upsert (nie im
//     Ereignis), bedingtes `UPDATE orders … WHERE status = from AND current_revision = alt`, genau ein
//     `order.amended` (von/nach-Summe + von/nach-Fassung, personenfrei).
//
// Erwartbare Faelle sind typisierte Ergebnisse; geworfen wird nur Unerwartetes.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

type OrderTypeValue = 'delivery' | 'pickup' | 'takeaway';

type OrderRow = {
  status: string;
  current_revision: string | number;
  order_type: string;
  total_cents: string | number;
  delivery_zone_id: string | null;
  delivery_fee_cents: string | number | null;
};

type ItemRow = {
  position_no: string | number;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  quantity: string | number;
  unit_price_cents: string | number;
  tax_rate: string;
  tax_cents: string | number | null;
  options_snapshot: unknown;
  line_total_cents: string | number;
};

// Eine zu schreibende Position der neuen Fassung (aus neuer Aufloesung ODER aus der kopierten Fassung).
type LineToWrite = {
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly variant_name_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly tax_rate: string;
  readonly tax_cents: number | null;
  readonly options_snapshot: unknown;
  readonly line_total_cents: number;
};

type Rejected = Extract<AmendOrderResult, { ok: false }>;

// Die Spalte traegt den CHECK auf die Literal-Werte; parse verengt den Typ ohne `as`-Cast.
function parseOrderType(value: string): OrderTypeValue {
  if (value === 'delivery' || value === 'pickup' || value === 'takeaway') return value;
  throw new Error('amendOrder: unbekannte Bestellart am Kopf');
}

// Liest die Positionen der gueltigen Fassung (reiner Bestellartwechsel: Positionen werden kopiert).
async function readRevisionLines(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly LineToWrite[]> {
  const res = await tx.execute<ItemRow>(sql`
    select position_no, item_name_snapshot, variant_name_snapshot, quantity, unit_price_cents,
           tax_rate, tax_cents, options_snapshot, line_total_cents
      from order_items
     where order_id = ${orderId} and revision = ${revision}
     order by position_no
  `);
  return res.rows.map((r) => ({
    position_no: Number(r.position_no),
    item_name_snapshot: r.item_name_snapshot,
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
// `frozen` ist IMMER gesetzt — darauf prueft die Obergrenze NACH der Liefergebuehr (wie createOrder;
// Pruefrunde 1 SOLLTE 8). Auch der Kopier-Pfad braucht die Pruefung: ein Wechsel zu Lieferung legt eine
// Gebuehr auf die Summe, die einen sonst gueltigen Abhol-Stand ueber die Gesamtobergrenze schieben kann
// (Pruefrunde 2 Punkt 2) — „bereits gueltig" gilt also NICHT fuer die Gesamtsumme mit neuer Gebuehr.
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
    if ('ok' in resolved) return resolved;
    const frozen = freezeOrderLines(resolved);
    const lines = frozen.lines.map((line, index) => ({
      position_no: index + 1,
      item_name_snapshot: line.item_name,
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
  // Kopier-Pfad (reiner Bestellartwechsel): die Fassung VERBATIM kopieren (die geschriebenen Zeilen
  // bleiben `lines`, Snapshot-Reihenfolge unveraendert). Fuer die Obergrenzen-Pruefung wird ein
  // FrozenOrder aus denselben Zeilen gebaut. Die Extra-Aufpreise (`options`) werden hier bewusst NICHT
  // rekonstruiert: die Einzelpreise stammen aus einer bereits geprueften Fassung (≤ Einzelpreis-Grenze)
  // — relevant ist allein die GESAMTSUMME mit neuer Gebuehr (im Hauptfluss nach `applyDeliveryFee`).
  const lines = await readRevisionLines(tx, orderId, currentRevision);
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  const frozen: FrozenOrder = {
    lines: lines.map((l) => ({
      item_name: l.item_name_snapshot,
      variant_name: l.variant_name_snapshot,
      quantity: l.quantity,
      unit_price_cents: l.unit_price_cents,
      tax_rate: TaxRateSchema.parse(l.tax_rate),
      tax_cents: l.tax_cents ?? 0,
      options_snapshot: [],
      line_total_cents: l.line_total_cents,
    })),
    subtotal_cents: subtotal,
    total_cents: subtotal,
    tax_cents: lines.reduce((sum, line) => sum + (line.tax_cents ?? 0), 0),
  };
  return { lines, subtotal_cents: subtotal, frozen };
}

// Leitet die `below_minimum_order`-Warnung aus einem GESPEICHERTEN Fassungs-Stand ab (fuer den
// idempotenten Replay, Pruefrunde 1 SOLLTE 3): nur bei Lieferung und wenn der Warenwert der Fassung
// unter dem aktuellen Mindestbestellwert ihrer Zone liegt (Gebuehr zaehlt nicht, FA-11-T18).
// Invariantenbrueche werden LAUT geworfen — symmetrisch zum Live-Pfad `resolveDeliveryForAmend` und
// NICHT still als `[]` verschluckt (Pruefrunde 2 Punkt 1). Meldungen personenfrei (nur IDs).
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
  // Abholung/Mitnehmen: keine Liefer-Warnung (kein Invariantenbruch).
  if (row.order_type !== 'delivery') return [];
  if (row.delivery_zone_id === null) {
    throw new Error('amendOrder: Lieferfassung ohne Zone (Invariante)');
  }
  const zoneRes = await tx.execute<{ min_order_cents: string | number | null }>(
    sql`select min_order_cents from delivery_zones where id = ${row.delivery_zone_id}`,
  );
  const minRaw = zoneRes.rows[0]?.min_order_cents;
  if (minRaw === null || minRaw === undefined) {
    throw new Error('amendOrder: Zone ohne Mindestbestellwert (Invariante)');
  }
  return Number(row.subtotal_cents) < Number(minRaw) ? ['below_minimum_order'] : [];
}

// Lieferbedingungen (Zone/Gebuehr/Mindestwert) fuer die NEUE Bestellart; traegt die Projektionswerte
// fuer den Kopf und etwaige Warnungen. Nicht-Lieferung → keine Gebuehr/Zone.
type DeliveryOutcome = {
  readonly order_type: OrderTypeValue;
  readonly delivery_zone_id: string | null;
  readonly delivery_fee_cents: number | null;
  readonly total_cents: number;
  readonly warnings: readonly AmendOrderWarning[];
};

async function resolveDeliveryForAmend(
  tx: Tx,
  newType: OrderTypeValue,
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
      total_cents: subtotal,
      warnings: [],
    };
  }

  let zoneId: string | null;
  let feeCents: number | null;
  let minOrderCents: number;
  if (newAddress !== undefined) {
    // Wechsel zu Lieferung / neue Adresse → Zone/Gebuehr/Oeffnung neu aufloesen.
    const tenantRes = await tx.execute<{ timezone: string }>(
      sql`select timezone from tenants where id = ${TENANT}`,
    );
    const tz = tenantRes.rows[0]?.timezone;
    if (tz === undefined) throw new Error('amendOrder: Tenant-Zeitzone nicht lesbar');
    const terms = await resolveDeliveryTerms(tx, newAddress, tz, now);
    if ('ok' in terms) return terms;
    zoneId = terms.zone_id;
    feeCents = terms.delivery_fee_cents;
    minOrderCents = terms.min_order_cents;
  } else {
    // Reine Positionsaenderung an einer bestehenden Lieferung → Zone und Gebuehr bleiben EINGEFROREN
    // (die Adresse hat sich nicht geaendert ⇒ die Zone auch nicht; in dieser Scheibe bewusst, keine
    // Neuzuordnung ohne Adressaenderung). Nur der Mindestbestellwert wird fuer die Warnung LIVE aus der
    // Zone gelesen — ein geloeschte Zone waere eine Invariantenverletzung (der zusammengesetzte FK
    // orders → delivery_zones schuetzt davor); der Wurf unten ist daher als „kann nicht eintreten"
    // akzeptiert (Pruefrunde 1 SOLLTE 11/KANN 11).
    zoneId = current.delivery_zone_id;
    feeCents = current.delivery_fee_cents === null ? null : Number(current.delivery_fee_cents);
    if (zoneId === null) throw new Error('amendOrder: Lieferbestellung ohne Zone (Invariante)');
    const zoneRes = await tx.execute<{ min_order_cents: string | number | null }>(
      sql`select min_order_cents from delivery_zones where id = ${zoneId}`,
    );
    const minRaw = zoneRes.rows[0]?.min_order_cents;
    if (minRaw === null || minRaw === undefined) {
      throw new Error('amendOrder: Zone ohne Mindestbestellwert (Invariante)');
    }
    minOrderCents = Number(minRaw);
  }

  // Unterschreitung des Mindestbestellwerts (nur Warenwert, OHNE Gebuehr — FA-11-T18): WARNEN, aber
  // speichern (FA-11-T17, anders als createOrder, das ablehnt).
  const warnings: AmendOrderWarning[] = subtotal < minOrderCents ? ['below_minimum_order'] : [];
  return {
    order_type: 'delivery',
    delivery_zone_id: zoneId,
    delivery_fee_cents: feeCents,
    total_cents: subtotal + (feeCents ?? 0),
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

  // Optionale Felder einmal aus der Union herausziehen (Variante ohne Bestellartwechsel hat sie nicht).
  const inputOrderType: OrderTypeValue | undefined =
    'order_type' in data ? data.order_type : undefined;
  const inputAddress: DeliveryAddress | undefined =
    'delivery_address' in data ? data.delivery_address : undefined;

  const orderRes = await tx.execute<OrderRow>(sql`
    select status, current_revision, order_type, total_cents, delivery_zone_id, delivery_fee_cents
      from orders where id = ${data.order_id} for update
  `);
  const order = orderRes.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };
  const from = OrderStatusSchema.parse(order.status);
  const currentRevision = Number(order.current_revision);
  const fromTotalCents = Number(order.total_cents);

  // Idempotenz-Vorabpruefung ueber den Schluessel — eingegrenzt auf DIESE Bestellung UND
  // `order.amended` (Pruefrunde 1 SOLLTE 2). Treffer mit abweichender Bestellung/Art bedeutet: der
  // Schluessel ist fuer ein ANDERES Ereignis vergeben → Programmierfehler, laut werfen (gleiche
  // Semantik wie appendOrderEvent.findExisting), NICHT still `changed:false`. Beim echten Replay wird
  // die `below_minimum_order`-Warnung aus dem gespeicherten Stand neu abgeleitet (SOLLTE 3).
  const dup = await tx.execute<{ order_id: string | null; type: string }>(
    sql`select order_id, type from order_events where idempotency_key = ${data.idempotency_key} limit 1`,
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

  // Zahlungsstand serverseitig ableiten (B3, ADR 0023 Punkt 2): existiert eine Kassierung dieser
  // Bestellung (unter der gehaltenen `FOR UPDATE`-Sperre)? `mayAmend` (Boolean-Eingang) bleibt unveraendert.
  const paymentRecorded = await cashCollectionExists(tx, data.order_id);
  if (mayAmend({ status: from, payment_recorded: paymentRecorded }) === 'not_amendable') {
    return { ok: false, error: 'not_amendable' };
  }

  const resolvedLines = await resolveAmendedLines(tx, data.order_id, data.items, currentRevision);
  if ('ok' in resolvedLines) return resolvedLines;

  const newType: OrderTypeValue = inputOrderType ?? parseOrderType(order.order_type);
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

  // Obergrenzen NACH der Liefergebuehr pruefen (wie createOrder, Pruefrunde 1 SOLLTE 8) — fuer BEIDE
  // Pfade (Pruefrunde 2 Punkt 2): auch ein reiner Bestellartwechsel zu Lieferung kann durch die Gebuehr
  // die Gesamtobergrenze reissen.
  const withFee =
    delivery.delivery_fee_cents !== null
      ? applyDeliveryFee(resolvedLines.frozen, delivery.delivery_fee_cents)
      : resolvedLines.frozen;
  if (exceedsOrderLimits(withFee)) return { ok: false, error: 'invalid_input' };

  const newRevision = currentRevision + 1;

  // Neue Positions-Fassung anfuegen (order_items ist append-only; Fassung < newRevision bleibt).
  for (const line of resolvedLines.lines) {
    await tx.execute(sql`
      insert into order_items
        (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
         variant_name_snapshot, quantity, unit_price_cents, tax_rate, tax_cents,
         options_snapshot, line_total_cents)
      values
        (${deps.newId()}, ${TENANT}, ${data.order_id}, ${newRevision}, ${line.position_no},
         ${line.item_name_snapshot}, ${line.variant_name_snapshot}, ${line.quantity},
         ${line.unit_price_cents}, ${line.tax_rate}, ${line.tax_cents},
         ${JSON.stringify(line.options_snapshot ?? [])}::jsonb, ${line.line_total_cents})
    `);
  }

  // Kopf-Stand der neuen Fassung (append-only, ADR 0022 Punkt 7).
  await tx.execute(sql`
    insert into order_revisions
      (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
       total_cents, delivery_zone_id, created_by, created_at)
    values
      (${deps.newId()}, ${TENANT}, ${data.order_id}, ${newRevision}, ${delivery.order_type},
       ${resolvedLines.subtotal_cents}, ${delivery.delivery_fee_cents}, ${delivery.total_cents},
       ${delivery.delivery_zone_id}, ${data.actor}, ${now})
  `);

  // Adresse (Klasse a) nur bei Wechsel zu Lieferung mit neuer Adresse — per Upsert (die a-Zeile kann
  // fehlen); NIE im Ereignis (security.md, [FEST 8]).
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

  // Bedingtes UPDATE des Kopfes (Projektion der gueltigen Fassung). WHERE status = from AND
  // current_revision = alt: eine parallel durchgerutschte Aenderung/Statuskante wuerde nicht
  // uebergeschrieben (ADR 0022 Punkt 6). 0 Zeilen trotz Sperre = verletzte Invariante → laut werfen.
  const upd = await tx.execute(sql`
    update orders set
      order_type = ${delivery.order_type},
      current_revision = ${newRevision},
      subtotal_cents = ${resolvedLines.subtotal_cents},
      total_cents = ${delivery.total_cents},
      delivery_fee_cents = ${delivery.delivery_fee_cents},
      delivery_zone_id = ${delivery.delivery_zone_id}
    where id = ${data.order_id} and status = ${from} and current_revision = ${currentRevision}
  `);
  if ((upd.rowCount ?? 0) === 0) {
    throw new Error('amendOrder: Kopf-UPDATE ohne Wirkung trotz Sperre (Invariante verletzt)');
  }

  // Genau ein Ereignis, Payload personenfrei: nur Fassungen und von/nach-Summe ([FEST 7/8]).
  const event = await appendOrderEvent(tx, {
    type: 'order.amended',
    order_id: data.order_id,
    actor: data.actor,
    payload: {
      from_revision: currentRevision,
      to_revision: newRevision,
      from_total_cents: fromTotalCents,
      to_total_cents: delivery.total_cents,
    },
    idempotency_key: data.idempotency_key,
  });
  if (event.status !== 'recorded') {
    throw new Error('amendOrder: order.amended wurde nicht neu aufgezeichnet');
  }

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
