import { appendOrderEvent, pgError, sql, type Tx } from '@fluvo/db';
import {
  CreateOrderInputSchema,
  TaxRateSchema,
  type CreateOrderInput,
  type CreateOrderResult,
  type OrderStatus,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { requireContactName } from './contact-name-rule.js';
import type { Clock, IdSource } from './menu-item-commands.js';
import { exceedsOrderLimits, freezeOrderLines, type OrderLineInput } from './order-pricing.js';

// Der EINE Eingang fuer Bestellungen ([FEST 3], AP-019, ADR 0020): Telefon-KI, Annahme von Hand und
// spaeter die Website rufen denselben Befehl. `channel` wird nur gespeichert und ins Ereignis
// geschrieben — die Logik verzweigt nie danach; `actor` kommt aus der Eingabe und wird nie aus dem
// Kanal abgeleitet (architect-Entscheidung 5). Transaktion `tx`, Uhr `now` und ID-Erzeuger `newId`
// werden hereingereicht; den Tenant setzt der Aufrufer ueber `withTenant`.
//
// Ablauf in der einen Transaktion:
//  1. Zod `.strict()` am Eingang → `invalid_input`, nichts geschrieben.
//  2. Vorab-Lesung nach `idempotency_key` → Treffer: bestehende Bestellung zurueck, nichts geschrieben.
//  3. Tenant-Einstellungen (Zeitzone, Tagesgrenze, Namenspflicht) → `name_required`.
//  4. Je Position Artikel + Variante laden; unbekannt/fremd (RLS: fremd == unbekannt)/archiviert/
//     Variante nicht zum Artikel → `not_found`; „momentan aus" → `item_unavailable`.
//  5. Preise einfrieren (order-pricing.ts), Obergrenzen → `invalid_input`; Geschaeftstag bestimmen.
//  6.–8. In einem SAVEPOINT: Bestellnummer aus `order_counters` (UPDATE … RETURNING, die Zeilensperre
//     serialisiert gleichzeitige Bestellungen des Tenants), Inserts `orders`/`order_items`/
//     `order_customer_details` (nur bei gesetztem Klasse-a-Feld), genau ein `order.created` ohne
//     Personendaten. Kollidiert der Idempotenz-Schluessel (23505 auf `orders_tenant_idempotency_uq`,
//     zwei gleichzeitige Aufrufe), rollt der SAVEPOINT alles — auch den Zaehler — zurueck und die
//     bestehende Bestellung wird nachgelesen: „erster gewinnt" (Sirat 2026-10-06).
//
// Erwartbare Faelle sind typisierte Ergebnisse; geworfen wird nur Unerwartetes (verletzte Invarianten,
// Treiberfehler). Keine Personendaten in Ereignis-Payload oder Fehlermeldungen.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;
const UNIQUE_VIOLATION = '23505';
const IDEMPOTENCY_UNIQUE_CONSTRAINT = 'orders_tenant_idempotency_uq';

// Type-Aliase (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist.
// `status` als Literal-Union: Die Spalte traegt einen CHECK auf genau diese Werte (orders_status_ck),
// der Projektionstyp ist also eine Zusicherung, kein Cast — der Treiber liefert `unknown`-Zeilen.
type ExistingOrderRow = { id: string; order_number: string; status: OrderStatus };
type TenantSettingsRow = {
  timezone: string;
  require_name_takeaway: boolean;
  business_day_cutoff: string;
};
type MenuLineRow = {
  item_name: string;
  tax_rate: string;
  available: boolean;
  archived_at: Date | null;
  variant_name: string;
  price_cents: string | number;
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

// Zieht die naechste Bestellnummer des Tenants. Die Zaehlerzeile entsteht beim ersten Mal; bei zwei
// gleichzeitigen ersten Bestellungen wartet der zweite INSERT auf den ersten und tut dann nichts —
// keine Wettlauf-Luecke. Das UPDATE sperrt die Zeile bis zum Transaktionsende und serialisiert so die
// Vergabe. Die Spalte traegt die NAECHSTE Nummer, vergeben wird also der Wert vor dem Hochzaehlen.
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

  // Variante UND Artikel in einer Abfrage, gebunden ueber `v.item_id = item_id`: eine Variante eines
  // anderen Artikels ist dadurch wie unbekannt. Fremde IDs sind durch RLS unsichtbar → ebenfalls
  // `not_found` (kein Hinweis darauf, dass es sie gibt).
  const lines: OrderLineInput[] = [];
  for (const position of data.items) {
    const res = await tx.execute<MenuLineRow>(sql`
      select i.name as item_name, i.tax_rate, i.available, i.archived_at,
             v.name as variant_name, v.price_cents
        from menu_item_variants v
        join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
       where v.id = ${position.variant_id} and v.item_id = ${position.item_id}
    `);
    const row = res.rows[0];
    if (row === undefined || row.archived_at !== null) return { ok: false, error: 'not_found' };
    if (!row.available) return { ok: false, error: 'item_unavailable' };
    // Die Spalte traegt einen CHECK auf die Literal-Werte; ein anderer Wert waere eine DB-Invariante.
    const taxRate = TaxRateSchema.safeParse(row.tax_rate);
    if (!taxRate.success) throw new Error('createOrder: unbekannter Steuersatz an der Karte');
    lines.push({
      item_name: row.item_name,
      variant_name: row.variant_name,
      quantity: position.quantity,
      unit_price_cents: Number(row.price_cents),
      tax_rate: taxRate.data,
    });
  }

  const frozen = freezeOrderLines(lines);
  if (exceedsOrderLimits(frozen)) return { ok: false, error: 'invalid_input' };

  const now = deps.now();
  const businessDate = businessDateFor(now, tenant.timezone, tenant.business_day_cutoff);
  const orderId = deps.newId();
  const hasCustomerDetails =
    data.contact_name !== undefined || data.contact_phone !== undefined || data.note !== undefined;

  try {
    return await tx.transaction(async (sp) => {
      const orderNumber = await nextOrderNumber(sp);

      await sp.execute(sql`
        insert into orders
          (id, tenant_id, order_number, order_type, status, current_revision, business_date,
           is_preorder, is_test, channel, acknowledged, subtotal_cents, total_cents,
           idempotency_key, created_at)
        values
          (${orderId}, ${TENANT}, ${orderNumber}, ${data.order_type}, 'received', 1, ${businessDate},
           false, false, ${data.channel}, false, ${frozen.subtotal_cents}, ${frozen.total_cents},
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
             ${line.tax_cents}, '[]'::jsonb, ${line.line_total_cents})
        `);
        positionNo += 1;
      }

      // Klasse-a-Zeile nur, wenn irgendeine Personenangabe vorliegt (ADR 0016, Runde 57): ohne Angaben
      // gibt es spaeter nichts zu loeschen.
      if (hasCustomerDetails) {
        await sp.execute(sql`
          insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone, note)
          values (${orderId}, ${TENANT}, ${data.contact_name ?? null},
                  ${data.contact_phone ?? null}, ${data.note ?? null})
        `);
      }

      // Genau ein Ereignis, Payload personenfrei: nur IDs und betriebliche Werte — niemals Name,
      // Telefon oder Notiz ([FEST 7/8]). Der Idempotenz-Schluessel haengt an `orders`, nicht am Ereignis
      // (architect-Entscheidung 2).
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
