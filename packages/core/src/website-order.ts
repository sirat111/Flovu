import { sql, type Tx } from '@fluvo/db';
import {
  CreateWebsiteOrderInputSchema,
  OPEN_STATES,
  phoneKeyOf,
  type CreateOrderInput,
  type CreateWebsiteOrderInput,
  type CreateWebsiteOrderResult,
  type OrderStatus,
  type WebsiteOrderLimits,
} from '@fluvo/schemas';
import { LOCK_TENANT_ID } from './closing-lock.js';
import { priceOrderDraft, writePricedOrder } from './create-order.js';
import type { Clock, IdSource } from './deps.js';
import { isIntakeDeviceReachable } from './intake-device.js';
import { largeOrderVerdict } from './large-order-rule.js';
import { readLargeOrderSettings } from './large-order-settings.js';
import { readTenantPhoneKeys } from './phone-key-rule.js';
import { TENANT } from './sql-helpers.js';

// Eingangsschicht der Website vor dem gemeinsamen Anlegen (ADR 0081 Punkte 5 bis 8): Hinter einer Website-Bestellung
// steht kein Mensch, der mitdenkt, und bezahlt ist sie auch nicht. Darum gelten hier Grenzen, ein erreichbares
// Annahme-Tablet und der Vergleich mit dem, was der Gast zuletzt gelesen hat. Gerechnet und geschrieben wird ueber
// denselben Weg wie `createOrder`, das von all dem nichts weiss: Telefon und Annahme bleiben unberuehrt.
// Ergebnis und Fehler tragen nie Personendaten.

type CreatedWebsiteOrder = Extract<CreateWebsiteOrderResult, { ok: true }>;

// Type-Alias (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown> erfuellt ist.
type StoredWebsiteOrderRow = {
  id: string;
  order_number: string;
  status: OrderStatus;
  total_cents: number;
  quoted_minutes: number | null;
};

// Zaehlen und Anlegen laufen je Restaurant nacheinander, sonst kaemen zwei gleichzeitige Bestellungen beide durch die
// letzte freie Stelle. Sperr-Reihenfolge: Sie ist die erste Sperre der Transaktion, vor Abschluss-, Zaehler- und
// Ereignis-Sperre. Der Marker trennt diesen Lock-Raum von anderen; Telefon und Annahme nehmen ihn nie.
// Gewartet wird hoechstens 2 Sekunden, bei jeder Sperre dieser Transaktion: Sonst belegte eine Flut von der Website alle
// Verbindungen, auch die von Telefon und Annahme. Laeuft die Frist ab, geht der Sperrkonflikt hinaus (`isLockConflict`),
// es entsteht nichts, und derselbe Schluessel darf es erneut versuchen.
async function lockWebsiteIntake(tx: Tx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`
    select pg_advisory_xact_lock(hashtextextended('website_intake:' || ${LOCK_TENANT_ID}, 0))
  `);
}

// Mit der gespeicherten Summe und Zeit und dem heutigen Status.
async function readStoredOrder(tx: Tx, key: string): Promise<CreatedWebsiteOrder | undefined> {
  const res = await tx.execute<StoredWebsiteOrderRow>(sql`
    select id, order_number, status, total_cents, quoted_minutes from orders
     where tenant_id = ${TENANT} and idempotency_key = ${key}
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  return {
    ok: true,
    order_id: row.id,
    order_number: row.order_number,
    status: row.status,
    total_cents: row.total_cents,
    quoted_minutes: row.quoted_minutes,
  };
}

// Offene Bestellungen der Website: wie viele niemand quittiert hat, und wie viele zu dieser Rufnummer gehoeren (ueber den
// Suchschluessel, also in jeder Schreibweise). Andere Kanaele zaehlen nie: Ein Abend mit vielen Anrufen soll die Website
// nicht schliessen.
async function countOpenWebsiteOrders(
  tx: Tx,
  phoneKey: string,
): Promise<{ readonly waiting: number; readonly ofPhone: number }> {
  const res = await tx.execute<{ waiting: number; of_phone: number }>(sql`
    select count(*) filter (where not o.acknowledged)::int as waiting,
           count(*) filter (where d.contact_phone_key = ${phoneKey})::int as of_phone
      from orders o
      left join order_customer_details d on d.tenant_id = o.tenant_id and d.order_id = o.id
     where o.tenant_id = ${TENANT} and o.channel = 'website' and o.status in ${[...OPEN_STATES]}
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('createWebsiteOrder: Zaehlung ohne Zeile');
  return { waiting: row.waiting, ofPhone: row.of_phone };
}

// Alles, was vor der Rechnung gegen eine neue Bestellung spricht; `null`: nichts.
async function intakeRefusal(
  tx: Tx,
  input: CreateWebsiteOrderInput,
  limits: WebsiteOrderLimits,
  now: Date,
): Promise<Extract<CreateWebsiteOrderResult, { ok: false }> | null> {
  // Eine Bestellung, die niemand sieht, wird nicht angenommen (ADR 0013).
  if (!(await isIntakeDeviceReachable(tx, now))) return { ok: false, error: 'intake_unreachable' };
  // Ohne Suchschluessel liesse sich die Grenze je Rufnummer mit Unsinn umgehen.
  const phoneKey = phoneKeyOf(input.contact_phone, (await readTenantPhoneKeys(tx)).rule);
  if (phoneKey === null) return { ok: false, error: 'phone_unusable' };
  const open = await countOpenWebsiteOrders(tx, phoneKey);
  if (open.waiting >= limits.max_waiting) return { ok: false, error: 'waiting_limit_reached' };
  if (open.ofPhone >= limits.max_open_per_phone) return { ok: false, error: 'phone_limit_reached' };
  // Die Website kennt keine Wunschzeit, der Vorlauf einer Grossbestellung hilft hier also nie.
  const size = { items: input.items, requestedAt: null };
  if (largeOrderVerdict(size, await readLargeOrderSettings(tx), now) === 'needs_human') {
    return { ok: false, error: 'large_order' };
  }
  return null;
}

// Kanal, Akteur und Quittung setzt der Kern, nie der Browser.
function orderInputOf(input: CreateWebsiteOrderInput): CreateOrderInput {
  const { shown_minutes: _shown, ...order } = input;
  return { ...order, channel: 'website', actor: 'website', acknowledged: false };
}

// `limits` ist die Einstellung des Restaurants; die aufrufende Schicht liest sie, nie der Browser.
export async function createWebsiteOrder(
  tx: Tx,
  input: CreateWebsiteOrderInput,
  limits: WebsiteOrderLimits,
  deps: Clock & IdSource,
): Promise<CreateWebsiteOrderResult> {
  const parsed = CreateWebsiteOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  await lockWebsiteIntake(tx);
  // Die Wiederholung zuerst: Sonst scheiterte sie an der Grenze, die ihre eigene Bestellung gerade erreicht hat.
  const existing = await readStoredOrder(tx, data.idempotency_key);
  if (existing !== undefined) return existing;

  const now = deps.now();
  const refusal = await intakeRefusal(tx, data, limits, now);
  if (refusal !== null) return refusal;

  const order = orderInputOf(data);
  const priced = await priceOrderDraft(tx, order, now);
  if (!priced.ok) {
    // Die Form kennt keine Kombi-Wahl; dieser Zustand heisst, der Code ist falsch.
    if ('combo_index' in priced) {
      throw new Error('createWebsiteOrder: abgelehnte Kombi-Wahl ohne Kombi in der Eingabe');
    }
    return priced;
  }
  const totalCents = priced.verdict.payable_total_cents;
  if (totalCents > limits.max_total_cents) {
    return {
      ok: false,
      error: 'total_limit_exceeded',
      max_total_cents: limits.max_total_cents,
    };
  }
  const terms = { total_cents: totalCents, promised_minutes: priced.promisedMinutes };
  if (totalCents !== data.expected_total_cents) {
    return { ok: false, error: 'total_changed', ...terms };
  }
  if (priced.promisedMinutes !== data.shown_minutes) {
    return { ok: false, error: 'minutes_changed', ...terms };
  }

  await writePricedOrder(tx, order, priced, { now, quotedMinutes: priced.promisedMinutes }, deps);
  const stored = await readStoredOrder(tx, data.idempotency_key);
  if (stored === undefined) {
    throw new Error('createWebsiteOrder: angelegte Bestellung nicht gefunden');
  }
  return stored;
}
