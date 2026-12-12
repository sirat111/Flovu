import { sql, type Tx } from '@fluvo/db';
import {
  CallbackDraftSchema,
  CallbackReasonSchema,
  type CustomerDataCallbackTicket,
  type CustomerDataEntry,
  type CustomerDataLookupBody,
  type CustomerDataOrder,
  type CustomerDataReport,
  OrderTypeSchema,
  phoneKeyOf,
} from '@fluvo/schemas';
import { toIso } from './order-list-rows.js';
import { readTenantPhoneKeys } from './phone-key-rule.js';
import { TENANT } from './sql-helpers.js';

// Auskunft fuer den Inhaber (ADR 0066 Abschnitte 3b und 5, Entscheidung vom 2026-11-19): zu einer Rufnummer der
// Kundeneintrag und alle Bestellungen mit Kundendaten, ueber alle Zeitraeume; zu einer Bestellnummer die Kundendaten
// genau dieser Bestellung. Gefunden wird wie beim Loeschweg: ueber den Schluessel der Rufnummer oder den Verweis auf den
// Kundeneintrag, damit die Auskunft genau das zeigt, was „Alles loeschen" entfernt. Nur Kundendaten (Klasse a) und je
// Bestellung Nummer, Zeitpunkt und Art; dazu die Rueckruf-Zettel mit dieser Nummer oder an diesen Bestellungen (ADR
// 0074), vom Entwurf nur Name, Adresse und die Zahl der Positionen. Gerichte und Betraege bleiben im Beleg. Nur lesen. Unbekannt und fremd (RLS)
// sind dasselbe leere Ergebnis.

type Sql = ReturnType<typeof sql>;

const EMPTY: CustomerDataReport = { customer: null, orders: [] };

type CustomerRow = Omit<CustomerDataEntry, 'created_at' | 'last_order_at'> & {
  readonly id: string;
  readonly created_at: Date | string;
  readonly last_order_at: Date | string | null;
};

type OrderRow = Omit<CustomerDataOrder, 'created_at' | 'order_type' | 'position_notes'> & {
  readonly created_at: Date | string;
  readonly order_type: string;
};

type NoteRow = { readonly order_id: string; readonly note: string };

async function customerOf(tx: Tx, phoneKey: string): Promise<CustomerRow | null> {
  const res = await tx.execute<CustomerRow>(sql`
    select id, phone_display, name, street, house_number, postal_code, city_district, floor, created_at,
           last_order_at
      from customers
     where tenant_id = ${TENANT} and phone_key = ${phoneKey}
  `);
  return res.rows[0] ?? null;
}

// Bestellungen, die ein Rueckruf-Zettel mit dieser Nummer nennt; der Loeschweg nimmt sie genauso mit.
function ofTicketWith(orderId: Sql, phoneKey: string): Sql {
  return sql`${orderId} in (
    select t.order_id from callback_tickets t
     where t.tenant_id = ${TENANT} and t.callback_phone_key = ${phoneKey} and t.order_id is not null)`;
}

// Die Kundendaten der Bestellungen; `orders` nur fuer Nummer, Zeitpunkt und Art.
async function ordersWhere(
  tx: Tx,
  match:
    | { readonly phoneKey: string; readonly customerId: string | null }
    | { readonly orderNumber: string },
): Promise<readonly OrderRow[]> {
  const filter =
    'orderNumber' in match
      ? sql`o.order_number = ${match.orderNumber}`
      : sql`(d.contact_phone_key = ${match.phoneKey} or d.customer_id = ${match.customerId}::uuid
          or ${ofTicketWith(sql`d.order_id`, match.phoneKey)})`;
  const res = await tx.execute<OrderRow>(sql`
    select o.id as order_id, o.order_number, o.created_at, o.order_type,
           d.contact_name, d.contact_phone, d.delivery_street, d.delivery_house_number,
           d.delivery_postal_code, d.delivery_city_district, d.delivery_floor, d.note, d.end_reason_note
      from order_customer_details d
      join orders o on o.tenant_id = d.tenant_id and o.id = d.order_id
     where d.tenant_id = ${TENANT} and ${filter}
     order by o.created_at desc, o.id
  `);
  return res.rows;
}

// Bestellungen ohne Kundendaten-Zeile, etwa eine Abholung ohne Kontakt, mit Positionsnotizen oder einem
// Rueckruf-Zettel: erreichbar ueber die Bestellnummer oder die Nummer auf dem Zettel.
async function ordersWithoutDetails(
  tx: Tx,
  match: { readonly orderNumber: string } | { readonly phoneKey: string },
): Promise<readonly OrderRow[]> {
  const filter =
    'orderNumber' in match
      ? sql`o.order_number = ${match.orderNumber}`
      : ofTicketWith(sql`o.id`, match.phoneKey);
  const res = await tx.execute<OrderRow>(sql`
    select o.id as order_id, o.order_number, o.created_at, o.order_type,
           null as contact_name, null as contact_phone, null as delivery_street, null as delivery_house_number,
           null as delivery_postal_code, null as delivery_city_district, null as delivery_floor, null as note,
           null as end_reason_note
      from orders o
     where o.tenant_id = ${TENANT}
       and ${filter}
       and not exists (
         select 1 from order_customer_details d where d.tenant_id = o.tenant_id and d.order_id = o.id)
       and (exists (select 1 from order_item_notes n where n.tenant_id = o.tenant_id and n.order_id = o.id)
         or exists (select 1 from callback_tickets t where t.tenant_id = o.tenant_id and t.order_id = o.id))
     order by o.created_at desc, o.id
  `);
  return res.rows;
}

// Je Bestellung jede Notiz nur einmal, in der Reihenfolge ihres ersten Auftretens ueber die Fassungen.
async function notesOf(
  tx: Tx,
  orderIds: readonly string[],
): Promise<ReadonlyMap<string, string[]>> {
  const notes = new Map<string, string[]>();
  if (orderIds.length === 0) return notes;
  const res = await tx.execute<NoteRow>(sql`
    select order_id, note
      from order_item_notes
     where tenant_id = ${TENANT} and order_id in ${[...orderIds]}
     order by order_id, revision, position_no
  `);
  for (const row of res.rows) {
    const list = notes.get(row.order_id) ?? [];
    if (!list.includes(row.note)) list.push(row.note);
    notes.set(row.order_id, list);
  }
  return notes;
}

type TicketRow = {
  readonly id: string;
  readonly created_at: Date | string;
  readonly resolved_at: Date | string | null;
  readonly reason: string;
  readonly callback_phone: string | null;
  readonly draft: unknown;
};

// Dieselbe Menge, die der Loeschweg entfernt: ueber den Schluessel der Nummer oder die gefundenen Bestellungen.
async function ticketsOf(
  tx: Tx,
  match: { readonly phoneKey: string | null; readonly orderIds: readonly string[] },
): Promise<readonly CustomerDataCallbackTicket[]> {
  if (match.phoneKey === null && match.orderIds.length === 0) return [];
  const ofOrders =
    match.orderIds.length === 0 ? sql`false` : sql`order_id in ${[...match.orderIds]}`;
  const res = await tx.execute<TicketRow>(sql`
    select id, created_at, resolved_at, reason, callback_phone, draft
      from callback_tickets
     where tenant_id = ${TENANT} and (callback_phone_key = ${match.phoneKey} or ${ofOrders})
     order by created_at desc, id
  `);
  return res.rows.map((row) => {
    const parsed = CallbackDraftSchema.nullable().safeParse(row.draft);
    if (!parsed.success) throw new Error('readCustomerData: Entwurf eines Zettels unlesbar');
    const address = parsed.data?.delivery_address;
    return {
      ticket_id: row.id,
      created_at: toIso(row.created_at),
      resolved_at: row.resolved_at === null ? null : toIso(row.resolved_at),
      reason: CallbackReasonSchema.parse(row.reason),
      callback_phone: row.callback_phone,
      contact_name: parsed.data?.contact_name ?? null,
      street: address?.street ?? null,
      house_number: address?.house_number ?? null,
      postal_code: address?.postal_code ?? null,
      city_district: address?.city_district ?? null,
      floor: address?.floor ?? null,
      item_count: parsed.data?.items?.length ?? 0,
    };
  });
}

function entryOf(row: CustomerRow): CustomerDataEntry {
  return {
    phone_display: row.phone_display,
    name: row.name,
    street: row.street,
    house_number: row.house_number,
    postal_code: row.postal_code,
    city_district: row.city_district,
    floor: row.floor,
    created_at: toIso(row.created_at),
    last_order_at: row.last_order_at === null ? null : toIso(row.last_order_at),
  };
}

async function reportOf(
  tx: Tx,
  customer: CustomerRow | null,
  rows: readonly OrderRow[],
  phoneKey: string | null,
): Promise<CustomerDataReport> {
  const notes = await notesOf(
    tx,
    rows.map((row) => row.order_id),
  );
  const orders = rows.map((row): CustomerDataOrder => ({
    ...row,
    created_at: toIso(row.created_at),
    order_type: OrderTypeSchema.parse(row.order_type),
    position_notes: notes.get(row.order_id) ?? [],
  }));
  const tickets = await ticketsOf(tx, { phoneKey, orderIds: rows.map((row) => row.order_id) });
  return {
    customer: customer === null ? null : entryOf(customer),
    orders,
    ...(tickets.length === 0 ? {} : { callback_tickets: [...tickets] }),
  };
}

// „0405" und „405" meinen dieselbe Bestellung; die Nummern selbst haben keine fuehrende Null.
function orderNumberOf(raw: string): string {
  const trimmed = raw.replace(/^0+/, '');
  return trimmed === '' ? '0' : trimmed;
}

export async function readCustomerData(
  tx: Tx,
  lookup: CustomerDataLookupBody,
): Promise<CustomerDataReport> {
  if (lookup.by === 'order_number') {
    const orderNumber = orderNumberOf(lookup.order_number);
    const withDetails = await ordersWhere(tx, { orderNumber });
    const rows =
      withDetails.length > 0 ? withDetails : await ordersWithoutDetails(tx, { orderNumber });
    return reportOf(tx, null, rows, null);
  }
  // Dieselbe Regel wie beim Merken, mit Ortsvorwahl; die eigene Nummer des Restaurants ist hier nicht ausgenommen.
  const phoneKey = phoneKeyOf(lookup.phone, (await readTenantPhoneKeys(tx)).rule);
  if (phoneKey === null) return EMPTY;
  const customer = await customerOf(tx, phoneKey);
  const rows = [
    ...(await ordersWhere(tx, { phoneKey, customerId: customer?.id ?? null })),
    ...(await ordersWithoutDetails(tx, { phoneKey })),
  ].sort((x, y) => toIso(y.created_at).localeCompare(toIso(x.created_at)));
  return reportOf(tx, customer, rows, phoneKey);
}
