import { listTenantsForRetention, sql, type Tx, withTenant } from '@fluvo/db';
import {
  CALLBACK_TICKET_DAYS_AFTER_OPENED,
  CALLBACK_TICKET_DAYS_AFTER_RESOLVED,
  OPEN_STATES,
} from '@fluvo/schemas';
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
//  - Rueckruf-Zettel (`callback_tickets`, ADR 0074): abgelaufen einige Tage nach „erledigt", spaetestens nach der
//    Obergrenze ab Anlage (`callback-ticket.ts` in `@fluvo/schemas`), auch ohne Nummer, auch offen und auch mit Bestellung. Offene nennt
//    die Durchsicht mit Anzahl: Dort hat niemand zurueckgerufen.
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
  // Geloeschte Rueckruf-Zettel, auch die mit den Kundendaten ihrer Bestellung.
  readonly callback_tickets: number;
  // Gefundene abgelaufene Ziele, die beim Loeschen nicht mehr da waren — etwa weil sie gerade von Hand geloescht
  // wurden. Haeuft sich das, stimmt etwas nicht.
  readonly skipped: number;
  // Je Restaurant die offenen Bestellungen, deren Frist abgelaufen ist und die deshalb stehen bleiben.
  readonly kept_open: readonly { readonly tenantId: string; readonly orders: number }[];
  // Je Restaurant die geloeschten Zettel, die noch offen waren.
  readonly open_tickets_erased: readonly { readonly tenantId: string; readonly tickets: number }[];
}

// Ein Restaurant, fuer das die Durchsicht scheiterte: nur ID, Klasse und hoechstens SQLSTATE.
// `steps`: welche Schritte scheiterten, in ihrer Reihenfolge; die Klasse ist die des ersten.
export type RetentionStep = 'callback_tickets' | 'customer_data';
export type RetentionTenantFailure = {
  readonly tenantId: string;
  readonly steps: readonly RetentionStep[];
} & HandlerErrorClass;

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

const DAY_MS = 24 * 60 * 60 * 1000;

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

type IdRow = { id: string };
type TicketRow = { id: string; open: boolean };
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

// Sortiert gesperrt wie beim Umstellen der Ortsvorwahl, damit sich beide nicht verklemmen.
async function expiredTickets(
  tx: Tx,
  cutoffs: { readonly resolvedBefore: Date; readonly openedBefore: Date },
  limit: number,
): Promise<readonly TicketRow[]> {
  const res = await tx.execute<TicketRow>(sql`
    select id, resolved_at is null as open from callback_tickets
     where tenant_id = ${TENANT}
       and (resolved_at < ${cutoffs.resolvedBefore} or created_at < ${cutoffs.openedBefore})
     order by id
     limit ${limit}
       for update
  `);
  return res.rows;
}

// Ohne Sperre: Der Loeschweg sperrt erst die Bestellung, dann die Zettel; hier waere es umgekehrt.
async function openTicketsAt(tx: Tx, orderId: string): Promise<number> {
  const res = await tx.execute(sql`
    select id from callback_tickets
     where tenant_id = ${TENANT} and order_id = ${orderId} and resolved_at is null
  `);
  return res.rows.length;
}

interface TicketBatchOutcome {
  readonly tickets: number;
  readonly openTickets: number;
  readonly skipped: number;
  readonly full: boolean;
}

// Eine eigene Transaktion, die nur Zettel sperrt.
async function eraseExpiredTicketBatch(
  tx: Tx,
  at: Date,
  batchSize: number,
): Promise<TicketBatchOutcome> {
  const cutoffs = {
    resolvedBefore: daysBefore(at, CALLBACK_TICKET_DAYS_AFTER_RESOLVED),
    openedBefore: daysBefore(at, CALLBACK_TICKET_DAYS_AFTER_OPENED),
  };
  const found = await expiredTickets(tx, cutoffs, batchSize);
  let tickets = 0;
  let openTickets = 0;
  let skipped = 0;
  for (const { id, open } of found) {
    const result = await eraseCustomerData(
      tx,
      {
        scope: 'expired_ticket',
        ticket_id: id,
        resolved_before: cutoffs.resolvedBefore,
        opened_before: cutoffs.openedBefore,
        actor: ACTOR,
      },
      { now: () => at },
    );
    if (result.ok) {
      tickets += 1;
      if (open) openTickets += 1;
    } else if (result.error === 'not_found') skipped += 1;
    else throw new Error(`runRetentionPass: Rueckruf-Zettel nicht geloescht (${result.error})`);
  }
  return { tickets, openTickets, skipped, full: found.length === batchSize };
}

interface BatchOutcome extends Omit<TicketBatchOutcome, 'full'> {
  readonly customerEntries: number;
  readonly orders: number;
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
  let tickets = 0;
  let openTickets = 0;
  for (const orderId of orderIds) {
    const openAtOrder = await openTicketsAt(tx, orderId);
    const result = await eraseCustomerData(
      tx,
      { scope: 'order', order_id: orderId, actor: ACTOR },
      clock,
    );
    if (result.ok) {
      orders += result.orders;
      tickets += result.callback_tickets ?? 0;
      openTickets += openAtOrder;
    } else if (result.error === 'not_found') skipped += 1;
    // Offene Bestellungen sind schon ausgeschlossen, und eine beendete wird nie wieder offen: anderes ist unerwartet.
    else throw new Error(`runRetentionPass: Bestellung nicht geloescht (${result.error})`);
  }

  return {
    customerEntries,
    orders,
    tickets,
    openTickets,
    skipped,
    keptOpen: countOpen ? await expiredOpenOrders(tx, orderCutoff) : 0,
    full: customerIds.length === batchSize || orderIds.length === batchSize,
  };
}

interface Totals {
  customerEntries: number;
  orders: number;
  tickets: number;
  skipped: number;
}

// Was die Durchsicht je Restaurant nennt, in jeder Transaktion sofort gezaehlt wie `Totals`.
interface TenantCounts {
  keptOpen: number;
  openTickets: number;
}

async function retainTickets(
  tenantId: string,
  at: Date,
  batchSize: number,
  totals: Totals,
  counts: TenantCounts,
): Promise<void> {
  for (;;) {
    const batch = await withTenant(tenantId, (tx) => eraseExpiredTicketBatch(tx, at, batchSize));
    totals.tickets += batch.tickets;
    totals.skipped += batch.skipped;
    counts.openTickets += batch.openTickets;
    // Ohne Fortschritt nie eine zweite Runde, wie unten.
    if (!batch.full || batch.tickets === 0) break;
  }
}

// Arbeitet ein Restaurant ab, bis nichts Abgelaufenes mehr da ist. Jede Transaktion zaehlt sofort in `totals`: Sie ist
// committet, auch wenn eine spaetere desselben Restaurants scheitert.
async function retainTenant(
  tenantId: string,
  at: Date,
  batchSize: number,
  totals: Totals,
  counts: TenantCounts,
): Promise<void> {
  for (let first = true; ; first = false) {
    const batch = await withTenant(tenantId, (tx) => eraseExpiredBatch(tx, at, batchSize, first));
    totals.customerEntries += batch.customerEntries;
    totals.orders += batch.orders;
    totals.tickets += batch.tickets;
    totals.skipped += batch.skipped;
    counts.keptOpen += batch.keptOpen;
    counts.openTickets += batch.openTickets;
    // Ohne Fortschritt nie eine zweite Runde, auch wenn die Liste voll war: sonst liefe die Schleife endlos. Was dann
    // liegen bleibt, steht in `skipped`.
    if (!batch.full || batch.customerEntries + batch.orders === 0) break;
  }
}

const STEPS = [
  ['callback_tickets', retainTickets],
  ['customer_data', retainTenant],
] as const;

export async function runRetentionPass(deps: RetentionPassDeps): Promise<RetentionPassSummary> {
  const at = deps.now();
  const listTenants = deps.listTenants ?? listTenantsForRetention;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  const tenantIds = await listTenants();
  const totals: Totals = { customerEntries: 0, orders: 0, tickets: 0, skipped: 0 };
  const keptOpen: { tenantId: string; orders: number }[] = [];
  const openTicketsErased: { tenantId: string; tickets: number }[] = [];
  // Ein Restaurant, das scheitert, haelt die anderen nicht auf; nach dem Durchlauf wird es geworfen, damit der Aufrufer
  // es meldet.
  const tenantErrors: unknown[] = [];
  const tenantFailures: RetentionTenantFailure[] = [];
  for (const tenantId of tenantIds) {
    const counts: TenantCounts = { keptOpen: 0, openTickets: 0 };
    const failures: { readonly step: RetentionStep; readonly error: unknown }[] = [];
    // Beide Schritte unabhaengig: Scheitert einer, loescht der andere trotzdem. Die Zettel zuerst, damit sie mit ihrer
    // eigenen Frist zaehlen und nicht mit der Bestellung.
    for (const [step, retain] of STEPS) {
      try {
        await retain(tenantId, at, batchSize, totals, counts);
      } catch (error) {
        failures.push({ step, error });
      }
    }
    if (counts.keptOpen > 0) keptOpen.push({ tenantId, orders: counts.keptOpen });
    if (counts.openTickets > 0) {
      openTicketsErased.push({ tenantId, tickets: counts.openTickets });
    }
    // Je Restaurant eine Meldung, mit der Klasse des ersten Fehlers.
    const [firstFailure] = failures;
    if (firstFailure !== undefined) {
      tenantErrors.push(...failures.map(({ error }) => error));
      tenantFailures.push({
        tenantId,
        steps: failures.map(({ step }) => step),
        ...classifyHandlerError(firstFailure.error),
      });
    }
  }

  const summary: RetentionPassSummary = {
    tenants: tenantIds.length,
    customer_entries: totals.customerEntries,
    orders: totals.orders,
    callback_tickets: totals.tickets,
    skipped: totals.skipped,
    kept_open: keptOpen,
    open_tickets_erased: openTicketsErased,
  };
  if (tenantFailures.length > 0)
    throw new RetentionPassError(tenantErrors, summary, tenantFailures);
  return summary;
}
