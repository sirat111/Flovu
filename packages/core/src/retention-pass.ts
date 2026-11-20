import { listTenantsForRetention, sql, type Tx, withTenant } from '@fluvo/db';
import { OPEN_STATES } from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { classifyHandlerError, type HandlerErrorClass } from './dispatch-failure-class.js';
import { eraseCustomerData } from './erase-customer-data.js';
import { CUSTOMER_ENTRY_TRIGGER_AT } from './retention-trigger.js';
import { readRetentionSettings } from './retention-settings.js';
import { TENANT } from './sql-helpers.js';

// Loeschfrist als taegliche Durchsicht (ADR 0066 Abschnitt 6 und Entscheidung vom 2026-11-19). Je Restaurant eine oder
// mehrere `withTenant`-Transaktionen (Regel 6), tabellen-scharf und nie „alles der Klasse a" (ADR 0016 Punkt 2):
//  - Kundeneintrag (`customers`): abgelaufen, wenn sein Ausloeser (`retention-trigger.ts`) laenger zurueckliegt als die
//    Frist des Restaurants fuer Kundeneintraege.
//  - Kundendaten in Bestellungen (`order_customer_details`, `order_item_notes`): abgelaufen, wenn die Bestellung laenger
//    zurueckliegt als die Frist des Restaurants fuer Kundendaten in Bestellungen (ab Anlage der Bestellung).
// Geloescht wird nur ueber `eraseCustomerData` mit dem Akteur `system`, also immer mit Registereintrag und Ereignissen.
// Offene Bestellungen bleiben; die Durchsicht nennt sie mit Anzahl, damit ein Mensch nachsieht. Was sie findet, aber
// nicht loeschen kann, zaehlt sie als uebersprungen. Idempotent: Was schon weg ist, findet ein zweiter Lauf nicht. Die
// Uhr wird hereingereicht und einmal je Durchlauf gelesen. Gerechnet wird in UTC auf die Millisekunde; weil der Takt
// taeglich ist, kann ein Datum bis zu einen Tag ueber seiner Frist liegen, bevor es geloescht wird.

// Klein genug, dass eine Bestellung eines betroffenen Stammkunden nur kurz auf die Sperre wartet.
const DEFAULT_BATCH_SIZE = 50;
const ACTOR = 'system';

export interface RetentionPassDeps extends Clock {
  // Vorgabe: alle Restaurants (`listTenantsForRetention`).
  readonly listTenants?: () => Promise<readonly string[]>;
  // Hoechstens so viele Kundeneintraege und so viele Bestellungen je Transaktion, damit ein Restaurant Sperren nicht
  // lange haelt. Vorgabe 50; die Durchsicht arbeitet weiter, bis nichts Abgelaufenes mehr da ist.
  readonly batchSize?: number;
}

export interface RetentionPassSummary {
  // Durchgesehene Restaurants, auch die gescheiterten.
  readonly tenants: number;
  // Geloeschte Kundeneintraege.
  readonly customer_entries: number;
  // Bestellungen, deren Kundendaten geloescht wurden.
  readonly orders: number;
  // Gefundene abgelaufene Ziele, die beim Loeschen nicht mehr da waren — etwa weil sie gerade von Hand geloescht
  // wurden. Haeuft sich das, stimmt etwas nicht.
  readonly skipped: number;
  // Je Restaurant die offenen Bestellungen, deren Frist abgelaufen ist und die deshalb stehen bleiben.
  readonly kept_open: readonly { readonly tenantId: string; readonly orders: number }[];
}

// Ein Restaurant, fuer das die Durchsicht scheiterte: nur ID, Klasse und hoechstens SQLSTATE.
export type RetentionTenantFailure = { readonly tenantId: string } & HandlerErrorClass;

// Wurf eines Durchlaufs, in dem mindestens ein Restaurant scheiterte. Die rohen Fehler nur fuer den Aufrufer, nie ins
// Log; dazu, was der Durchlauf bis dahin geloescht hat, und je gescheitertem Restaurant ein personenfreier Eintrag.
// Ohne Parameter-Properties: Node fuehrt den Kern auch per Typ-Entfernung aus.
export class RetentionPassError extends AggregateError {
  readonly summary: RetentionPassSummary;
  readonly tenantFailures: readonly RetentionTenantFailure[];
  constructor(
    errors: readonly unknown[],
    summary: RetentionPassSummary,
    tenantFailures: readonly RetentionTenantFailure[],
  ) {
    super(errors, 'runRetentionPass: tenant pass failed');
    this.name = 'RetentionPassError';
    this.summary = summary;
    this.tenantFailures = tenantFailures;
  }
}

// Der Stichtag: `months` Kalendermonate vor `now`, in UTC, gleiche Uhrzeit. Gibt es den Tag im Zielmonat nicht, gilt
// dessen letzter Tag. Was vor dem Stichtag liegt, ist abgelaufen.
export function retentionCutoff(now: Date, months: number): Date {
  const target = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - months,
      1,
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return target;
}

type IdRow = { id: string };
type CountRow = { open_orders: number };

// Bestellungen, an denen noch Personendaten der Klasse a haengen. Getrieben von diesen beiden Tabellen, nicht von
// `orders`: Was schon geloescht ist, liest die Durchsicht nie wieder.
const WITH_CUSTOMER_DATA = sql`
  o.id in (
    select d.order_id from order_customer_details d where d.tenant_id = ${TENANT}
    union
    select n.order_id from order_item_notes n where n.tenant_id = ${TENANT}
  )
`;

// Gesperrt mit der Frist in der Bedingung: Frischt eine gleichzeitige Bestellung einen Eintrag auf, wartet die Abfrage
// auf sie und laesst den Eintrag danach aus.
async function expiredCustomers(tx: Tx, cutoff: Date, limit: number): Promise<readonly string[]> {
  const res = await tx.execute<IdRow>(sql`
    select id from customers
     where tenant_id = ${TENANT} and ${CUSTOMER_ENTRY_TRIGGER_AT} < ${cutoff}
     order by id
     limit ${limit}
       for update
  `);
  return res.rows.map((row) => row.id);
}

async function expiredOrders(tx: Tx, cutoff: Date, limit: number): Promise<readonly string[]> {
  const res = await tx.execute<IdRow>(sql`
    select o.id from orders o
     where o.tenant_id = ${TENANT} and o.created_at < ${cutoff}
       and o.status not in ${[...OPEN_STATES]}
       and ${WITH_CUSTOMER_DATA}
     order by o.id
     limit ${limit}
  `);
  return res.rows.map((row) => row.id);
}

async function expiredOpenOrders(tx: Tx, cutoff: Date): Promise<number> {
  const res = await tx.execute<CountRow>(sql`
    select count(*)::int as open_orders from orders o
     where o.tenant_id = ${TENANT} and o.created_at < ${cutoff}
       and o.status in ${[...OPEN_STATES]}
       and ${WITH_CUSTOMER_DATA}
  `);
  return res.rows[0]?.open_orders ?? 0;
}

interface BatchOutcome {
  readonly customerEntries: number;
  readonly orders: number;
  readonly skipped: number;
  readonly keptOpen: number;
  // Mindestens eine Liste war voll: Es kann noch mehr Abgelaufenes geben.
  readonly full: boolean;
}

// Eine Transaktion eines Restaurants. `countOpen`: nur in der ersten; offene Bestellungen werden zwischendurch nicht
// abgelaufen.
async function eraseExpiredBatch(
  tx: Tx,
  at: Date,
  batchSize: number,
  countOpen: boolean,
): Promise<BatchOutcome> {
  const settings = await readRetentionSettings(tx);
  const customerCutoff = retentionCutoff(at, settings.customer_entry_months);
  const orderCutoff = retentionCutoff(at, settings.order_customer_data_months);
  const clock = { now: () => at };
  let skipped = 0;

  const customerIds = await expiredCustomers(tx, customerCutoff, batchSize);
  let customerEntries = 0;
  for (const customerId of customerIds) {
    const result = await eraseCustomerData(
      tx,
      {
        scope: 'expired_entry',
        customer_id: customerId,
        expired_before: customerCutoff,
        actor: ACTOR,
      },
      clock,
    );
    if (result.ok) customerEntries += result.customer_entries;
    else if (result.error === 'not_found') skipped += 1;
    // Ein Kundeneintrag hat keine offene Bestellung, und die Eingabe baut dieser Code: anderes ist unerwartet.
    else throw new Error(`runRetentionPass: Kundeneintrag nicht geloescht (${result.error})`);
  }

  const orderIds = await expiredOrders(tx, orderCutoff, batchSize);
  let orders = 0;
  for (const orderId of orderIds) {
    const result = await eraseCustomerData(
      tx,
      { scope: 'order', order_id: orderId, actor: ACTOR },
      clock,
    );
    if (result.ok) orders += result.orders;
    else if (result.error === 'not_found') skipped += 1;
    // Offene Bestellungen sind schon ausgeschlossen, und eine beendete wird nie wieder offen: anderes ist unerwartet.
    else throw new Error(`runRetentionPass: Bestellung nicht geloescht (${result.error})`);
  }

  return {
    customerEntries,
    orders,
    skipped,
    keptOpen: countOpen ? await expiredOpenOrders(tx, orderCutoff) : 0,
    full: customerIds.length === batchSize || orderIds.length === batchSize,
  };
}

interface Totals {
  customerEntries: number;
  orders: number;
  skipped: number;
}

// Arbeitet ein Restaurant ab, bis nichts Abgelaufenes mehr da ist. Jede Transaktion zaehlt sofort in `totals`: Sie ist
// committet, auch wenn eine spaetere desselben Restaurants scheitert.
async function retainTenant(
  tenantId: string,
  at: Date,
  batchSize: number,
  totals: Totals,
): Promise<number> {
  let keptOpen = 0;
  for (let first = true; ; first = false) {
    const batch = await withTenant(tenantId, (tx) => eraseExpiredBatch(tx, at, batchSize, first));
    totals.customerEntries += batch.customerEntries;
    totals.orders += batch.orders;
    totals.skipped += batch.skipped;
    keptOpen += batch.keptOpen;
    // Ohne Fortschritt nie eine zweite Runde, auch wenn die Liste voll war: sonst liefe die Schleife endlos. Was dann
    // liegen bleibt, steht in `skipped`.
    if (!batch.full || batch.customerEntries + batch.orders === 0) break;
  }
  return keptOpen;
}

export async function runRetentionPass(deps: RetentionPassDeps): Promise<RetentionPassSummary> {
  const at = deps.now();
  const listTenants = deps.listTenants ?? listTenantsForRetention;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  const tenantIds = await listTenants();
  const totals: Totals = { customerEntries: 0, orders: 0, skipped: 0 };
  const keptOpen: { tenantId: string; orders: number }[] = [];
  // Ein Restaurant, das scheitert, haelt die anderen nicht auf; nach dem Durchlauf wird es geworfen, damit der Aufrufer
  // es meldet.
  const tenantErrors: unknown[] = [];
  const tenantFailures: RetentionTenantFailure[] = [];
  for (const tenantId of tenantIds) {
    try {
      const open = await retainTenant(tenantId, at, batchSize, totals);
      if (open > 0) keptOpen.push({ tenantId, orders: open });
    } catch (error) {
      tenantErrors.push(error);
      tenantFailures.push({ tenantId, ...classifyHandlerError(error) });
    }
  }

  const summary: RetentionPassSummary = {
    tenants: tenantIds.length,
    customer_entries: totals.customerEntries,
    orders: totals.orders,
    skipped: totals.skipped,
    kept_open: keptOpen,
  };
  if (tenantFailures.length > 0)
    throw new RetentionPassError(tenantErrors, summary, tenantFailures);
  return summary;
}
