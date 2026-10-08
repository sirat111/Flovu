import { appendOrderEvent, pgError, sql, type Tx } from '@fluvo/db';
import {
  CreateOrderInputSchema,
  type CreateOrderInput,
  type CreateOrderResult,
  type OrderStatus,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { requireContactName } from './contact-name-rule.js';
import { resolveDeliveryTerms, type DeliveryTerms } from './delivery-terms.js';
import type { Clock, IdSource } from './menu-item-commands.js';
import { resolveOrderLines } from './order-lines.js';
import {
  applyDeliveryFee,
  exceedsOrderLimits,
  freezeOrderLines,
  meetsMinimumOrder,
} from './order-pricing.js';

// Der EINE Eingang fuer Bestellungen ([FEST 3], AP-019, ADR 0020): Telefon-KI, Annahme von Hand und
// spaeter die Website rufen denselben Befehl. `channel` wird nur gespeichert und ins Ereignis
// geschrieben — die Logik verzweigt nie danach; `actor` kommt aus der Eingabe und wird nie aus dem
// Kanal abgeleitet (architect-Entscheidung 5). Transaktion `tx`, Uhr `now` und ID-Erzeuger `newId`
// werden hereingereicht; den Tenant setzt der Aufrufer ueber `withTenant`.
//
// Ablauf in der einen Transaktion:
//  1. Zod-Union am Eingang (`delivery` mit Adresse, pickup/takeaway strikt ohne) → `invalid_input`.
//  2. Vorab-Lesung nach `idempotency_key` → Treffer: bestehende Bestellung zurueck, nichts geschrieben.
//  3. Tenant-Einstellungen (Zeitzone, Tagesgrenze, Namenspflicht) → `name_required`.
//  4. Nur `delivery`: Lieferpruefung (delivery-terms.ts, Verzweigung an der BESTELLART, nie am Kanal) →
//     `outside_delivery_area` | `delivery_unavailable` | `closed`. ZUERST, damit die Reihenfolge der
//     Ablehnungen (Liefer- vor Positions-Fehler) stabil bleibt.
//  5. Positionen/Extras aufloesen (order-lines.ts) → `not_found` | `item_unavailable` | `price_missing`.
//  6. Preise einfrieren (order-pricing.ts); bei Lieferung Mindestbestellwert gegen den WARENWERT
//     (`below_minimum_order`) und Gebuehr auf die Gesamtsumme; Obergrenzen → `invalid_input`.
//  7.–9. In einem SAVEPOINT: Bestellnummer aus `order_counters`, Inserts `orders`/`order_items`
//     (Fassung 1)/`order_revisions` (Kopf-Stand der Fassung 1, AP-023)/`order_customer_details`, genau
//     ein `order.created`. Kollidiert der Idempotenz-Schluessel, rollt der SAVEPOINT alles zurueck und
//     die bestehende Bestellung wird nachgelesen: „erster gewinnt".
//
// Erwartbare Faelle sind typisierte Ergebnisse; geworfen wird nur Unerwartetes. Keine Personendaten in
// Ereignis-Payload oder Fehlermeldungen — die Lieferadresse steht ausschliesslich in
// `order_customer_details.delivery_*`.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;
const UNIQUE_VIOLATION = '23505';
const IDEMPOTENCY_UNIQUE_CONSTRAINT = 'orders_tenant_idempotency_uq';

// Type-Alias (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist. `status` als Literal-Union: Die Spalte traegt einen CHECK auf genau diese Werte, der
// Projektionstyp ist also eine Zusicherung, kein Cast — der Treiber liefert `unknown`-Zeilen.
type ExistingOrderRow = { id: string; order_number: string; status: OrderStatus };
type TenantSettingsRow = {
  timezone: string;
  require_name_takeaway: boolean;
  business_day_cutoff: string;
};
type CounterRow = { next_order_number: string | number };

type CreatedOrder = Extract<CreateOrderResult, { ok: true }>;

// Liest die Bestellung zu einem Idempotenz-Schluessel (RLS: nur der eigene Tenant). In dieser Scheibe
// ist `received` der einzige erreichbare Zustand; ein anderer Wert waere eine verletzte Invariante.
async function findByIdempotencyKey(tx: Tx, key: string): Promise<CreatedOrder | undefined> {
  const res = await tx.execute<ExistingOrderRow>(
    sql`select id, order_number, status from orders where idempotency_key = ${key}`,
  );
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.status !== 'received') {
    throw new Error('createOrder: bestehende Bestellung zum Schluessel hat unerwarteten Status');
  }
  return { ok: true, order_id: row.id, order_number: row.order_number, status: 'received' };
}

// Zieht die naechste Bestellnummer des Tenants. Die Zaehlerzeile entsteht beim ersten Mal; das UPDATE
// sperrt die Zeile bis zum Transaktionsende und serialisiert so die Vergabe. Die Spalte traegt die
// NAECHSTE Nummer, vergeben wird also der Wert vor dem Hochzaehlen.
async function nextOrderNumber(tx: Tx): Promise<string> {
  await tx.execute(
    sql`insert into order_counters (tenant_id) values (${TENANT}) on conflict (tenant_id) do nothing`,
  );
  const res = await tx.execute<CounterRow>(sql`
    update order_counters set next_order_number = next_order_number + 1
    where tenant_id = ${TENANT}
    returning next_order_number - 1 as next_order_number
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('createOrder: Bestellnummern-Zaehler ohne Zeile');
  return String(row.next_order_number);
}

export async function createOrder(
  tx: Tx,
  input: CreateOrderInput,
  deps: Clock & IdSource,
): Promise<CreateOrderResult> {
  const parsed = CreateOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const existing = await findByIdempotencyKey(tx, data.idempotency_key);
  if (existing !== undefined) return existing;

  const tenantRes = await tx.execute<TenantSettingsRow>(
    sql`select timezone, require_name_takeaway, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) {
    throw new Error('createOrder: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)');
  }
  if (
    requireContactName(data.order_type, tenant.require_name_takeaway) &&
    data.contact_name === undefined
  ) {
    return { ok: false, error: 'name_required' };
  }

  const now = deps.now();
  // Verzweigung an der Bestellart (Union-Diskriminator), nie am Kanal ([FEST 3]).
  const address = data.order_type === 'delivery' ? data.delivery_address : undefined;
  let terms: DeliveryTerms | undefined;
  if (address !== undefined) {
    const resolved = await resolveDeliveryTerms(tx, address, tenant.timezone, now);
    if ('ok' in resolved) return resolved;
    terms = resolved;
  }

  const resolvedLines = await resolveOrderLines(tx, data.items);
  if ('ok' in resolvedLines) return resolvedLines;

  let frozen = freezeOrderLines(resolvedLines);
  if (terms !== undefined) {
    // Mindestbestellwert gegen den Warenwert OHNE Gebuehr (FA-01 9a); erst danach die Gebuehr drauf.
    if (!meetsMinimumOrder(frozen, terms.min_order_cents)) {
      return { ok: false, error: 'below_minimum_order' };
    }
    frozen = applyDeliveryFee(frozen, terms.delivery_fee_cents);
  }
  if (exceedsOrderLimits(frozen)) return { ok: false, error: 'invalid_input' };

  const businessDate = businessDateFor(now, tenant.timezone, tenant.business_day_cutoff);
  const orderId = deps.newId();
  // Klasse-a-Zeile nur, wenn irgendeine Personenangabe vorliegt (ADR 0016, Runde 57): ohne Angaben
  // gibt es spaeter nichts zu loeschen. Die Lieferadresse ist Klasse a → bei Lieferung immer.
  const hasCustomerDetails =
    address !== undefined ||
    data.contact_name !== undefined ||
    data.contact_phone !== undefined ||
    data.note !== undefined;

  try {
    return await tx.transaction(async (sp) => {
      const orderNumber = await nextOrderNumber(sp);

      await sp.execute(sql`
        insert into orders
          (id, tenant_id, order_number, order_type, status, current_revision, business_date,
           is_preorder, is_test, channel, acknowledged, subtotal_cents, total_cents,
           delivery_zone_id, delivery_fee_cents, idempotency_key, created_at)
        values
          (${orderId}, ${TENANT}, ${orderNumber}, ${data.order_type}, 'received', 1, ${businessDate},
           false, false, ${data.channel}, false, ${frozen.subtotal_cents}, ${frozen.total_cents},
           ${terms?.zone_id ?? null}, ${terms?.delivery_fee_cents ?? null},
           ${data.idempotency_key}, ${now})
      `);

      let positionNo = 1;
      for (const line of frozen.lines) {
        await sp.execute(sql`
          insert into order_items
            (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
             variant_name_snapshot, quantity, unit_price_cents, tax_rate, tax_cents,
             options_snapshot, line_total_cents)
          values
            (${deps.newId()}, ${TENANT}, ${orderId}, 1, ${positionNo}, ${line.item_name},
             ${line.variant_name}, ${line.quantity}, ${line.unit_price_cents}, ${line.tax_rate},
             ${line.tax_cents}, ${JSON.stringify(line.options_snapshot)}::jsonb,
             ${line.line_total_cents})
        `);
        positionNo += 1;
      }

      // Kopf-Stand der Fassung 1 (AP-023, ADR 0022 Punkt 7): append-only, ein Bon-Stand je Fassung.
      // `created_by` traegt die Actor-ID (personenfrei), nicht einen Namen.
      await sp.execute(sql`
        insert into order_revisions
          (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
           total_cents, delivery_zone_id, created_by, created_at)
        values
          (${deps.newId()}, ${TENANT}, ${orderId}, 1, ${data.order_type}, ${frozen.subtotal_cents},
           ${terms?.delivery_fee_cents ?? null}, ${frozen.total_cents}, ${terms?.zone_id ?? null},
           ${data.actor}, ${now})
      `);

      if (hasCustomerDetails) {
        await sp.execute(sql`
          insert into order_customer_details
            (order_id, tenant_id, contact_name, contact_phone, note,
             delivery_street, delivery_house_number, delivery_postal_code,
             delivery_city_district, delivery_floor)
          values
            (${orderId}, ${TENANT}, ${data.contact_name ?? null}, ${data.contact_phone ?? null},
             ${data.note ?? null}, ${address?.street ?? null}, ${address?.house_number ?? null},
             ${address?.postal_code ?? null}, ${address?.city_district ?? null},
             ${address?.floor ?? null})
        `);
      }

      // Genau ein Ereignis, Payload personenfrei: nur IDs und betriebliche Werte — niemals Name,
      // Telefon, Notiz oder Adresse ([FEST 7/8]).
      const event = await appendOrderEvent(sp, {
        type: 'order.created',
        order_id: orderId,
        actor: data.actor,
        payload: {
          order_number: orderNumber,
          order_type: data.order_type,
          channel: data.channel,
          item_count: frozen.lines.length,
          subtotal_cents: frozen.subtotal_cents,
          total_cents: frozen.total_cents,
        },
      });
      // Heute unerreichbar (ohne idempotency_key am Ereignis gibt es kein `already_recorded`); schuetzt
      // davor, dass eine kuenftige Idempotenz am Ereignis eine neue Bestellung ohne eigenes
      // `order.created` stillschweigend durchwinkt.
      if (event.status !== 'recorded') {
        throw new Error('createOrder: order.created wurde nicht neu aufgezeichnet');
      }

      return { ok: true, order_id: orderId, order_number: orderNumber, status: 'received' };
    });
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === UNIQUE_VIOLATION && constraint === IDEMPOTENCY_UNIQUE_CONSTRAINT) {
      const winner = await findByIdempotencyKey(tx, data.idempotency_key);
      if (winner === undefined) {
        throw new Error('createOrder: Idempotenz-Kollision, aber Bestellung nicht gefunden');
      }
      return winner;
    }
    throw error;
  }
}
