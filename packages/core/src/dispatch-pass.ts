import { listTenantsWithPendingDispatch, sql, withTenant, type Tx } from '@fluvo/db';
import {
  DispatchedEventSchema,
  type DispatchErrorCode,
  type DispatchedEvent,
} from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { hasEntitlement } from './entitlement.js';
import type { EventRegistry, RegisteredModule } from './event-registry.js';
import { toIso, type Numeric } from './order-list-rows.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Ein Durchlauf des Outbox-Verteilers (ADR 0056 Punkt 2, 3, 7, 8). Je Tenant mit offener Arbeit eine
// `withTenant`-Transaktion: faellige `pending`-Zeilen beanspruchen (`FOR UPDATE OF d SKIP LOCKED` —
// `fluvo_app` darf `order_events` nicht sperren und muss es nicht), je Bestellung nach `seq` aufsteigend
// den Handlern der freigeschalteten Module uebergeben, danach `dispatched`. Jedes Ereignis laeuft in einem
// eigenen Savepoint: wirft ein Handler, verschwinden nur dessen Wirkungen. Die Fehlerbuchfuehrung folgt in
// einer zweiten, kurzen Transaktion. Die Uhr wird hereingereicht; gelesen wird sie einmal je Durchlauf.

const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 10_000;
// Feste Codes, nie aus Meldung oder Name des Fehlers abgeleitet: die koennten Personendaten tragen und
// waeren im Scan ueber alle Tenants lesbar (Regel 8).
const HANDLER_FAILED: DispatchErrorCode = 'handler_failed';
// Eine Log-Zeile, die die Ereignisform verletzt, kann keinem Handler uebergeben werden. Sie wird wie ein
// Handler-Fehler gebucht und endet sichtbar in `failed`, statt den Tenant bei jedem Durchlauf zu blockieren.
const EVENT_INVALID: DispatchErrorCode = 'event_invalid';

export interface DispatchPassDeps extends Clock {
  // Vorgabe: der Rundblick ueber alle Tenants mit offener Outbox-Arbeit.
  readonly listTenants?: () => Promise<readonly string[]>;
  // Vorgabe: `hasEntitlement` des Kerns.
  readonly hasEntitlement?: (tx: Tx, tenantId: string, moduleKey: string) => Promise<boolean>;
}

export interface DispatchPassSummary {
  // Zeilen, die in diesem Durchlauf auf `dispatched` gingen.
  readonly dispatched: number;
  // Zeilen, deren Zustellung scheiterte und gebucht wurde.
  readonly errored: number;
}

type ClaimedRow = {
  id: string;
  tenant_id: string;
  type: string;
  order_id: string | null;
  seq: Numeric | null;
  payload: unknown;
  actor: string;
  occurred_at: Date | string;
  attempts: number;
  // Aeltere, noch nicht zugestellte Ereignisse derselben Bestellung (`pending` oder `failed`), auch
  // gesperrte oder noch nicht faellige.
  older_open: number;
};

interface Failure {
  readonly eventId: string;
  readonly attempts: number;
  readonly code: DispatchErrorCode;
}

interface TenantOutcome {
  readonly dispatched: number;
  readonly failures: readonly Failure[];
}

// Grenzt den Wurf eines Handlers von Fehlern des Verteilers selbst ab. Traegt bewusst weder Meldung noch
// Ursache des Handler-Fehlers weiter.
class HandlerFailed extends Error {}

type Entitled = NonNullable<DispatchPassDeps['hasEntitlement']>;

export async function runDispatchPass(
  registry: EventRegistry,
  deps: DispatchPassDeps,
): Promise<DispatchPassSummary> {
  const at = deps.now();
  const listTenants = deps.listTenants ?? listTenantsWithPendingDispatch;
  const entitled = deps.hasEntitlement ?? hasEntitlement;
  const modules = registry.modules();

  let dispatched = 0;
  let errored = 0;
  // Handler-Fehler sind gebucht und gezaehlt. Was darueber hinaus scheitert (Datenbank weg, Sperr-Limit,
  // Entitlement-Abfrage), ist unerwartet: Es haelt die anderen Tenants nicht auf, wird aber nach dem
  // Durchlauf geworfen, damit der Aufrufer es sieht. Die Zeilen des Tenants bleiben dann unveraendert offen.
  const tenantErrors: unknown[] = [];
  for (const tenantId of await listTenants()) {
    try {
      const outcome = await withTenant(tenantId, (tx) =>
        deliverTenant(tx, tenantId, modules, entitled, at),
      );
      if (outcome.failures.length > 0) {
        await withTenant(tenantId, (tx) => bookFailures(tx, outcome.failures, at));
      }
      dispatched += outcome.dispatched;
      errored += outcome.failures.length;
    } catch (error) {
      tenantErrors.push(error);
    }
  }
  if (tenantErrors.length > 0) {
    throw new AggregateError(tenantErrors, 'runDispatchPass: tenant pass failed');
  }
  return { dispatched, errored };
}

async function deliverTenant(
  tx: Tx,
  tenantId: string,
  modules: readonly RegisteredModule[],
  entitled: Entitled,
  at: Date,
): Promise<TenantOutcome> {
  // Gesperrte Zeilen ueberspringt `SKIP LOCKED` ohne Warten; sie zaehlen aber in `older_open` mit, weil
  // die Unterabfrage nicht sperrt. Gruppiert nach Bestellung, darin nach `seq`.
  const res = await tx.execute<ClaimedRow>(sql`
    select e.id, e.tenant_id, e.type, e.order_id, e.seq, e.payload, e.actor, e.occurred_at, d.attempts,
           (select count(*)::int
              from event_dispatch d2
              join order_events e2 on e2.tenant_id = d2.tenant_id and e2.id = d2.event_id
             where d2.tenant_id = d.tenant_id
               and e2.order_id = e.order_id
               and e2.seq < e.seq
               and d2.status in ('pending', 'failed')) as older_open
      from event_dispatch d
      join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
     where d.tenant_id = ${TENANT}
       and d.status = 'pending'
       and (d.next_attempt_at is null or d.next_attempt_at <= ${at}::timestamptz)
     order by e.order_id nulls last, e.seq, e.occurred_at, e.id
       for update of d skip locked
  `);
  if (res.rows.length === 0) return { dispatched: 0, failures: [] };

  const active: RegisteredModule[] = [];
  for (const module of modules) {
    if (await entitled(tx, tenantId, module.key)) active.push(module);
  }

  // Ein Ereignis einer Bestellung ist dran, wenn alle aelteren offenen derselben Bestellung in diesem
  // Durchlauf zugestellt wurden. Sonst bleibt es — und alle juengeren — unberuehrt offen.
  const deliveredOfOrder = new Map<string, number>();
  const heldOrders = new Set<string>();
  const failures: Failure[] = [];
  let dispatched = 0;
  for (const row of res.rows) {
    const orderId = row.order_id;
    if (orderId !== null) {
      if (heldOrders.has(orderId) || row.older_open !== (deliveredOfOrder.get(orderId) ?? 0)) {
        heldOrders.add(orderId);
        continue;
      }
    }
    const code = await deliverEvent(tx, row, active, at);
    if (code === null) {
      dispatched += 1;
      if (orderId !== null) deliveredOfOrder.set(orderId, (deliveredOfOrder.get(orderId) ?? 0) + 1);
    } else {
      failures.push({ eventId: row.id, attempts: row.attempts, code });
      if (orderId !== null) heldOrders.add(orderId);
    }
  }
  return { dispatched, failures };
}

// `null` = zugestellt, sonst der Fehlercode.
async function deliverEvent(
  tx: Tx,
  row: ClaimedRow,
  active: readonly RegisteredModule[],
  at: Date,
): Promise<DispatchErrorCode | null> {
  const parsed = DispatchedEventSchema.safeParse({
    id: row.id,
    tenant_id: row.tenant_id,
    type: row.type,
    order_id: row.order_id,
    seq: row.seq === null ? null : Number(row.seq),
    payload: row.payload,
    actor: row.actor,
    occurred_at: toIso(row.occurred_at),
  });
  if (!parsed.success) return EVENT_INVALID;
  const event = parsed.data;

  try {
    await tx.transaction(async (sp) => {
      await runHandlers(sp, event, active);
      const updated = await sp.execute(sql`
        update event_dispatch
           set status = 'dispatched', dispatched_at = ${at}::timestamptz
         where tenant_id = ${TENANT} and event_id = ${event.id} and status = 'pending'
      `);
      // Die Zeile ist gesperrt und war `pending`; trifft das UPDATE nichts, ist eine Invariante verletzt.
      assertAffected(updated, 'runDispatchPass: claimed outbox row is no longer pending');
    });
    return null;
  } catch (error) {
    if (error instanceof HandlerFailed) return HANDLER_FAILED;
    throw error;
  }
}

async function runHandlers(
  tx: Tx,
  event: DispatchedEvent,
  active: readonly RegisteredModule[],
): Promise<void> {
  for (const module of active) {
    for (const { type, handler } of module.handlers) {
      if (type !== '*' && type !== event.type) continue;
      try {
        await handler(tx, event);
      } catch {
        // Der Savepoint rollt die Wirkungen zurueck; gebucht wird nur der feste Code.
        throw new HandlerFailed();
      }
    }
  }
}

// Zweite Transaktion nach dem Rollback, damit er die Zaehlung nicht mitnimmt. Nur Zeilen, die noch so
// aussehen wie beim Beanspruchen: Hat ein zweiter Verteiler sie inzwischen erledigt oder gebucht, bleibt
// das UPDATE ohne Wirkung — kein Doppelzaehlen.
async function bookFailures(tx: Tx, failures: readonly Failure[], at: Date): Promise<void> {
  const retryAt = new Date(at.getTime() + RETRY_DELAY_MS);
  for (const failure of failures) {
    await tx.execute(sql`
      update event_dispatch
         set attempts = attempts + 1,
             last_error_code = ${failure.code},
             status = case when attempts + 1 >= ${MAX_ATTEMPTS} then 'failed' else 'pending' end,
             next_attempt_at = case when attempts + 1 >= ${MAX_ATTEMPTS} then null
                                    else ${retryAt}::timestamptz end
       where tenant_id = ${TENANT}
         and event_id = ${failure.eventId}
         and status = 'pending'
         and attempts = ${failure.attempts}
    `);
  }
}
