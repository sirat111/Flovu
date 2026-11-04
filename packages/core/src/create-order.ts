import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateOrderInputSchema,
  type CreateOrderInput,
  type CreateOrderResult,
  ManualTotalSchema,
  type ManualTotal,
  MinimumOrderWaiverSchema,
  type MinimumOrderWaiver,
  type OrderStatus,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import type { Clock, IdSource } from './deps.js';
import { positionNotesFromItems, writePositionNotes } from './order-item-notes.js';
import { createOrderVerdict, quoteOrder } from './order-quote.js';
import { assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Der eine Eingang fuer Bestellungen: Telefon-KI, Annahme von Hand und Website rufen denselben Befehl.
// `channel` wird nur gespeichert, die Logik verzweigt nie danach, und `actor` wird nie aus dem Kanal
// abgeleitet (ADR 0020). Personendaten stehen ausschliesslich in `order_customer_details`, nie im
// Ereignis oder in Fehlermeldungen.

const IDEMPOTENCY_UNIQUE_CONSTRAINT = 'orders_tenant_idempotency_uq';

// Type-Alias (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist. `status` als Literal-Union: Die Spalte traegt einen CHECK auf genau diese Werte, der
// Projektionstyp ist also eine Zusicherung, kein Cast — der Treiber liefert `unknown`-Zeilen.
type ExistingOrderRow = { id: string; order_number: string; status: OrderStatus };
type TenantSettingsRow = {
  timezone: string;
  business_day_cutoff: string;
};
type CounterRow = { next_order_number: string | number };

type CreatedOrder = Extract<CreateOrderResult, { ok: true }>;

// Ein spaeter Replay (z. B. die Telefon-KI nach einer Stoerung) liefert die bestehende Bestellung mit
// ihrem aktuellen Status, auch wenn sie laengst weitergelaufen oder storniert ist.
async function findByIdempotencyKey(tx: Tx, key: string): Promise<CreatedOrder | undefined> {
  const res = await tx.execute<ExistingOrderRow>(
    // Der Tenant-Filter ist die zweite Sicherung neben RLS (Regel 6).
    sql`select id, order_number, status from orders
         where tenant_id = ${TENANT} and idempotency_key = ${key}`,
  );
  const row = res.rows[0];
  if (row === undefined) return undefined;
  return { ok: true, order_id: row.id, order_number: row.order_number, status: row.status };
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
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) {
    throw new Error('createOrder: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)');
  }

  // Erst nach Schema und Replay rechnen: ein spaeter Replay liefert die bestehende Bestellung, auch
  // wenn die Karte sich inzwischen geaendert hat. Ein fehlender Name wird nicht geprueft, er sperrt nie
  // (Q62); ob einer erwartet wird, meldet nur die Vorschau.
  const now = deps.now();
  // Ob der Akteur die Ausnahmen geben darf, hat das Schema schon geprueft (nur eine Person).
  const waive = data.order_type === 'delivery' && data.waive_minimum_order === true;
  const verdict = createOrderVerdict(await quoteOrder(tx, data, tenant.timezone, now), {
    ...(waive ? { waiveMinimumOrder: true } : {}),
    ...(data.manual_total_cents === undefined ? {} : { manualTotalCents: data.manual_total_cents }),
  });
  if (!verdict.ok) {
    // Das Schema oben verlangt bei Lieferung die Adresse; dieser Zustand heisst, der Code ist falsch.
    if ('incomplete' in verdict) {
      throw new Error('createOrder: unvollstaendiges Urteil trotz Adresse');
    }
    return verdict;
  }
  // Die Bestellart steht in Eingabe und Urteil; weichen sie ab, koennte eine Lieferung ohne Zone
  // geschrieben werden.
  if (verdict.order_type !== data.order_type) {
    throw new Error('createOrder: Bestellart des Urteils weicht von der Eingabe ab');
  }
  const frozen = verdict.order;
  const terms = verdict.order_type === 'delivery' ? verdict.terms : undefined;
  const address = data.order_type === 'delivery' ? data.delivery_address : undefined;
  // FA-05 Ausnahme 4b: nur im Ereignis protokolliert, nie in `orders`. Person, Uhrzeit und Bestellung
  // stehen in Akteur, `occurred_at` und `order_id` der Ereigniszeile.
  // Die Form wird beim Schreiben erzwungen; eine Abweichung ist ein Programmfehler und wirft.
  const waiver: MinimumOrderWaiver = MinimumOrderWaiverSchema.parse(
    verdict.order_type === 'delivery' && verdict.minimum_order_waived
      ? { minimum_order_waived: true, min_order_cents: verdict.terms.min_order_cents }
      : { minimum_order_waived: false },
  );
  // Gesamtpreis von Hand (ADR 0048): `total_cents` in Kopf, Fassung und Ereignis ist der zahlbare
  // Betrag; die berechnete Summe steht nur im Ereignis ausdruecklich daneben. Warenwert und Gebuehr
  // bleiben berechnet und eingefroren.
  const payableTotalCents = verdict.payable_total_cents;
  const manualTotalCents = verdict.manual_total ? verdict.payable_total_cents : null;
  const manualTotal: ManualTotal = ManualTotalSchema.parse(
    verdict.manual_total
      ? { manual_total: true, computed_total_cents: verdict.computed_total_cents }
      : { manual_total: false },
  );

  const businessDate = businessDateFor(now, tenant.timezone, tenant.business_day_cutoff);
  const orderId = deps.newId();
  // Klasse-a-Zeile nur, wenn eine Personenangabe vorliegt: ohne Angaben gibt es spaeter nichts zu
  // loeschen (ADR 0016).
  const hasCustomerDetails =
    address !== undefined ||
    data.contact_name !== undefined ||
    data.contact_phone !== undefined ||
    data.note !== undefined;
  const positionNotes = positionNotesFromItems(data.items);

  // SAVEPOINT: kollidiert der Idempotenz-Schluessel mit einer parallelen Anlage, rollt er alles
  // zurueck und die bestehende Bestellung wird nachgelesen ("erster gewinnt").
  try {
    return await tx.transaction(async (sp) => {
      const orderNumber = await nextOrderNumber(sp);

      await sp.execute(sql`
        insert into orders
          (id, tenant_id, order_number, order_type, status, current_revision, business_date,
           is_preorder, is_test, channel, acknowledged, subtotal_cents, total_cents,
           manual_total_cents, delivery_zone_id, delivery_fee_cents, idempotency_key, created_at)
        values
          (${orderId}, ${TENANT}, ${orderNumber}, ${data.order_type}, 'received', 1, ${businessDate},
           false, false, ${data.channel}, ${data.acknowledged ?? false},
           ${frozen.subtotal_cents}, ${payableTotalCents}, ${manualTotalCents},
           ${terms?.zone_id ?? null}, ${terms?.delivery_fee_cents ?? null},
           ${data.idempotency_key}, ${now})
      `);

      let positionNo = 1;
      for (const line of frozen.lines) {
        await sp.execute(sql`
          insert into order_items
            (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
             item_number_snapshot, variant_name_snapshot, quantity, unit_price_cents, tax_rate,
             tax_cents, options_snapshot, line_total_cents)
          values
            (${deps.newId()}, ${TENANT}, ${orderId}, 1, ${positionNo}, ${line.item_name},
             ${line.item_number}, ${line.variant_name}, ${line.quantity},
             ${line.unit_price_cents}, ${line.tax_rate}, ${line.tax_cents},
             ${JSON.stringify(line.options_snapshot)}::jsonb, ${line.line_total_cents})
        `);
        positionNo += 1;
      }
      await writePositionNotes(sp, orderId, 1, positionNotes);

      // `created_by` traegt die Actor-ID, keinen Namen.
      await sp.execute(sql`
        insert into order_revisions
          (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
           total_cents, manual_total_cents, delivery_zone_id, created_by, created_at)
        values
          (${deps.newId()}, ${TENANT}, ${orderId}, 1, ${data.order_type}, ${frozen.subtotal_cents},
           ${terms?.delivery_fee_cents ?? null}, ${payableTotalCents}, ${manualTotalCents},
           ${terms?.zone_id ?? null}, ${data.actor}, ${now})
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

      // Payload personenfrei: nur IDs und betriebliche Werte, nie Name, Telefon, Notiz oder Adresse.
      const event = await appendOrderEvent(sp, {
        type: 'order.created',
        order_id: orderId,
        actor: data.actor,
        payload: {
          order_number: orderNumber,
          order_type: data.order_type,
          channel: data.channel,
          item_count: frozen.lines.length,
          // Nur die Anzahl, nie der Notiztext (Klasse a).
          positions_with_note: positionNotes.length,
          subtotal_cents: frozen.subtotal_cents,
          total_cents: payableTotalCents,
          acknowledged: data.acknowledged ?? false,
          ...waiver,
          ...manualTotal,
        },
      });
      // Heute unerreichbar (ohne idempotency_key am Ereignis gibt es kein `already_recorded`); schuetzt
      // davor, dass eine kuenftige Idempotenz am Ereignis eine neue Bestellung ohne eigenes
      // `order.created` stillschweigend durchwinkt.
      assertRecorded(event, 'createOrder: order.created wurde nicht neu aufgezeichnet');

      return { ok: true, order_id: orderId, order_number: orderNumber, status: 'received' };
    });
  } catch (error) {
    if (isUniqueViolation(error, IDEMPOTENCY_UNIQUE_CONSTRAINT)) {
      const winner = await findByIdempotencyKey(tx, data.idempotency_key);
      if (winner === undefined) {
        throw new Error('createOrder: Idempotenz-Kollision, aber Bestellung nicht gefunden');
      }
      return winner;
    }
    throw error;
  }
}
