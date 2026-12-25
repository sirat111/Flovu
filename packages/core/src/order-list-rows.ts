import { sql, type Tx } from '@fluvo/db';
import {
  CancelReasonSchema,
  EndedUnpaidReasonSchema,
  fieldIssuesOf,
  IncompleteOrderListItemSchema,
  OPEN_STATES,
  OrderEndReasonCodeSchema,
  type FieldIssue,
  type IncompleteOrderListItem,
  type OrderEndReasonCode,
  type OrderListAddress,
  type OrderListProblem,
  type OrderStatus,
  type OrderType,
} from '@fluvo/schemas';
import { businessDateFor, businessDayBoundsUtc } from './business-date.js';
import { dueAtOf } from './order-time.js';
import { TENANT } from './sql-helpers.js';

// Gemeinsame Bausteine der Listen-Lesewege (Uebersicht und „Heute"): dieselbe Zeilenform, dieselbe
// Adresszeile ohne PLZ, dieselben Problemarten. Nur intern — bewusst NICHT aus index.ts exportiert.

export type Numeric = string | number;

// Wird je Zeile aufgerufen, die als `invalid_list_row` ausgesondert wurde (nur fuers Log). Die Ursache
// steht nur als Feldpfad und Zod-Code darin, nie Meldung oder Wert — die Werte sind Personendaten.
export type InvalidRowHook = (orderId: string, issues: readonly FieldIssue[]) => void;

// Die vier Endereignis-Arten. Muss mit dem Praedikat des Teilindex `order_events_tenant_end_occurred_idx`
// (Migration 0015) uebereinstimmen, sonst nutzt der Planer den Index fuer „heute beendet" nicht mehr.
export const END_TYPES = sql`('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')`;

// Geschaeftstag des Tenants zu einem Zeitpunkt: Datum und UTC-Grenzen `[start, end)`.
export interface DayContext {
  readonly start: Date;
  readonly end: Date;
  readonly businessDate: string;
}

export function toCents(value: Numeric): number {
  return Number(value);
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

const CANCEL_REASONS: ReadonlySet<string> = new Set(CancelReasonSchema.options);
const UNPAID_REASONS: ReadonlySet<string> = new Set(EndedUnpaidReasonSchema.options);

export function reasonCodeOf(value: string | null): OrderEndReasonCode | null {
  return value === null ? null : OrderEndReasonCodeSchema.parse(value);
}

// Gemeinsame Spalten der Listen. Von der PLZ liest die Liste nur, OB sie da ist, nie ihren Wert (der
// steht nur im Detail). Die Rufnummer kommt nie heraus; die offene Liste vergleicht sie nur in der
// Datenbank (`call-marks.ts`).
export type ListRow = {
  id: string;
  order_number: string;
  order_type: string;
  status: string;
  channel: string;
  acknowledged: boolean;
  is_preorder: boolean;
  business_date: string;
  created_at: Date | string;
  confirmed_minutes: Numeric | null;
  requested_time: Date | string | null;
  total_cents: Numeric;
  // Gesamtpreis von Hand gesetzt (ADR 0048); der Betrag selbst bleibt in der Liste aussen vor.
  manual_total: boolean;
  contact_name: string | null;
  delivery_street: string | null;
  delivery_house_number: string | null;
  has_postal_code: boolean;
  delivery_city_district: string | null;
  // Die Kundendaten wurden ueber den Loeschweg entfernt (Ereignis `customer_data.erased`, Q84). Nur in den Listen mit
  // beendeten Bestellungen gelesen (`ERASED_COLUMN`): Offene werden nie geloescht.
  customer_data_erased?: boolean;
  // Der Bon wurde ohne Quittieren ausgeloest (Ereignis `order.printed_unacknowledged`). Nur in der offenen Liste gelesen.
  printed_unacknowledged?: boolean;
  // Lieferung ohne Rufnummer und die Nummer der Bestellung, der diese womoeglich gleicht (`call-marks.ts`). Nur in der
  // offenen Liste gelesen.
  without_phone?: boolean;
  possible_duplicate_of?: string | null;
};

// Ob die Kundendaten der Bestellung `o` geloescht wurden (ADR 0066 Abschnitt 4, Q84): Das Merkmal steht nur im
// Ereignisprotokoll, der Beleg bleibt unberuehrt. Traegt der Index `order_events_tenant_order_seq_uq`.
export const CUSTOMER_DATA_ERASED = sql`exists (
    select 1 from order_events x
     where x.tenant_id = ${TENANT} and x.order_id = o.id and x.type = 'customer_data.erased'
  )`;

export const LIST_COLUMNS = sql`
  o.id, o.order_number, o.order_type, o.status, o.channel, o.acknowledged, o.is_preorder,
  o.business_date::text as business_date, o.created_at, o.total_cents,
  o.confirmed_minutes, o.requested_time,
  (o.manual_total_cents is not null) as manual_total,
  (d.delivery_postal_code is not null) as has_postal_code,
  d.contact_name, d.delivery_street, d.delivery_house_number, d.delivery_city_district
`;

// Das Merkmal als Listenspalte, fuer Listen, die beendete Bestellungen tragen (erledigt, „Heute").
export const ERASED_COLUMN = sql`${CUSTOMER_DATA_ERASED} as customer_data_erased`;

export function incompleteOf(
  row: Pick<ListRow, 'id' | 'order_number' | 'business_date'>,
  problem: OrderListProblem,
): IncompleteOrderListItem {
  return {
    id: row.id,
    order_number: row.order_number,
    business_date: row.business_date,
    problem,
  };
}

// Eine Lieferung ohne PLZ ist inkonsistent, denn Zone, Gebuehr und Summe haengen an ihr. Das schliesst
// die fehlende Kundenzeile ein, weil der Left Join dann ebenfalls NULL liefert. Strasse und Hausnummer
// duerfen fehlen (Nachtrag 2026-11-04 in ADR 0040); Abholung/Mitnehmen tragen keine Adresse. Wurden die
// Kundendaten geloescht, fehlt die Adresse mit Absicht: kein kaputter Beleg (Q84). Wer nur offene Bestellungen
// liest, laesst das Merkmal weg, denn offene werden nie geloescht.
export function hasBrokenDeliveryAddress(
  row: Pick<ListRow, 'order_type' | 'has_postal_code'> & {
    readonly customer_data_erased?: boolean;
  },
): boolean {
  return row.order_type === 'delivery' && !row.has_postal_code && row.customer_data_erased !== true;
}

// Offene Lieferung mit PLZ, bei der Strasse oder Hausnummer fehlt. Eine beendete Bestellung traegt
// `false`, weil es dort nichts mehr nachzutragen gibt. Eine Quelle fuer Listen und Detail.
export function isDeliveryAddressPending(order: {
  readonly order_type: string;
  readonly status: OrderStatus;
  readonly delivery_street: string | null;
  readonly delivery_house_number: string | null;
  readonly has_postal_code: boolean;
}): boolean {
  return (
    order.order_type === ('delivery' satisfies OrderType) &&
    OPEN_STATES.includes(order.status) &&
    order.has_postal_code &&
    (order.delivery_street === null || order.delivery_house_number === null)
  );
}

// Adresszeile der Liste (nur Lieferung, ohne PLZ), auch mit Luecke. Der Aufrufer hat inkonsistente
// Lieferungen zuvor als `incomplete` ausgesondert. Nach geloeschten Kundendaten gibt es keine Adresse mehr.
export function listAddress(
  row: Pick<
    ListRow,
    'order_type' | 'delivery_street' | 'delivery_house_number' | 'delivery_city_district'
  > & { readonly customer_data_erased?: boolean },
): OrderListAddress | null {
  if (row.order_type !== 'delivery' || row.customer_data_erased === true) return null;
  return {
    street: row.delivery_street,
    house_number: row.delivery_house_number,
    city_district: row.delivery_city_district,
  };
}

// Gemeinsame Felder eines Listeneintrags der Uebersicht aus den Rohwerten; geprueft wird der Eintrag
// danach als Ganzes gegen das Listen-Schema, damit eine formwidrige Zeile die Liste nicht kippt.
export function overviewCandidate(row: ListRow, status: OrderStatus): Record<string, unknown> {
  return {
    id: row.id,
    order_number: row.order_number,
    order_type: row.order_type,
    channel: row.channel,
    acknowledged: row.acknowledged,
    is_preorder: row.is_preorder,
    business_date: row.business_date,
    received_at: toIso(row.created_at),
    due_at: dueAtOf(row),
    contact_name: row.contact_name,
    total_cents: toCents(row.total_cents),
    manual_total: row.manual_total,
    delivery_address: listAddress(row),
    delivery_address_pending: isDeliveryAddressPending({ ...row, status }),
    ...(row.customer_data_erased === true ? { customer_data_erased: true } : {}),
    ...(row.printed_unacknowledged === true ? { printed_unacknowledged: true } : {}),
    ...(row.without_phone === true ? { without_phone: true } : {}),
    ...(typeof row.possible_duplicate_of === 'string'
      ? { possible_duplicate_of: row.possible_duplicate_of }
      : {}),
  };
}

// Auch der personenfreie Ersatzeintrag muss seine Form halten (z. B. nicht-leere Bestellnummer). Haelt
// er sie nicht, ist das eine verletzte DB-Invariante: laut werfen, mit ID und Feldpfaden, ohne Werte.
export function checkedIncompleteOf(
  row: Pick<ListRow, 'id' | 'order_number' | 'business_date'>,
  problem: OrderListProblem,
  reader: string,
): IncompleteOrderListItem {
  const entry = IncompleteOrderListItemSchema.safeParse(incompleteOf(row, problem));
  if (entry.success) return entry.data;
  const paths = fieldIssuesOf(entry.error)
    .map((issue) => issue.path)
    .join(', ');
  throw new Error(
    `${reader}: Bestellung ${row.id} ohne gueltigen Ersatzeintrag (Felder: ${paths})`,
  );
}

// Ergebnis der Pruefung einer Listenzeile: ein voller Eintrag oder ein personenfreier `incomplete`-Eintrag.
export type Classified<Item> =
  | { readonly kind: 'item'; readonly item: Item }
  | {
      readonly kind: 'incomplete';
      readonly problem: OrderListProblem;
      readonly issues: readonly FieldIssue[];
    };

// Eine Zeile, die die Listenform verletzt, kippt die Liste nicht (das waere ein 500 fuer alle), sondern
// steht personenfrei in `incomplete`; die Ursache nur als Feldpfad und Zod-Code.
export function invalidRow(error: Parameters<typeof fieldIssuesOf>[0]): Classified<never> {
  return { kind: 'incomplete', problem: 'invalid_list_row', issues: fieldIssuesOf(error) };
}

export function problemRow(problem: OrderListProblem): Classified<never> {
  return { kind: 'incomplete', problem, issues: [] };
}

// Teilt eine (bereits begrenzte) Trefferseite: intakte Zeilen werden zu vollen Eintraegen,
// inkonsistente zu markierten, gepruefte `incomplete`-Eintraegen. `reader` nennt den Leseweg in
// der Meldung, falls schon der Ersatzeintrag seine Form verletzt.
export function classifyPage<
  Row extends Pick<ListRow, 'id' | 'order_number' | 'business_date'>,
  Item,
>(
  page: readonly Row[],
  classifyRow: (row: Row) => Classified<Item>,
  options: { readonly onInvalidRow?: InvalidRowHook },
  reader: string,
): { orders: Item[]; incomplete: IncompleteOrderListItem[] } {
  const orders: Item[] = [];
  const incomplete: IncompleteOrderListItem[] = [];
  for (const row of page) {
    const result = classifyRow(row);
    if (result.kind === 'item') {
      orders.push(result.item);
      continue;
    }
    if (result.problem === 'invalid_list_row') options.onInvalidRow?.(row.id, result.issues);
    incomplete.push(checkedIncompleteOf(row, result.problem, reader));
  }
  return { orders, incomplete };
}

// Grund muss zum Endzustand passen (K3); sonst inkonsistent.
export function reasonMismatch(status: string, reason: string | null): boolean {
  if (status === 'cancelled') return reason === null || !CANCEL_REASONS.has(reason);
  if (status === 'ended_unpaid') return reason === null || !UNPAID_REASONS.has(reason);
  return reason !== null;
}

// Geschaeftstag des Tenants zu `now` und seine UTC-Grenzen — eine Quelle fuer beide Lesewege, damit
// „heute" in Uebersicht und „Heute"-Seite nie auseinanderlaeuft.
export async function businessDayContext(tx: Tx, now: Date): Promise<DayContext> {
  const res = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = res.rows[0];
  if (tenant === undefined) throw new Error('businessDayContext: Tenant nicht lesbar');
  return dayContextOf(now, tenant.timezone, tenant.business_day_cutoff);
}

// Dieselbe Rechnung fuer Aufrufer, die Zeitzone und Tagesgrenze schon gelesen haben.
export function dayContextOf(now: Date, timezone: string, cutoff: string): DayContext {
  const { start, end } = businessDayBoundsUtc(now, timezone, cutoff);
  return { start, end, businessDate: businessDateFor(now, timezone, cutoff) };
}
