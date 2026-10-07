import { appendOrderEvent, pgError, sql, type Tx } from '@fluvo/db';
import {
  CreateOrderInputSchema,
  TaxRateSchema,
  type CreateOrderInput,
  type CreateOrderResult,
  type DeliveryAddress,
  type OrderStatus,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { requireContactName } from './contact-name-rule.js';
import type { Clock, IdSource } from './menu-item-commands.js';
import { isOpenAt, type DatedClosure, type OpeningWindow } from './opening-hours-rule.js';
import {
  applyDeliveryFee,
  exceedsOrderLimits,
  freezeOrderLines,
  meetsMinimumOrder,
  type FrozenOrder,
  type OrderLineInput,
  type OrderLineOption,
} from './order-pricing.js';
import { resolveDeliveryZone, type ZoneArea } from './zone-assignment.js';

// Der EINE Eingang fuer Bestellungen ([FEST 3], AP-019, ADR 0020): Telefon-KI, Annahme von Hand und
// spaeter die Website rufen denselben Befehl. `channel` wird nur gespeichert und ins Ereignis
// geschrieben — die Logik verzweigt nie danach; `actor` kommt aus der Eingabe und wird nie aus dem
// Kanal abgeleitet (architect-Entscheidung 5). Transaktion `tx`, Uhr `now` und ID-Erzeuger `newId`
// werden hereingereicht; den Tenant setzt der Aufrufer ueber `withTenant`.
//
// Ablauf in der einen Transaktion:
//  1. Zod-Union am Eingang (`delivery` mit Adresse, pickup/takeaway strikt ohne) → `invalid_input`,
//     nichts geschrieben.
//  2. Vorab-Lesung nach `idempotency_key` → Treffer: bestehende Bestellung zurueck, nichts geschrieben.
//  3. Tenant-Einstellungen (Zeitzone, Tagesgrenze, Namenspflicht) → `name_required`.
//  4. Nur `delivery` (AP-020, Verzweigung an der BESTELLART, nie am Kanal): Zone deterministisch ueber
//     die PLZ-/Ortsteil-Saetze des Tenants → keine/mehrdeutig `outside_delivery_area`; Zone ohne
//     Gebuehr oder Mindestbestellwert → `delivery_unavailable`; Oeffnungszeit/Ausnahmen in der
//     Zeitzone des Tenants → `closed`.
//  5. Je Position Artikel + Variante laden; unbekannt/fremd (RLS: fremd == unbekannt)/archiviert/
//     Variante nicht zum Artikel → `not_found`; „momentan aus" → `item_unavailable`.
//  6. Preise einfrieren (order-pricing.ts); bei Lieferung Mindestbestellwert gegen den WARENWERT
//     (`below_minimum_order`, Gebuehr zaehlt nicht mit) und Gebuehr auf die Gesamtsumme; Obergrenzen →
//     `invalid_input`; Geschaeftstag bestimmen.
//  7.–9. In einem SAVEPOINT: Bestellnummer aus `order_counters` (UPDATE … RETURNING, die Zeilensperre
//     serialisiert gleichzeitige Bestellungen des Tenants), Inserts `orders` (inkl. Zone/Gebuehr)/
//     `order_items`/`order_customer_details` (bei gesetztem Klasse-a-Feld — bei Lieferung immer, die
//     Adresse ist Klasse a), genau ein `order.created` ohne Personendaten. Kollidiert der
//     Idempotenz-Schluessel (23505 auf `orders_tenant_idempotency_uq`, zwei gleichzeitige Aufrufe),
//     rollt der SAVEPOINT alles — auch den Zaehler — zurueck und die bestehende Bestellung wird
//     nachgelesen: „erster gewinnt" (Sirat 2026-10-06).
//
// Erwartbare Faelle sind typisierte Ergebnisse; geworfen wird nur Unerwartetes (verletzte Invarianten,
// Treiberfehler). Keine Personendaten in Ereignis-Payload oder Fehlermeldungen — die Lieferadresse
// steht ausschliesslich in `order_customer_details.delivery_*`.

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
// Eine Zeile je gewaehltem Extra der Position: der Extra-Name/-Reihenfolge aus `menu_options` und der
// je GEWAEHLTER Variante aufgeloeste Aufpreis aus `menu_option_variant_prices` (LEFT JOIN →
// `surcharge_cents` ist null, wenn fuer die Groesse kein Satz existiert).
type OptionLineRow = {
  id: string;
  name: string;
  sort_order: string | number;
  surcharge_cents: string | number | null;
};
type CounterRow = { next_order_number: string | number };
type ZoneAreaRow = { zone_id: string; postal_code: string; district: string | null };
type ZoneRow = {
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
};
type OpeningHoursRow = { weekday: string | number; open_time: string; close_time: string };
// `date`-Spalten liefert der Treiber je nach Konfiguration als Date oder Text; beides wird vor dem
// Aufruf von `isOpenAt` zu `YYYY-MM-DD` gemacht.
type ClosureRow = {
  kind: string;
  date_from: string | Date;
  date_to: string | Date;
  special_open: string | null;
  special_close: string | null;
};

type CreatedOrder = Extract<CreateOrderResult, { ok: true }>;
type Rejected = Extract<CreateOrderResult, { ok: false }>;

// Ergebnis der Lieferpruefung: entweder eine typisierte Ablehnung oder die Werte der Zone, die in
// die Bestellung eingefroren werden.
type DeliveryTerms = {
  readonly zone_id: string;
  readonly delivery_fee_cents: number;
  readonly min_order_cents: number;
};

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

function isoDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

const MS_PER_DAY = 86_400_000;

// Ortsdatum des Tenants minus einen Tag als `YYYY-MM-DD`. `businessDateFor` mit Tagesgrenze 00:00
// liefert das reine Kalenderdatum in der Zeitzone; „ein Tag zurueck" ist dann UTC-Arithmetik.
function localDateMinusOneDay(now: Date, timezone: string): string {
  const localDate = businessDateFor(now, timezone, '00:00');
  return new Date(Date.parse(`${localDate}T00:00:00.000Z`) - MS_PER_DAY).toISOString().slice(0, 10);
}

// Lieferpruefung (AP-020, Plan B4): Zone → Vollstaendigkeit → Oeffnungszeit. Liest nur Stammdaten
// des eigenen Tenants (RLS; `fluvo_app` hat auf diese Tabellen nur SELECT). Die Adresse geht nur in
// die reine Zuordnung, nie in eine Fehlermeldung.
async function resolveDeliveryTerms(
  tx: Tx,
  address: DeliveryAddress,
  timezone: string,
  now: Date,
): Promise<DeliveryTerms | Rejected> {
  const areasRes = await tx.execute<ZoneAreaRow>(
    sql`select zone_id, postal_code, district from delivery_zone_areas`,
  );
  const areas: readonly ZoneArea[] = areasRes.rows;
  const resolution = resolveDeliveryZone(
    { postal_code: address.postal_code, city_district: address.city_district },
    areas,
  );
  // Mehrdeutig = fehlerhafte Pflege; nichts raten, gleiche Antwort wie „ausserhalb" (FA-17 Runde 60).
  if (resolution.kind !== 'zone') return { ok: false, error: 'outside_delivery_area' };

  const zoneRes = await tx.execute<ZoneRow>(
    sql`select delivery_fee_cents, min_order_cents from delivery_zones where id = ${resolution.zone_id}`,
  );
  const zone = zoneRes.rows[0];
  // Die Zone ist ueber ihren Satz referenziert (FK) — fehlt sie, ist das eine verletzte Invariante.
  if (zone === undefined) throw new Error('createOrder: Zone zum Satz nicht lesbar');
  if (zone.delivery_fee_cents === null || zone.min_order_cents === null) {
    return { ok: false, error: 'delivery_unavailable' };
  }

  const hoursRes = await tx.execute<OpeningHoursRow>(
    sql`select weekday, open_time, close_time from opening_hours`,
  );
  // Nur Ausnahmen im relevanten Bereich lesen: `isOpenAt` prueft den heutigen UND den gestrigen
  // Beginntag (Fenster ueber Mitternacht gehoeren zum Vortag) — eine Ausnahme ist also relevant,
  // solange sie nicht VOR gestern (Ortsdatum des Tenants) endet. Historische Urlaube und Feiertage
  // bleiben so draussen, statt die ganze Tabelle je Bestellung zu laden.
  const closuresRes = await tx.execute<ClosureRow>(sql`
    select kind, date_from, date_to, special_open, special_close
      from closures
     where date_to >= ${localDateMinusOneDay(now, timezone)}::date
  `);
  const windows: readonly OpeningWindow[] = hoursRes.rows.map((r) => ({
    weekday: Number(r.weekday),
    open_time: r.open_time,
    close_time: r.close_time,
  }));
  const closures: readonly DatedClosure[] = closuresRes.rows.map((r) => ({
    kind: r.kind,
    date_from: isoDate(r.date_from),
    date_to: isoDate(r.date_to),
    special_open: r.special_open,
    special_close: r.special_close,
  }));
  if (!isOpenAt(now, timezone, windows, closures)) return { ok: false, error: 'closed' };

  return {
    zone_id: resolution.zone_id,
    delivery_fee_cents: Number(zone.delivery_fee_cents),
    min_order_cents: Number(zone.min_order_cents),
  };
}

// Loest die gewaehlten Extras EINER Position auf (AP-021, Plan B4) — in EINER Abfrage, gebunden an den
// Tenant (RLS), den Artikel der Position (`item_id`) UND die gewaehlte/Standard-Variante (`variant_id`).
// Nur aktive Extras (`archived_at is null`). Eine Option, die unbekannt, fremd (RLS: unsichtbar),
// artikelfremd oder archiviert ist, taucht nicht auf → weniger Treffer als angefragt → `not_found`
// (kein Hinweis darauf, dass es sie gibt). Eine gefundene Option OHNE Aufpreissatz fuer die gewaehlte
// Groesse (`surcharge_cents is null`) → `price_missing` (kein stilles 0 EUR, Q1). Keine Personendaten.
async function resolveLineOptions(
  tx: Tx,
  itemId: string,
  variantId: string,
  optionIds: readonly string[],
): Promise<readonly OrderLineOption[] | Rejected> {
  const res = await tx.execute<OptionLineRow>(sql`
    select o.id as id, o.name as name, o.sort_order as sort_order, p.surcharge_cents as surcharge_cents
      from menu_options o
      left join menu_option_variant_prices p
        on p.tenant_id = o.tenant_id and p.item_id = o.item_id
       and p.option_id = o.id and p.variant_id = ${variantId}
     where o.item_id = ${itemId} and o.archived_at is null and o.id in ${optionIds}
     order by o.sort_order, o.name, o.id
  `);
  // `order by` ist ein doppelter Boden: Die endgueltige Reihenfolge im Snapshot bestimmt `compareOptions`
  // im Kern; ohne `order by` haengt die Eingabereihenfolge aber an der Zeilenreihenfolge von Postgres.
  // Treffer zaehlen = Zahl der gefundenen, aktiven Optionen dieses Artikels: weniger als angefragt →
  // mindestens eine Option unbekannt/fremd/artikelfremd/archiviert → `not_found`. Dieser Vergleich ist
  // nur korrekt, weil (a) das Eingabeschema Duplikate in `option_ids` ausschliesst und (b) der Unique
  // `(tenant_id, option_id, variant_id)` je Option HOECHSTENS einen Preissatz fuer die Variante zulaesst
  // — sonst koennte der LEFT JOIN mehrere Zeilen je Option liefern und eine fehlende Option maskieren.
  if (res.rows.length !== optionIds.length) return { ok: false, error: 'not_found' };
  const options: OrderLineOption[] = [];
  for (const row of res.rows) {
    if (row.surcharge_cents === null) return { ok: false, error: 'price_missing' };
    options.push({
      id: row.id,
      name: row.name,
      surcharge_cents: Number(row.surcharge_cents),
      sort_order: Number(row.sort_order),
    });
  }
  return options;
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

    // Bepreiste Extras der Position (AP-021) gegen Artikel UND gewaehlte Variante aufloesen; bei
    // Ablehnung sofort zurueck (nichts geschrieben — die Inserts kommen erst nach der Schleife).
    let options: readonly OrderLineOption[] | undefined;
    if (position.option_ids !== undefined && position.option_ids.length > 0) {
      const resolved = await resolveLineOptions(
        tx,
        position.item_id,
        position.variant_id,
        position.option_ids,
      );
      if ('ok' in resolved) return resolved;
      options = resolved;
    }

    lines.push({
      item_name: row.item_name,
      variant_name: row.variant_name,
      quantity: position.quantity,
      unit_price_cents: Number(row.price_cents),
      tax_rate: taxRate.data,
      // exactOptionalPropertyTypes: `options` nur setzen, wenn es Extras gibt (nie `undefined` zuweisen).
      ...(options !== undefined ? { options } : {}),
    });
  }

  let frozen: FrozenOrder = freezeOrderLines(lines);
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
      // Telefon, Notiz oder Adresse ([FEST 7/8]). Zone und Gebuehr sind betriebliche Werte (Klasse b)
      // und stehen in `orders`; die Payload bleibt wie in AP-019 schlank. Der Idempotenz-Schluessel
      // haengt an `orders`, nicht am Ereignis (architect-Entscheidung 2).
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
