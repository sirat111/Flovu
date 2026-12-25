import { sql, type Tx } from '@fluvo/db';
import {
  ChannelSchema,
  DoneOrderListItemSchema,
  OpenOrderListItemSchema,
  OPEN_STATES,
  ChoiceSnapshotSchema,
  OptionSnapshotSchema,
  RemovalSnapshotSchema,
  OrderStatusSchema,
  OrderTypeSchema,
  TERMINAL_STATES,
  type DoneOrderListItem,
  type IncompleteOrderListItem,
  type OpenOrderListItem,
  type ChoiceSnapshot,
  type OptionSnapshot,
  type RemovalSnapshot,
  type OrderDetail,
  type OrderDetailAddress,
  type OrderDetailCustomer,
  type OrderDetailDelivery,
  type OrderDetailManualTotal,
  type FrozenComboGroup,
  type OrderDetailPosition,
  type OrderListProblem,
  type OrderStatus,
  StoredIdSchema,
} from '@fluvo/schemas';
import {
  businessDayContext,
  checkedIncompleteOf,
  type Classified,
  CUSTOMER_DATA_ERASED,
  ERASED_COLUMN,
  classifyPage,
  END_TYPES,
  hasBrokenDeliveryAddress,
  type InvalidRowHook,
  invalidRow,
  isDeliveryAddressPending,
  LIST_COLUMNS,
  overviewCandidate,
  problemRow,
  reasonCodeOf,
  reasonMismatch,
  toCents,
  toIso,
  type ListRow,
  type Numeric,
} from './order-list-rows.js';
import { onTopCentsOf } from './combo-pricing.js';
import { computedTotalOf } from './order-pricing.js';
import {
  checkRevisionCombos,
  frozenComboOf,
  frozenOfferOf,
  type FrozenPriceColumns,
  type RevisionComboGroup,
} from './order-revision-write.js';
import { readRevisionComboGroups } from './revision-combo-groups.js';
import { dueAtOf } from './order-time.js';
import { POSSIBLE_DUPLICATE_OF, WITHOUT_PHONE } from './call-marks.js';
import { PRINTED_UNACKNOWLEDGED } from './record-unacknowledged-print.js';
import { unreviewedIncomplete } from './reviewed-incomplete.js';
import { TENANT } from './sql-helpers.js';

// Lesewege der Bestelluebersicht (ADR 0016/0033, K3/K5). Reine Server-Entscheidung: Zustaende, Betraege
// und Gruende kommen vom Server, nie vom Client. Personendaten (Name/Adresse/Notiz) stehen nur im
// Detail; der Grund-Freitext (`end_reason_note`) gelangt NIE in ein Ergebnis — gelesen wird nur der
// Grund-Code aus dem Ereignis. „offen/terminal" ueber die abgeleiteten Mengen, nicht an Einzelwerte
// gebunden. Jede Tabelle ist zusaetzlich zur RLS an den Tenant gebunden (Regel 6), wie in der Tagesliste.
//
// Decision C: „erledigt heute" = Bestellungen, deren JUENGSTES Endereignis im heutigen Geschaeftstag
//   liegt (Zeitzone + Tagesgrenze, UTC-Grenzen aus `businessDayBoundsUtc` — keine doppelte
//   Geschaeftstag-Logik); der Geschaeftstag der Bestellung zaehlt dafuer nicht mehr.
// Decision D: ein inkonsistenter Beleg kippt die Liste NICHT — er erscheint als markierter Eintrag im
//   `incomplete`-Feld (ohne Personendaten) und wird von der Route protokolliert. Das DETAIL eines
//   solchen Belegs bleibt 500.

// Obergrenze je Liste; die Route reicht sie herein und nennt sie im Log, wenn gekuerzt wurde.
export const ORDER_LIST_LIMIT = 500;

export interface OrdersListPage<T> {
  readonly orders: readonly T[];
  readonly incomplete: readonly IncompleteOrderListItem[];
  readonly truncated: boolean;
}

function isTerminal(status: OrderStatus): boolean {
  return !OPEN_STATES.includes(status);
}

// Eine eingefrorene Kopie einer Position ist nicht zu lesen: eine verletzte DB-Invariante. Das Detail bricht damit laut
// ab; wer nur eine ältere Fassung vergleicht (`readRevisionPositions`), bekommt sie als Ergebnis `unreadable`. Die
// Meldung nennt nur die Spalte, nie Inhalte.
export class UnreadableRevisionError extends Error {
  constructor(column: string) {
    super(`readOrderDetail: ${column} ist nicht lesbar`);
    this.name = 'UnreadableRevisionError';
  }
}

// Die Spalten tragen NOT NULL DEFAULT '[]' (ADR 0055); ein Nicht-Array oder ein Eintrag außerhalb des Schemas wäre
// eine verletzte DB-Invariante.
// Nur die Prüfung, die jedes Zod-Schema anbietet; core hängt nicht selbst von Zod ab.
interface SnapshotSchema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

function parseSnapshots<T>(value: unknown, column: string, schema: SnapshotSchema<T>): T[] {
  if (!Array.isArray(value)) throw new UnreadableRevisionError(column);
  return value.map((entry: unknown) => {
    const parsed = schema.safeParse(entry);
    if (!parsed.success) throw new UnreadableRevisionError(column);
    return parsed.data;
  });
}

function parseChoices(value: unknown): ChoiceSnapshot[] {
  return parseSnapshots(value, 'choices_snapshot', ChoiceSnapshotSchema);
}

function parseOptions(value: unknown): OptionSnapshot[] {
  return parseSnapshots(value, 'options_snapshot', OptionSnapshotSchema);
}

function parseRemovals(value: unknown): RemovalSnapshot[] {
  return parseSnapshots(value, 'removals_snapshot', RemovalSnapshotSchema);
}

type DoneRow = ListRow & {
  ended_at: Date | string | null;
  reason_code: string | null;
};

function classifyOpen(row: ListRow): Classified<OpenOrderListItem> {
  const status = OrderStatusSchema.safeParse(row.status);
  if (!status.success) return invalidRow(status.error);
  if (hasBrokenDeliveryAddress(row)) return problemRow('delivery_without_address');
  const item = OpenOrderListItemSchema.safeParse(overviewCandidate(row, status.data));
  if (!item.success) return invalidRow(item.error);
  return { kind: 'item', item: item.data };
}

// Reihenfolge wie in der Tagesliste: zuerst der Widerspruch zwischen Zustand und Protokoll, dann die
// Adresse, dann der Grund.
function doneProblem(row: DoneRow, status: OrderStatus): OrderListProblem | null {
  if (!isTerminal(status)) return 'open_with_end_event';
  if (row.ended_at === null) return 'end_state_without_event';
  if (hasBrokenDeliveryAddress(row)) return 'delivery_without_address';
  if (reasonMismatch(status, row.reason_code)) return 'unknown_reason_code';
  return null;
}

function classifyDone(row: DoneRow): Classified<DoneOrderListItem> {
  const status = OrderStatusSchema.safeParse(row.status);
  if (!status.success) return invalidRow(status.error);
  const problem = doneProblem(row, status.data);
  if (problem !== null) return problemRow(problem);
  const item = DoneOrderListItemSchema.safeParse({
    ...overviewCandidate(row, status.data),
    delivery_address_pending: false,
    status: status.data,
    ended_at: row.ended_at === null ? null : toIso(row.ended_at),
    reason_code: row.reason_code,
  });
  if (!item.success) return invalidRow(item.error);
  return { kind: 'item', item: item.data };
}

export interface OverviewReadOptions {
  // Wird je Zeile aufgerufen, die als `invalid_list_row` ausgesondert wurde.
  readonly onInvalidRow?: InvalidRowHook;
}

// Die offene Liste nennt dazu die Uhr des Servers und das Fenster der Hervorhebung: Daran misst die Oberflaeche
// `due_at`, ohne selbst zu rechnen, wann etwas faellig ist.
export interface OpenOrdersPage extends OrdersListPage<OpenOrderListItem> {
  readonly server_time: string;
  readonly preorder_highlight_minutes: number;
}

export function readTodayOrders(
  tx: Tx,
  view: 'open',
  now: Date,
  limit?: number,
  options?: OverviewReadOptions,
): Promise<OpenOrdersPage>;
export function readTodayOrders(
  tx: Tx,
  view: 'done',
  now: Date,
  limit?: number,
  options?: OverviewReadOptions,
): Promise<OrdersListPage<DoneOrderListItem>>;
export async function readTodayOrders(
  tx: Tx,
  view: 'open' | 'done',
  now: Date,
  limit: number = ORDER_LIST_LIMIT,
  options: OverviewReadOptions = {},
): Promise<OpenOrdersPage | OrdersListPage<DoneOrderListItem>> {
  if (view === 'open') {
    // Decision A: ALLE offenen Tage. Ueber der Obergrenze bleiben die NEUESTEN erhalten — eine eben
    // angenommene Bestellung darf nie fehlen, abgeschnitten werden die aeltesten. Darum wird neueste
    // zuerst gelesen und die behaltene Seite fuer die Ausgabe (aeltester Geschaeftstag zuerst) umgedreht.
    // `o.id` macht die Ordnung bei gleicher Eingangszeit eindeutig. Je nach Verteilung kann der Planer
    // `orders_tenant_status_idx` oder `orders_tenant_business_date_idx` nutzen.
    const res = await tx.execute<ListRow>(sql`
      select ${LIST_COLUMNS}, ${PRINTED_UNACKNOWLEDGED} as printed_unacknowledged,
             ${WITHOUT_PHONE} as without_phone, ${POSSIBLE_DUPLICATE_OF} as possible_duplicate_of
        from orders o
        left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
       where o.tenant_id = ${TENANT} and o.status in ${[...OPEN_STATES]}
       order by o.business_date desc, o.created_at desc, o.id desc
       limit ${limit + 1}
    `);
    const truncated = res.rows.length > limit;
    const oldestFirst = res.rows.slice(0, limit).reverse();
    const settings = await tx.execute<{ preorder_highlight_minutes: number }>(
      sql`select preorder_highlight_minutes from tenants where id = ${TENANT}`,
    );
    const highlight = settings.rows[0]?.preorder_highlight_minutes;
    if (highlight === undefined) throw new Error('readTodayOrders: Tenant nicht lesbar');
    return {
      ...classifyPage(oldestFirst, classifyOpen, options, 'readTodayOrders'),
      truncated,
      server_time: now.toISOString(),
      preorder_highlight_minutes: highlight,
    };
  }

  // Decision C + Option A (ereignisgetrieben): aus den Endereignissen des heutigen Geschaeftstags, NICHT
  // aus allen terminalen Bestellungen. `candidates` nutzt den partiellen Index
  // `order_events_tenant_end_occurred_idx`; `latest` nimmt je Bestellung das JUENGSTE Endereignis (seq);
  // der Fensterfilter auf dem juengsten Ereignis haelt die Regel „juengstes Endereignis zaehlt" (eine
  // heute geliefert + morgen stornierte Bestellung zaehlt erst morgen).
  const { start, end, businessDate } = await businessDayContext(tx, now);
  const endedRes = await tx.execute<DoneRow>(sql`
    with candidates as (
      select distinct e.order_id
        from order_events e
       where e.tenant_id = ${TENANT}
         and e.type in ${END_TYPES}
         and e.occurred_at >= ${start} and e.occurred_at < ${end}
    ),
    latest as (
      select distinct on (e.order_id)
             e.order_id, e.occurred_at, e.payload ->> 'reason_code' as reason_code
        from order_events e
       where e.tenant_id = ${TENANT}
         and e.order_id in (select order_id from candidates)
         and e.type in ${END_TYPES}
       order by e.order_id, e.seq desc
    )
    select ${LIST_COLUMNS}, ${ERASED_COLUMN}, latest.occurred_at as ended_at, latest.reason_code
      from latest
      join orders o on o.id = latest.order_id and o.tenant_id = ${TENANT}
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
     where latest.occurred_at >= ${start} and latest.occurred_at < ${end}
     order by latest.occurred_at desc, o.created_at desc
     limit ${limit + 1}
  `);

  // Decision D (zweite, kleine Abfrage): terminale Bestellungen OHNE Endereignis, nur am heutigen
  // Geschaeftstag (Serveruhr + Tagesgrenze). Sie erscheinen als markierter `incomplete`-Eintrag.
  const noEventRes = await tx.execute<{
    id: string;
    order_number: string;
    business_date: string;
  }>(sql`
    select o.id, o.order_number, o.business_date::text as business_date
      from orders o
     where o.tenant_id = ${TENANT}
       and o.status in ${[...TERMINAL_STATES]}
       and o.business_date = ${businessDate}::date
       and not exists (
         select 1 from order_events e
          where e.order_id = o.id and e.tenant_id = o.tenant_id
            and e.type in ${END_TYPES}
       )
     order by o.created_at desc
     limit ${limit + 1}
  `);

  const endedTruncated = endedRes.rows.length > limit;
  const noEventTruncated = noEventRes.rows.length > limit;
  const endedPage = endedTruncated ? endedRes.rows.slice(0, limit) : endedRes.rows;
  const noEventPage = noEventTruncated ? noEventRes.rows.slice(0, limit) : noEventRes.rows;

  const { orders, incomplete } = classifyPage(endedPage, classifyDone, options, 'readTodayOrders');
  for (const row of noEventPage) {
    incomplete.push(checkedIncompleteOf(row, 'end_state_without_event', 'readTodayOrders'));
  }
  // Was der Inhaber als gesehen markiert hat, nennt die Annahme nicht mehr (ADR 0041).
  return {
    orders,
    incomplete: await unreviewedIncomplete(tx, incomplete),
    truncated: endedTruncated || noEventTruncated,
  };
}

export type OrderDetailResult =
  | { readonly ok: true; readonly detail: OrderDetail }
  | { readonly ok: false; readonly reason: 'not_found' };

type DetailHeadRow = {
  id: string;
  order_number: string;
  order_type: string;
  status: string;
  channel: string;
  acknowledged: boolean;
  is_preorder: boolean;
  is_test: boolean;
  current_revision: Numeric;
  business_date: string;
  created_at: Date | string;
  confirmed_minutes: Numeric | null;
  requested_time: Date | string | null;
  quoted_minutes: Numeric | null;
  subtotal_cents: Numeric;
  total_cents: Numeric;
  manual_total_cents: Numeric | null;
  delivery_fee_cents: Numeric | null;
  details_order_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  note: string | null;
  delivery_street: string | null;
  delivery_house_number: string | null;
  delivery_postal_code: string | null;
  delivery_city_district: string | null;
  delivery_floor: string | null;
  zone_name: string | null;
  ended_at: Date | string | null;
  reason_code: string | null;
  customer_data_erased: boolean;
};

type DetailItemRow = {
  position_no: Numeric;
  quantity: Numeric;
  item_number_snapshot: string | null;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  unit_price_cents: Numeric;
  line_total_cents: Numeric;
  choices_snapshot: unknown;
  options_snapshot: unknown;
  removals_snapshot: unknown;
  credit_cents: Numeric;
  note: string | null;
  offer_id: string | null;
  offer_name_snapshot: string | null;
  list_price_cents: Numeric | null;
  combo_group_no: Numeric | null;
};

// Adresse im Detail. Eine Lieferung MUSS eine PLZ haben; fehlt sie, ist der Beleg inkonsistent → laut
// (das Detail bleibt 500, Decision D). Strasse und Hausnummer duerfen fehlen (Nachtrag 2026-11-04 in
// ADR 0040). Nach geloeschten Kundendaten gibt es keine Adresse mehr, und das ist kein Fehler (Q84).
function detailAddress(head: DetailHeadRow): OrderDetailAddress | null {
  if (head.order_type !== 'delivery' || head.customer_data_erased) return null;
  const { delivery_postal_code } = head;
  if (delivery_postal_code === null) {
    throw new Error('readOrderDetail: Lieferung ohne PLZ in der Adresse (Invariante)'); // fluvo-pii-ok: fester Text ohne Werte
  }
  return {
    street: head.delivery_street,
    house_number: head.delivery_house_number,
    postal_code: delivery_postal_code,
    city_district: head.delivery_city_district,
    floor: head.delivery_floor,
  };
}

function detailDelivery(head: DetailHeadRow): OrderDetailDelivery | null {
  if (head.order_type !== 'delivery') return null;
  const { zone_name, delivery_fee_cents } = head;
  if (zone_name === null || delivery_fee_cents === null) {
    throw new Error('readOrderDetail: Lieferung ohne Zone/Gebuehr (Invariante)');
  }
  return { zone_name, fee_cents: toCents(delivery_fee_cents) };
}

// Gesamtpreis von Hand (ADR 0048): `total_cents` ist dann der gesetzte Betrag, die berechnete Summe
// ergibt sich aus Warenwert und eingefrorener Gebuehr — dieselbe Rechnung wie beim Anlegen.
function detailManualTotal(head: DetailHeadRow): OrderDetailManualTotal | null {
  if (head.manual_total_cents === null) return null;
  return {
    computed_total_cents: computedTotalOf({
      subtotal_cents: toCents(head.subtotal_cents),
      delivery_fee_cents:
        head.delivery_fee_cents === null ? null : toCents(head.delivery_fee_cents),
    }),
  };
}

function detailCustomer(
  head: DetailHeadRow,
  address: OrderDetailAddress | null,
): OrderDetailCustomer | null {
  if (head.details_order_id === null) return null;
  return {
    contact_name: head.contact_name,
    contact_phone: head.contact_phone,
    note: head.note,
    address,
  };
}

function pricesAt(prices: readonly FrozenPriceColumns[], index: number): FrozenPriceColumns {
  const columns = prices[index];
  if (columns === undefined) throw new Error('readOrderDetail: price columns missing (invariant)');
  return columns;
}

// Die Kombi-Gruppen der Fassung im Detail (ADR 0065, Nachtrag 2026-11-19): je Gruppe ihre Positionen mit Anteil (dem
// Einzelpreis), Kartenpreis und dem Betrag obendrauf, damit Bon und Oberflaeche nichts rechnen. Die Gruppen muessen zu den Zeilen passen wie beim Aendern (`checkRevisionCombos`);
// sonst bricht das Detail laut ab, die Meldung nennt keine Inhalte.
function detailComboGroups(
  groups: readonly RevisionComboGroup[],
  positions: readonly OrderDetailPosition[],
  prices: readonly FrozenPriceColumns[],
): FrozenComboGroup[] {
  const bound = positions.map((position, index) => ({
    position_no: position.position_no,
    quantity: position.quantity,
    unit_price_cents: position.unit_price_cents,
    line_total_cents: position.line_total_cents,
    combo: frozenComboOf(pricesAt(prices, index)),
  }));
  checkRevisionCombos(groups, bound);
  return groups.map((group) => ({
    group_no: group.group_no,
    offer_id: group.offer_id,
    name: group.name,
    combo_price_cents: group.combo_price_cents,
    list_price_sum_cents: group.list_price_sum_cents,
    positions: bound.flatMap((line) =>
      line.combo?.group_no === group.group_no
        ? [
            {
              position_no: line.position_no,
              share_cents: line.unit_price_cents,
              list_price_cents: line.combo.list_price_cents,
              // Menge 1 (`checkRevisionCombos`): was die Zeile ueber den Anteil hinaus kostet.
              on_top_cents: onTopCentsOf({
                line_total_cents: line.line_total_cents,
                share_cents: line.unit_price_cents,
              }),
            },
          ]
        : [],
    ),
  }));
}

// Positionen und Kombi-Gruppen einer Fassung, wie Detail und Bon sie zeigen: eingefrorene Kopien, Notizen je Fassung.
// Gemeinsamer Teil von `readOrderDetail` (heutige Fassung) und `readRevisionPositions` (genannte Fassung).
async function readRevisionContent(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<Pick<OrderDetail, 'positions' | 'combo_groups'>> {
  const itemsRes = await tx.execute<DetailItemRow>(sql`
    select i.position_no, i.quantity, i.item_number_snapshot, i.item_name_snapshot,
           i.variant_name_snapshot, i.unit_price_cents, i.line_total_cents, i.choices_snapshot,
           i.options_snapshot,
           i.removals_snapshot, i.credit_cents, n.note,
           i.offer_id, i.offer_name_snapshot, i.list_price_cents, i.combo_group_no
      from order_items i
      left join order_item_notes n
        on n.order_id = i.order_id and n.revision = i.revision and n.position_no = i.position_no
       and n.tenant_id = i.tenant_id
     where i.tenant_id = ${TENANT} and i.order_id = ${orderId} and i.revision = ${revision}
     order by i.position_no
  `);

  const prices = itemsRes.rows.map((row): FrozenPriceColumns => ({
    offer_id: row.offer_id,
    offer_name_snapshot: row.offer_name_snapshot,
    list_price_cents: row.list_price_cents,
    unit_price_cents: toCents(row.unit_price_cents),
    combo_group_no: row.combo_group_no,
  }));
  const positions: OrderDetailPosition[] = itemsRes.rows.map((row, index) => ({
    position_no: Number(row.position_no),
    quantity: Number(row.quantity),
    item_number: row.item_number_snapshot,
    item_name: row.item_name_snapshot,
    variant_name: row.variant_name_snapshot,
    unit_price_cents: toCents(row.unit_price_cents),
    line_total_cents: toCents(row.line_total_cents),
    choices: parseChoices(row.choices_snapshot),
    options: parseOptions(row.options_snapshot),
    removals: parseRemovals(row.removals_snapshot),
    credit_cents: toCents(row.credit_cents),
    note: row.note,
    // Die eingefrorene Kopie, nie das heutige Angebot: Umbenennen oder Entfernen erreicht den Beleg nicht. Eine
    // Kombi-Zeile hat kein Angebot; ihr Einzelpreis ist der Anteil am Kombipreis.
    offer: frozenOfferOf(pricesAt(prices, index)),
  }));
  const comboGroups = detailComboGroups(
    await readRevisionComboGroups(tx, orderId, revision),
    positions,
    prices,
  );
  return { positions, combo_groups: comboGroups };
}

// Positionen, Kombi-Gruppen und zahlbarer Betrag EINER Fassung (FA-06 4e): Ein geänderter Bon markiert gegen die
// Fassung, die schon gedruckt ist. Eine ungültige, fremde oder unbekannte Bestellung und eine unbekannte Fassung geben
// dasselbe `not_found` (kein Orakel). `unreadable`: Eine eingefrorene Kopie der Fassung ist nicht zu lesen.
export type RevisionPositions = Pick<OrderDetail, 'positions' | 'combo_groups' | 'total_cents'>;
export type RevisionPositionsResult =
  | { readonly ok: true; readonly revision: RevisionPositions }
  | { readonly ok: false; readonly reason: 'not_found' | 'unreadable' };

export async function readRevisionPositions(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<RevisionPositionsResult> {
  if (!StoredIdSchema.safeParse(orderId).success) return { ok: false, reason: 'not_found' };
  if (!Number.isInteger(revision) || revision < 1) return { ok: false, reason: 'not_found' };
  const res = await tx.execute<{ total_cents: number | string }>(sql`
    select total_cents
      from order_revisions
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
  `);
  const row = res.rows[0];
  if (row === undefined) return { ok: false, reason: 'not_found' };
  let content: Pick<OrderDetail, 'positions' | 'combo_groups'>;
  try {
    content = await readRevisionContent(tx, orderId, revision);
  } catch (error) {
    if (error instanceof UnreadableRevisionError) return { ok: false, reason: 'unreadable' };
    throw error;
  }
  return { ok: true, revision: { ...content, total_cents: toCents(row.total_cents) } };
}

export async function readOrderDetail(tx: Tx, orderId: string): Promise<OrderDetailResult> {
  // Eine ungueltige, fremde oder unbekannte ID gibt dasselbe `not_found` (kein Orakel).
  // Eine fehlerhafte ID erreicht die Abfrage nie: Postgres liest den Parameter als uuid und braeche
  // sonst Abfrage und Transaktion mit einem Fehler ab.
  if (!StoredIdSchema.safeParse(orderId).success) return { ok: false, reason: 'not_found' };

  const headRes = await tx.execute<DetailHeadRow>(sql`
    select o.id, o.order_number, o.order_type, o.status, o.channel, o.acknowledged, o.is_preorder,
           o.is_test, o.current_revision, o.business_date::text as business_date, o.created_at,
           o.confirmed_minutes, o.requested_time, o.quoted_minutes,
           o.subtotal_cents, o.total_cents, o.manual_total_cents, o.delivery_fee_cents,
           d.order_id as details_order_id, d.contact_name, d.contact_phone, d.note,
           d.delivery_street, d.delivery_house_number, d.delivery_postal_code,
           d.delivery_city_district, d.delivery_floor,
           z.name as zone_name,
           ev.occurred_at as ended_at, ev.reason_code,
           ${CUSTOMER_DATA_ERASED} as customer_data_erased
      from orders o
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
      left join delivery_zones z on z.id = o.delivery_zone_id and z.tenant_id = o.tenant_id
      left join lateral (
        select e.occurred_at, e.payload ->> 'reason_code' as reason_code
          from order_events e
         where e.order_id = o.id and e.tenant_id = o.tenant_id
           and e.type in ${END_TYPES}
         order by e.seq desc
         limit 1
      ) ev on true
     where o.tenant_id = ${TENANT} and o.id = ${orderId}
  `);
  const head = headRes.rows[0];
  if (head === undefined) return { ok: false, reason: 'not_found' };

  const status = OrderStatusSchema.parse(head.status);
  // Inkonsistente Belege brechen im Detail laut ab (→ 500) — nur die Listen fangen sie ab (Decision D).
  if (isTerminal(status) && head.ended_at === null) {
    throw new Error('readOrderDetail: Endzustand ohne Endereignis (Invariante verletzt)');
  }
  const address = detailAddress(head);
  const delivery = detailDelivery(head);
  const customer = detailCustomer(head, address);

  const currentRevision = Number(head.current_revision);
  const { positions, combo_groups: comboGroups } = await readRevisionContent(
    tx,
    orderId,
    currentRevision,
  );

  const detail: OrderDetail = {
    id: head.id,
    order_number: head.order_number,
    order_type: OrderTypeSchema.parse(head.order_type),
    status,
    channel: ChannelSchema.parse(head.channel),
    acknowledged: head.acknowledged,
    is_preorder: head.is_preorder,
    is_test: head.is_test,
    current_revision: currentRevision,
    business_date: head.business_date,
    received_at: toIso(head.created_at),
    due_at: dueAtOf(head),
    confirmed_minutes: head.confirmed_minutes === null ? null : Number(head.confirmed_minutes),
    quoted_minutes: head.quoted_minutes === null ? null : Number(head.quoted_minutes),
    subtotal_cents: toCents(head.subtotal_cents),
    total_cents: toCents(head.total_cents),
    manual_total: detailManualTotal(head),
    positions,
    combo_groups: comboGroups,
    customer,
    delivery,
    delivery_address_pending: isDeliveryAddressPending({
      ...head,
      status,
      has_postal_code: head.delivery_postal_code !== null,
    }),
    ended_at: head.ended_at === null ? null : toIso(head.ended_at),
    reason_code: reasonCodeOf(head.reason_code),
    ...(head.customer_data_erased ? { customer_data_erased: true } : {}),
  };
  return { ok: true, detail };
}
