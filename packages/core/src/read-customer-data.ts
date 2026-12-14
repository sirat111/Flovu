import { sql, type Tx } from '@fluvo/db';
import {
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
// Bestellung Nummer, Zeitpunkt und Art; Gerichte und Betraege bleiben im Beleg. Nur lesen. Unbekannt und fremd (RLS)
// sind dasselbe leere Ergebnis.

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
      : sql`(d.contact_phone_key = ${match.phoneKey} or d.customer_id = ${match.customerId}::uuid)`;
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

// Positionsnotizen ohne Kundendaten-Zeile, etwa bei einer Abholung ohne Kontakt: nur ueber die Bestellnummer
// erreichbar.
async function orderWithNotesOnly(tx: Tx, orderNumber: string): Promise<readonly OrderRow[]> {
  const res = await tx.execute<OrderRow>(sql`
    select o.id as order_id, o.order_number, o.created_at, o.order_type,
           null as contact_name, null as contact_phone, null as delivery_street, null as delivery_house_number,
           null as delivery_postal_code, null as delivery_city_district, null as delivery_floor, null as note,
           null as end_reason_note
      from orders o
     where o.tenant_id = ${TENANT}
       and o.order_number = ${orderNumber}
       and exists (select 1 from order_item_notes n where n.tenant_id = o.tenant_id and n.order_id = o.id)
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
  return { customer: customer === null ? null : entryOf(customer), orders };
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
    const rows = withDetails.length > 0 ? withDetails : await orderWithNotesOnly(tx, orderNumber);
    return reportOf(tx, null, rows);
  }
  // Dieselbe Regel wie beim Merken, mit Ortsvorwahl; die eigene Nummer des Restaurants ist hier nicht ausgenommen.
  const phoneKey = phoneKeyOf(lookup.phone, (await readTenantPhoneKeys(tx)).rule);
  if (phoneKey === null) return EMPTY;
  const customer = await customerOf(tx, phoneKey);
  const rows = await ordersWhere(tx, { phoneKey, customerId: customer?.id ?? null });
  return reportOf(tx, customer, rows);
}
