import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateOrderInputSchema,
  isOrderQuoteKey,
  type Actor,
  type ChosenCombos,
  type CreateOrderInput,
  type CreateOrderResult,
  type SavedQuoteDraft,
  ManualTotalSchema,
  type ManualTotal,
  MinimumOrderWaiverSchema,
  type MinimumOrderWaiver,
  type OrderStatus,
} from '@fluvo/schemas';
import { isBusinessDayClosedForNewOrders } from './business-day-gate.js';
import type { Clock, IdSource } from './deps.js';
import { positionNotesFromItems } from './order-item-notes.js';
import {
  createOrderVerdict,
  quoteOrderGoods,
  type CreateOrderVerdict,
  type CreateOrderVerdictOptions,
  type QuotedGoods,
} from './order-quote.js';
import {
  isOnRaster,
  orderBusinessDateOf,
  rasterOf,
  requestedScheduleOf,
  type RequestedSchedule,
} from './order-time.js';
import {
  comboEventOf,
  revisionGroupsFrom,
  revisionLinesFrom,
  writeOrderRevision,
} from './order-revision-write.js';
import { promisedMinutesOf } from './promised-minutes.js';
import { recordConsent, writeOrderCustomer } from './remember-customer.js';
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
  delivery_time_step_minutes: number;
  delivery_time_max_minutes: number;
  pickup_time_step_minutes: number;
  pickup_time_max_minutes: number;
  pickup_time_minutes: number;
};
type CounterRow = { next_order_number: string | number };

type CreatedOrder = Extract<CreateOrderResult, { ok: true }>;

// Ein spaeter Replay (z. B. die Telefon-KI nach einer Stoerung) liefert die bestehende Bestellung mit
// ihrem aktuellen Status, auch wenn sie laengst weitergelaufen oder storniert ist. Auch die Anlage aus einem Angebot
// sieht hier zuerst nach (ADR 0070 Punkt 3).
export async function findByIdempotencyKey(tx: Tx, key: string): Promise<CreatedOrder | undefined> {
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

async function readTenantSettings(tx: Tx): Promise<TenantSettingsRow> {
  const tenantRes = await tx.execute<TenantSettingsRow>(
    sql`select timezone, business_day_cutoff, delivery_time_step_minutes, delivery_time_max_minutes,
               pickup_time_step_minutes, pickup_time_max_minutes, pickup_time_minutes
          from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) {
    throw new Error('createOrder: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)');
  }
  return tenant;
}

// Die Ausnahmen und Tatsachen, nach denen das Urteil fragt. Ob der Akteur die Ausnahmen geben darf, hat das Schema
// schon geprueft (nur eine Person).
function verdictOptionsOf(
  data: OrderDraft,
  schedule: RequestedSchedule,
  combos: ChosenCombos,
): CreateOrderVerdictOptions {
  const waive = data.order_type === 'delivery' && data.waive_minimum_order === true;
  return {
    ...(waive ? { waiveMinimumOrder: true } : {}),
    ...(data.manual_total_cents === undefined ? {} : { manualTotalCents: data.manual_total_cents }),
    ...(schedule.kind === 'past' ? { requestedTimePast: true } : {}),
    ...(combos.ok ? {} : { comboRejection: combos }),
  };
}

// Was gerechnet wird: der Entwurf mit dem Akteur, der ihn verantwortet. Die Eingabe von `createOrder` ist ihm zuweisbar.
export type OrderDraft = SavedQuoteDraft & { readonly actor: Actor };

// Eine Ablehnung vor dem Schreiben, mit den Codes von `createOrder`; die Summenpruefung kommt erst danach.
export type OrderDraftRejection = Exclude<
  CreateOrderResult,
  { readonly ok: true } | { readonly error: 'total_changed' }
>;

// Das angenommene Urteil mit allem, was das Schreiben daraus braucht.
export type PricedOrderDraft = {
  readonly ok: true;
  readonly verdict: Extract<CreateOrderVerdict, { ok: true }>;
  readonly goods: Extract<QuotedGoods, { ok: true }>;
  readonly combos: Extract<ChosenCombos, { ok: true }>;
  readonly businessDate: string;
  readonly requestedAt: Date | null;
  readonly minutes: number | undefined;
  // Die Zeit, die ein Angebot zusagt (`promisedMinutesOf`); die Bestellung schreibt sie nicht.
  readonly promisedMinutes: number | null;
};

// Rechnung und Urteil eines geprueften Entwurfs, genau wie beim Anlegen: Raster → Tagesabschluss → Rechnung → Urteil.
// Das Ablegen eines Angebots nutzt dieselbe Stelle (ADR 0070 Punkt 2), damit es keine zweite Preislogik gibt.
export async function priceOrderDraft(
  tx: Tx,
  data: OrderDraft,
  now: Date,
): Promise<PricedOrderDraft | OrderDraftRejection> {
  const tenant = await readTenantSettings(tx);

  // Eine Dauer ausserhalb des Rasters wird abgelehnt, nie still gerundet (FA-05-T11).
  const minutes = data.confirmed_minutes;
  if (minutes !== undefined && !isOnRaster(rasterOf(data.order_type, tenant), minutes)) {
    return { ok: false, error: 'invalid_input' };
  }
  const schedule = requestedScheduleOf(data.requested_time, tenant.timezone, now);
  const requestedAt = schedule.kind === 'at' ? schedule.instant : null;
  const businessDate = orderBusinessDateOf(
    schedule,
    tenant.timezone,
    now,
    tenant.business_day_cutoff,
  );
  // Vor Rechnung und Urteil: Ein abgeschlossener Tag nimmt nichts mehr an, was auch immer bestellt wird
  // (Q50). Die Rechnung danach liest nur, die Sperr-Reihenfolge des Tors bleibt also gewahrt.
  if (await isBusinessDayClosedForNewOrders(tx, businessDate)) {
    return { ok: false, error: 'day_closed' };
  }
  // Derselbe Geschaeftstag fuer Tor, Preis und `orders.business_date` (ADR 0065 Punkt 5). Wer eine Kombi waehlen
  // darf, prueft die Rechnung am Akteur, genau wie fuer die Vorschau.
  const { quote, goods, combos } = await quoteOrderGoods(
    tx,
    data,
    tenant.timezone,
    now,
    businessDate,
    { actor: data.actor },
  );
  const verdict = createOrderVerdict(quote, verdictOptionsOf(data, schedule, combos));
  if (!verdict.ok) {
    // Das Schema oben verlangt bei Lieferung die Adresse; dieser Zustand heisst, der Code ist falsch.
    if ('incomplete' in verdict) {
      throw new Error('priceOrderDraft: unvollstaendiges Urteil trotz Adresse');
    }
    return verdict;
  }
  // Die Bestellart steht in Eingabe und Urteil; weichen sie ab, koennte eine Lieferung ohne Zone
  // geschrieben werden.
  if (verdict.order_type !== data.order_type) {
    throw new Error('priceOrderDraft: Bestellart des Urteils weicht von der Eingabe ab');
  }
  // Geschrieben werden die eingefrorenen Waren derselben Rechnung: Nur sie tragen den Angebotsstand je Position
  // (ADR 0065 Punkt 4). Ein angenommenes Urteil ohne bepreiste Waren hiesse, der Code ist falsch.
  if (!goods.ok) throw new Error('priceOrderDraft: angenommenes Urteil ohne bepreiste Waren');
  // Eine abgelehnte Wahl lehnt das Urteil ab; angenommen heisst, die Waren rechnen mit genau diesen Gruppen.
  if (!combos.ok)
    throw new Error('priceOrderDraft: angenommenes Urteil trotz abgelehnter Kombi-Wahl');
  const promisedMinutes = promisedMinutesOf(
    verdict.order_type,
    tenant.pickup_time_minutes,
    verdict.order_type === 'delivery' ? verdict.terms.delivery_time_minutes : null,
  );
  return { ok: true, verdict, goods, combos, businessDate, requestedAt, minutes, promisedMinutes };
}

export async function createOrder(
  tx: Tx,
  input: CreateOrderInput,
  deps: Clock & IdSource,
): Promise<CreateOrderResult> {
  const parsed = CreateOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  // Der Praefix `quote:` gehoert der Anlage aus einem Angebot (ADR 0070): Vor jeder Abfrage abgelehnt, damit kein Kanal
  // den Schluessel belegt und keiner ueber ihn die Bestellung eines Angebots zurueckbekommt.
  if (isOrderQuoteKey(parsed.data.idempotency_key)) return { ok: false, error: 'invalid_input' };
  return placeOrder(tx, parsed.data, deps, null);
}

// Die Anlage aus einem Angebot (ADR 0070): derselbe Weg wie `createOrder`, aber unter dem Schluessel `quote:<Nummer>`
// und mit der vorgelesenen Zeit. Paketintern, `index.ts` exportiert sie nicht: Nur `createOrderFromQuote` darf den
// Schluessel belegen, und die vorgelesene Zeit kommt nur aus einem gespeicherten Angebot, nie aus einer Eingabe.
export async function createOrderUnderQuoteKey(
  tx: Tx,
  input: CreateOrderInput,
  quotedMinutes: number | null,
  deps: Clock & IdSource,
): Promise<CreateOrderResult> {
  const parsed = CreateOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  if (!isOrderQuoteKey(parsed.data.idempotency_key)) {
    throw new Error('createOrderUnderQuoteKey: Schluessel ohne Angebots-Praefix');
  }
  return placeOrder(tx, parsed.data, deps, quotedMinutes);
}

// `quotedMinutes` ist die vorgelesene Zeit eines Angebots (`null` ohne); sie ist keine bestaetigte Zeit und steht
// getrennt von `confirmed_minutes`.
async function placeOrder(
  tx: Tx,
  data: CreateOrderInput,
  deps: Clock & IdSource,
  quotedMinutes: number | null,
): Promise<CreateOrderResult> {
  const existing = await findByIdempotencyKey(tx, data.idempotency_key);
  if (existing !== undefined) return existing;

  // Erst nach Schema und Replay rechnen: ein spaeter Replay liefert die bestehende Bestellung, auch
  // wenn die Karte sich inzwischen geaendert hat. Ein fehlender Name wird nicht geprueft, er sperrt nie
  // (Q62); ob einer erwartet wird, meldet nur die Vorschau.
  const now = deps.now();
  const priced = await priceOrderDraft(tx, data, now);
  if (!priced.ok) return priced;
  // Angelegt wird nur, was vorgelesen wurde (ADR 0070): nach dem Urteil, damit dessen Ablehnung gewinnt, und vor dem
  // Schreiben, damit weder Bestellung noch Ereignis noch Bestellnummer entstehen. Ein Replay kam schon oben zurueck.
  const payableTotalCents = priced.verdict.payable_total_cents;
  if (data.expected_total_cents !== undefined && data.expected_total_cents !== payableTotalCents) {
    return { ok: false, error: 'total_changed', total_cents: payableTotalCents };
  }
  return writePricedOrder(tx, data, priced, { now, quotedMinutes }, deps);
}

// Schreibt eine schon gerechnete und angenommene Bestellung, ohne neu zu rechnen: Kopf, Fassung, Kundendaten und
// Ereignis. Paketintern, `index.ts` exportiert sie nicht: Der Aufrufer hat vorher selbst nach dem Schluessel gesucht, mit
// demselben `now` gerechnet und die erwartete Summe verglichen. Belegt eine parallele Anlage den Schluessel zuerst,
// kommt deren Bestellung zurueck.
export async function writePricedOrder(
  tx: Tx,
  data: CreateOrderInput,
  priced: PricedOrderDraft,
  { now, quotedMinutes }: { readonly now: Date; readonly quotedMinutes: number | null },
  deps: IdSource,
): Promise<CreatedOrder> {
  const { verdict, goods, combos, businessDate, requestedAt, minutes } = priced;
  const frozen = verdict.order;
  const comboGroups = revisionGroupsFrom(combos.groups);
  const terms = verdict.order_type === 'delivery' ? verdict.terms : undefined;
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

  const orderId = deps.newId();
  const positionNotes = positionNotesFromItems(data.items);

  // SAVEPOINT: kollidiert der Idempotenz-Schluessel mit einer parallelen Anlage, rollt er alles
  // zurueck und die bestehende Bestellung wird nachgelesen ("erster gewinnt").
  try {
    return await tx.transaction(async (sp) => {
      const orderNumber = await nextOrderNumber(sp);

      // Die Testmarke des Restaurants geht an jede Bestellung dort (ADR 0069 Messvorgabe, ADR 0070 Punkt 6): Sie zaehlt
      // dann nicht fuer Provision und Kennzahlen. Gelesen in derselben Anweisung, nie aus einer Eingabe.
      await sp.execute(sql`
        insert into orders
          (id, tenant_id, order_number, order_type, status, current_revision, business_date,
           is_preorder, is_test, channel, acknowledged, subtotal_cents, total_cents,
           manual_total_cents, delivery_zone_id, delivery_fee_cents, idempotency_key, created_at,
           confirmed_minutes, requested_time, quoted_minutes)
        values
          (${orderId}, ${TENANT}, ${orderNumber}, ${data.order_type}, 'received', 1, ${businessDate},
           ${requestedAt !== null},
           (select is_test from tenants where id = ${TENANT}), ${data.channel}, ${data.acknowledged ?? false},
           ${frozen.subtotal_cents}, ${payableTotalCents}, ${manualTotalCents},
           ${terms?.zone_id ?? null}, ${terms?.delivery_fee_cents ?? null},
           ${data.idempotency_key}, ${now}, ${minutes ?? null}, ${requestedAt}, ${quotedMinutes})
      `);

      await writeOrderRevision(sp, deps, {
        orderId,
        revision: 1,
        lines: revisionLinesFrom(goods.order.lines),
        comboGroups,
        positionNotes,
        orderType: data.order_type,
        subtotalCents: frozen.subtotal_cents,
        deliveryFeeCents: terms?.delivery_fee_cents ?? null,
        totalCents: payableTotalCents,
        manualTotalCents,
        deliveryZoneId: terms?.zone_id ?? null,
        actor: data.actor,
        now,
      });

      const customer = await writeOrderCustomer(sp, data, { orderId, now, newId: deps.newId });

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
          // Nur Zahl und Angebots-IDs der Kombi-Gruppen, nie Name oder Betrag.
          combo_groups: comboEventOf(comboGroups),
          // Nur Minuten oder eine Zeit, nie etwas zur Person.
          ...(minutes === undefined ? {} : { confirmed_minutes: minutes }),
          ...(requestedAt === null ? {} : { requested_time: requestedAt.toISOString() }),
          // Die vorgelesene Zeit eines Angebots, nur die Zahl (ADR 0070).
          ...(quotedMinutes === null ? {} : { quoted_minutes: quotedMinutes }),
        },
      });
      // Heute unerreichbar (ohne idempotency_key am Ereignis gibt es kein `already_recorded`); schuetzt
      // davor, dass eine kuenftige Idempotenz am Ereignis eine neue Bestellung ohne eigenes
      // `order.created` stillschweigend durchwinkt.
      assertRecorded(event, 'createOrder: order.created wurde nicht neu aufgezeichnet');

      await recordConsent(sp, customer, { orderId, actor: data.actor });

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
