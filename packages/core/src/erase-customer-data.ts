import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AREA_CODE_MERGE_SCOPE,
  ConsentRevokedPayloadSchema,
  CustomerDataErasedPayloadSchema,
  type DeletionTargetKind,
  type EraseCustomerDataInput,
  EraseCustomerDataInputSchema,
  type EraseCustomerDataResult,
  type EraseScope,
  type Actor,
  OPEN_STATES,
  OrderStatusSchema,
  phoneKeyOf,
  REGISTER_REPLAY_SCOPE,
  type ReplayErasuresInput,
  ReplayErasuresInputSchema,
  type ReplayErasuresResult,
} from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { readTenantPhoneKeys } from './phone-key-rule.js';
import { CUSTOMER_ENTRY_TRIGGER_AT } from './retention-trigger.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Loeschweg fuer Personendaten (ADR 0066 Abschnitt 4 und Entscheidung vom 2026-11-19). Die eine Kern-Funktion fuer jede
// harte Loeschung, von Hand wie von der Loeschfrist-Durchsicht (`retention-pass.ts`): Sie entfernt nur Klasse a (ADR 0016) — Kundeneintrag,
// Kundendaten der Bestellung, Positionsnotizen aller Fassungen — und laesst den Beleg stehen. Im selben Schritt schreibt
// sie je geloeschtem Ziel einen Eintrag ins Loeschregister (Abschnitt 7) und die Ereignisse: `customer_data.erased` je
// Bestellung (daran erkennen die Lesewege „geloescht" statt „kaputt", Q84) und `consent.revoked` je Kundeneintrag. Alles
// personenfrei; die Rufnummer verlaesst die Funktion nie.
//
// Alles oder nichts: Ist eine betroffene Bestellung noch offen, wird nichts geloescht (dem Fahrer fehlte sonst die
// Adresse). Die Bestellungen werden dafuer gesperrt, gleichzeitige Uebergaenge und Loeschungen warten. Was schon weg
// ist, zaehlt nicht: Eine zweite Loeschung findet nichts und schreibt nichts. Unbekannt und fremd (RLS) sind dasselbe
// `not_found`, kein Orakel.

type IdRow = { id: string };
type OrderRow = { id: string; status: string };
type ErasedOrderRow = { order_id: string };

interface Plan {
  readonly customerId: string | null;
  readonly orders: readonly OrderRow[];
}

// Der Kundeneintrag zur Rufnummer, gesperrt: Zwei Loeschungen derselben Nummer laufen nacheinander.
async function lockCustomer(tx: Tx, phoneKey: string): Promise<string | null> {
  const res = await tx.execute<IdRow>(sql`
    select id from customers where tenant_id = ${TENANT} and phone_key = ${phoneKey} for update
  `);
  return res.rows[0]?.id ?? null;
}

// Ein abgelaufener Kundeneintrag ueber seine Kennung (Loeschfrist), gesperrt wie oben. Die Frist steht in der
// Bedingung: Wartet die Sperre auf eine gleichzeitige Bestellung, die den Eintrag auffrischt, prueft PostgreSQL die
// Bedingung danach auf der neuen Zeile, und der Eintrag bleibt.
async function lockExpiredCustomer(
  tx: Tx,
  customerId: string,
  expiredBefore: Date,
): Promise<string | null> {
  const res = await tx.execute<IdRow>(sql`
    select id from customers
     where tenant_id = ${TENANT} and id = ${customerId}
       and ${CUSTOMER_ENTRY_TRIGGER_AT} < ${expiredBefore}
       for update
  `);
  return res.rows[0]?.id ?? null;
}

// Alle Bestellungen mit Kundendaten zu dieser Rufnummer, ueber den Schluessel oder den Verweis auf den Eintrag,
// sortiert gesperrt, damit sich zwei Loeschungen nicht gegenseitig festhalten.
async function lockOrdersOfPhone(
  tx: Tx,
  phoneKey: string,
  customerId: string | null,
): Promise<readonly OrderRow[]> {
  const res = await tx.execute<OrderRow>(sql`
    select o.id, o.status
      from orders o
     where o.tenant_id = ${TENANT}
       and o.id in (
         select d.order_id
           from order_customer_details d
          where d.tenant_id = ${TENANT}
            and (d.contact_phone_key = ${phoneKey} or d.customer_id = ${customerId}::uuid)
       )
     order by o.id
       for update
  `);
  return res.rows;
}

async function lockOrder(tx: Tx, orderId: string): Promise<readonly OrderRow[]> {
  const res = await tx.execute<OrderRow>(sql`
    select o.id, o.status from orders o where o.tenant_id = ${TENANT} and o.id = ${orderId} for update
  `);
  return res.rows;
}

async function planOf(tx: Tx, input: EraseCustomerDataInput): Promise<Plan | null> {
  if (input.scope === 'order') {
    return { customerId: null, orders: await lockOrder(tx, input.order_id) };
  }
  if (input.scope === 'expired_entry') {
    return {
      customerId: await lockExpiredCustomer(tx, input.customer_id, input.expired_before),
      orders: [],
    };
  }
  // Dieselbe Regel wie beim Merken, mit Ortsvorwahl; die eigene Nummer des Restaurants ist hier nicht ausgenommen.
  const phoneKey = phoneKeyOf(input.phone, (await readTenantPhoneKeys(tx, { lock: true })).rule);
  if (phoneKey === null) return null;
  const customerId = await lockCustomer(tx, phoneKey);
  if (input.scope === 'customer_entry') return { customerId, orders: [] };
  return { customerId, orders: await lockOrdersOfPhone(tx, phoneKey, customerId) };
}

function isOpen(row: OrderRow): boolean {
  return OPEN_STATES.includes(OrderStatusSchema.parse(row.status));
}

async function deleteOrderRows(
  tx: Tx,
  table: 'order_customer_details' | 'order_item_notes',
  orderIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (orderIds.length === 0) return new Set();
  const res =
    table === 'order_customer_details'
      ? await tx.execute<ErasedOrderRow>(sql`
          delete from order_customer_details
           where tenant_id = ${TENANT} and order_id in ${[...orderIds]}
          returning order_id
        `)
      : await tx.execute<ErasedOrderRow>(sql`
          delete from order_item_notes
           where tenant_id = ${TENANT} and order_id in ${[...orderIds]}
          returning order_id
        `);
  return new Set(res.rows.map((row) => row.order_id));
}

async function deleteCustomer(tx: Tx, customerId: string | null): Promise<string | null> {
  if (customerId === null) return null;
  const res = await tx.execute<IdRow>(sql`
    delete from customers where tenant_id = ${TENANT} and id = ${customerId} returning id
  `);
  return res.rows[0]?.id ?? null;
}

interface Erased {
  readonly customerIds: readonly string[];
  // Je Bestellung, was entfernt wurde, in fester Reihenfolge.
  readonly orders: ReadonlyMap<string, readonly Exclude<DeletionTargetKind, 'customer'>[]>;
}

// Nur nach einer Loeschung in derselben Transaktion aufrufen: Der Schieber des Sicherungs-Containers verlaesst sich
// darauf, dass eine Transaktion beim Ziehen der Registernummer schon eine Transaktionsnummer hat (ADR 0066 Abschnitt 7).
async function recordInRegister(tx: Tx, erased: Erased, now: Date): Promise<void> {
  const entries: { kind: DeletionTargetKind; id: string }[] = [];
  for (const id of erased.customerIds) entries.push({ kind: 'customer', id });
  for (const [orderId, kinds] of erased.orders) {
    for (const kind of kinds) entries.push({ kind, id: orderId });
  }
  for (const entry of entries) {
    await tx.execute(sql`
      insert into deletion_log (tenant_id, target_kind, target_id, occurred_at)
      values (${TENANT}, ${entry.kind}, ${entry.id}, ${now})
    `);
  }
}

type EventScope = EraseScope | typeof REGISTER_REPLAY_SCOPE | typeof AREA_CODE_MERGE_SCOPE;

async function recordEvents(
  tx: Tx,
  erased: Erased,
  scope: EventScope,
  actor: Actor,
): Promise<void> {
  for (const [orderId, kinds] of erased.orders) {
    const payload = CustomerDataErasedPayloadSchema.parse({ scope, erased: kinds });
    const event = await appendOrderEvent(tx, {
      type: 'customer_data.erased',
      order_id: orderId,
      actor,
      payload,
    });
    assertRecorded(event, 'eraseCustomerData: customer_data.erased wurde nicht neu aufgezeichnet');
  }
  for (const customerId of erased.customerIds) {
    const payload = ConsentRevokedPayloadSchema.parse({ customer_id: customerId, scope });
    const event = await appendOrderEvent(tx, { type: 'consent.revoked', actor, payload });
    assertRecorded(event, 'eraseCustomerData: consent.revoked wurde nicht neu aufgezeichnet');
  }
}

// Je Bestellung, was entfernt wurde, in fester Reihenfolge und nur, wenn etwas entfernt wurde.
function erasedOrders(
  orderIds: readonly string[],
  details: ReadonlySet<string>,
  notes: ReadonlySet<string>,
): Map<string, Exclude<DeletionTargetKind, 'customer'>[]> {
  const orders = new Map<string, Exclude<DeletionTargetKind, 'customer'>[]>();
  for (const orderId of orderIds) {
    const kinds: Exclude<DeletionTargetKind, 'customer'>[] = [];
    if (details.has(orderId)) kinds.push('order_details');
    if (notes.has(orderId)) kinds.push('order_notes');
    if (kinds.length > 0) orders.set(orderId, kinds);
  }
  return orders;
}

export async function eraseCustomerData(
  tx: Tx,
  input: EraseCustomerDataInput,
  deps: Clock,
): Promise<EraseCustomerDataResult> {
  const parsed = EraseCustomerDataInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const plan = await planOf(tx, data);
  if (plan === null) return { ok: false, error: 'not_found' };
  if (data.scope === 'order' && plan.orders.length === 0) return { ok: false, error: 'not_found' };
  if (plan.orders.some(isOpen)) return { ok: false, error: 'order_open' };

  // Erst die Kundendaten der Bestellungen, dann der Eintrag: Sein Verweis an den Bestellungen ist dann schon weg.
  const orderIds = plan.orders.map((row) => row.id);
  const details = await deleteOrderRows(tx, 'order_customer_details', orderIds);
  const notes = await deleteOrderRows(tx, 'order_item_notes', orderIds);
  const customerId = await deleteCustomer(tx, plan.customerId);

  const orders = erasedOrders(orderIds, details, notes);
  if (customerId === null && orders.size === 0) return { ok: false, error: 'not_found' };

  const erased: Erased = { customerIds: customerId === null ? [] : [customerId], orders };
  await recordInRegister(tx, erased, deps.now());
  await recordEvents(tx, erased, data.scope, data.actor);
  return { ok: true, customer_entries: customerId === null ? 0 : 1, orders: orders.size };
}

// Zusammenfuehren nach dem Setzen der Ortsvorwahl (`setTenantAreaCode`, E16): Die Bestellungen verweisen schon auf den
// bleibenden Eintrag; die aelteren Eintraege gehen hier ueber den Loeschweg, mit Registereintrag und `consent.revoked`
// unter eigenem Weg. Nur in der Transaktion des Setzens aufrufen.
export async function eraseMergedCustomers(
  tx: Tx,
  customerIds: readonly string[],
  context: { readonly actor: Actor; readonly now: Date },
): Promise<void> {
  if (customerIds.length === 0) return;
  const erasedIds: string[] = [];
  for (const id of [...customerIds].sort()) {
    const deleted = await deleteCustomer(tx, id);
    // Unter der Sperre des Setzens verschwindet kein Eintrag; fehlt er doch, lieber laut als ein Loch im Register.
    if (deleted === null)
      throw new Error('eraseMergedCustomers: Kundeneintrag trotz Sperre nicht geloescht');
    erasedIds.push(deleted);
  }
  const erased: Erased = { customerIds: erasedIds, orders: new Map() };
  await recordInRegister(tx, erased, context.now);
  await recordEvents(tx, erased, AREA_CODE_MERGE_SCOPE, context.actor);
}

// Nachholen nach einem Rueckspielen (ADR 0066 Abschnitt 7): Der Betreiber-Befehl reicht je Restaurant die Ziele aus dem
// Loeschregister herein. Geloescht wird, was der zurueckgespielte Stand davon noch hat; was fehlt, zaehlt nicht (die
// Loeschung lag vor diesem Stand, oder der Lauf wiederholt sich). Keine Pruefung auf offene Bestellungen: Laut Register
// war die Bestellung beim Loeschen beendet, offen ist sie nur im alten Stand. Wie beim Loeschweg stehen danach je
// Ziel ein neuer Registereintrag und die Ereignisse, mit eigenem Weg `register_replay`; der Beleg bleibt.
export async function replayErasures(
  tx: Tx,
  input: ReplayErasuresInput,
  deps: Clock,
): Promise<ReplayErasuresResult> {
  const parsed = ReplayErasuresInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const idsOf = (kind: DeletionTargetKind): string[] =>
    [
      ...new Set(parsed.data.targets.filter((t) => t.target_kind === kind).map((t) => t.target_id)),
    ].sort();

  const details = await deleteOrderRows(tx, 'order_customer_details', idsOf('order_details'));
  const notes = await deleteOrderRows(tx, 'order_item_notes', idsOf('order_notes'));
  const customerIds: string[] = [];
  for (const id of idsOf('customer')) {
    const deleted = await deleteCustomer(tx, id);
    if (deleted !== null) customerIds.push(deleted);
  }

  const orderIds = [...new Set([...idsOf('order_details'), ...idsOf('order_notes')])].sort();
  const orders = erasedOrders(orderIds, details, notes);
  const erased: Erased = { customerIds, orders };
  await recordInRegister(tx, erased, deps.now());
  await recordEvents(tx, erased, REGISTER_REPLAY_SCOPE, parsed.data.actor);
  return { ok: true, customer_entries: customerIds.length, orders: orders.size };
}
