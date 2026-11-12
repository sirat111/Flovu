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
// `withTenant`-Transaktion: hoechstens `batchSize` faellige `pending`-Zeilen beanspruchen
// (`FOR UPDATE OF d SKIP LOCKED` — `fluvo_app` darf `order_events` nicht sperren und muss es nicht), je
// Bestellung nach `seq` aufsteigend den Handlern der freigeschalteten Module uebergeben, danach
// `dispatched`. Jedes Ereignis laeuft in einem eigenen Savepoint: wirft ein Handler, verschwinden nur
// dessen Wirkungen. Die Fehlerbuchfuehrung folgt in einer zweiten, kurzen Transaktion. Die Uhr wird
// hereingereicht; gelesen wird sie einmal je Durchlauf.

// Teil der Kern-Schnittstelle: Server, Vorfuehrung und Tests rechnen mit denselben Werten.
export const DISPATCH_MAX_ATTEMPTS = 5;
export const DISPATCH_RETRY_DELAY_MS = 10_000;
const DEFAULT_BATCH_SIZE = 100;
// Feste Codes, nie aus Meldung oder Name des Fehlers abgeleitet: die koennten Personendaten tragen und
// waeren im Scan ueber alle Tenants lesbar (Regel 8). Ein Handler-Fehler nennt nur den Modulschluessel,
// der bei der Anmeldung gegen ein Muster geprueft ist.
const handlerFailedCode = (moduleKey: string): DispatchErrorCode => `${moduleKey}:handler_failed`;
// Eine Log-Zeile, die die Ereignisform verletzt, kann kein Handler je verarbeiten: sofort `failed`.
const EVENT_INVALID: DispatchErrorCode = 'event_invalid';
// Juengere Ereignisse hinter einem endgueltig gescheiterten aelteren derselben Bestellung kaemen nie mehr
// an die Reihe; sie enden sichtbar, statt unbegrenzt offen zu bleiben.
const BLOCKED_BY_FAILED: DispatchErrorCode = 'blocked_by_failed';

export interface DispatchPassDeps extends Clock {
  // Vorgabe: der Rundblick ueber alle Tenants mit offener Outbox-Arbeit.
  readonly listTenants?: () => Promise<readonly string[]>;
  // Vorgabe: `hasEntitlement` des Kerns.
  readonly hasEntitlement?: (tx: Tx, tenantId: string, moduleKey: string) => Promise<boolean>;
  // Hoechstens so viele Zeilen je Tenant und Durchlauf, damit ein Tenant Transaktion und Sperren nicht
  // beliebig lange haelt. Vorgabe 100.
  readonly batchSize?: number;
}

export interface DispatchPassSummary {
  // Zeilen, die in diesem Durchlauf auf `dispatched` gingen.
  readonly dispatched: number;
  // Zeilen, deren Zustellung scheiterte: gebuchte Fehlversuche und in `failed` beendete Zeilen.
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
  // gesperrte oder noch nicht faellige; davon endgueltig `failed`.
  older_open: number;
  older_failed: number;
};

interface Failure {
  readonly eventId: string;
  readonly attempts: number;
  readonly code: DispatchErrorCode;
}

interface TenantOutcome {
  readonly dispatched: number;
  // In der Tenant-Transaktion sofort in `failed` beendet (ungueltig oder blockiert).
  readonly ended: number;
  readonly failures: readonly Failure[];
}

type EventOutcome =
  | { readonly kind: 'dispatched' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'failed'; readonly code: DispatchErrorCode };

// Grenzt den Wurf eines Handlers von Fehlern des Verteilers selbst ab. Traegt bewusst weder Meldung noch
// Ursache des Handler-Fehlers weiter, nur das Modul.
// Ohne Parameter-Property: Node fuehrt den Kern auch per Typ-Entfernung aus (Vorfuehrung).
class HandlerFailed extends Error {
  readonly moduleKey: string;
  constructor(moduleKey: string) {
    super('handler failed');
    this.moduleKey = moduleKey;
  }
}

type Entitled = NonNullable<DispatchPassDeps['hasEntitlement']>;

export async function runDispatchPass(
  registry: EventRegistry,
  deps: DispatchPassDeps,
): Promise<DispatchPassSummary> {
  const at = deps.now();
  const listTenants = deps.listTenants ?? listTenantsWithPendingDispatch;
  const entitled = deps.hasEntitlement ?? hasEntitlement;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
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
        deliverTenant(tx, tenantId, modules, entitled, at, batchSize),
      );
      if (outcome.failures.length > 0) {
        await withTenant(tenantId, (tx) => bookFailures(tx, outcome.failures, at));
      }
      dispatched += outcome.dispatched;
      errored += outcome.ended + outcome.failures.length;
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
  batchSize: number,
): Promise<TenantOutcome> {
  // Gesperrte Zeilen ueberspringt `SKIP LOCKED` ohne Warten; sie zaehlen aber in `older_open` mit, weil
  // die Unterabfrage nicht sperrt. Gruppiert nach Bestellung, darin nach `seq`; die Grenze schneidet
  // eine Bestellung also nur hinten ab.
  const res = await tx.execute<ClaimedRow>(sql`
    select e.id, e.tenant_id, e.type, e.order_id, e.seq, e.payload, e.actor, e.occurred_at, d.attempts,
           older.open as older_open, older.failed as older_failed
      from event_dispatch d
      join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
      cross join lateral (
        select count(*)::int as open,
               (count(*) filter (where d2.status = 'failed'))::int as failed
          from event_dispatch d2
          join order_events e2 on e2.tenant_id = d2.tenant_id and e2.id = d2.event_id
         where d2.tenant_id = d.tenant_id
           and e2.order_id = e.order_id
           and e2.seq < e.seq
           and d2.status in ('pending', 'failed')
      ) older
     where d.tenant_id = ${TENANT}
       and d.status = 'pending'
       and (d.next_attempt_at is null or d.next_attempt_at <= ${at}::timestamptz)
     order by e.order_id nulls last, e.seq, e.occurred_at, e.id
     limit ${batchSize}
       for update of d skip locked
  `);
  if (res.rows.length === 0) return { dispatched: 0, ended: 0, failures: [] };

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
  let ended = 0;
  for (const row of res.rows) {
    const orderId = row.order_id;
    let outcome: EventOutcome;
    if (orderId !== null && row.older_failed > 0) {
      await endRow(tx, row.id, BLOCKED_BY_FAILED, false);
      outcome = { kind: 'ended' };
    } else if (
      orderId !== null &&
      (heldOrders.has(orderId) || row.older_open !== (deliveredOfOrder.get(orderId) ?? 0))
    ) {
      heldOrders.add(orderId);
      continue;
    } else {
      outcome = await deliverEvent(tx, row, active, at);
    }

    if (outcome.kind === 'dispatched') {
      dispatched += 1;
      if (orderId !== null) deliveredOfOrder.set(orderId, (deliveredOfOrder.get(orderId) ?? 0) + 1);
      continue;
    }
    if (outcome.kind === 'ended') ended += 1;
    else failures.push({ eventId: row.id, attempts: row.attempts, code: outcome.code });
    if (orderId !== null) heldOrders.add(orderId);
  }
  return { dispatched, ended, failures };
}

async function deliverEvent(
  tx: Tx,
  row: ClaimedRow,
  active: readonly RegisteredModule[],
  at: Date,
): Promise<EventOutcome> {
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
  if (!parsed.success) {
    await endRow(tx, row.id, EVENT_INVALID, true);
    return { kind: 'ended' };
  }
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
    return { kind: 'dispatched' };
  } catch (error) {
    if (error instanceof HandlerFailed) {
      return { kind: 'failed', code: handlerFailedCode(error.moduleKey) };
    }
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
        // Der Savepoint rollt die Wirkungen zurueck; gebucht wird nur der Code des Moduls.
        throw new HandlerFailed(module.key);
      }
    }
  }
}

// Sofort und ohne Wiederholung beenden, in der Tenant-Transaktion: Hier lief kein Handler, also gibt es
// keinen Rollback, der die Buchung mitnaehme. `countAttempt`: ein ungueltiges Ereignis wurde versucht,
// ein blockiertes nie.
async function endRow(
  tx: Tx,
  eventId: string,
  code: DispatchErrorCode,
  countAttempt: boolean,
): Promise<void> {
  const updated = await tx.execute(sql`
    update event_dispatch
       set status = 'failed',
           last_error_code = ${code},
           next_attempt_at = null,
           attempts = attempts + ${countAttempt ? 1 : 0}
     where tenant_id = ${TENANT} and event_id = ${eventId} and status = 'pending'
  `);
  assertAffected(updated, 'runDispatchPass: claimed outbox row is no longer pending');
}

// Zweite Transaktion nach dem Rollback, damit er die Zaehlung nicht mitnimmt. Nur Zeilen, die noch so
// aussehen wie beim Beanspruchen: Hat ein zweiter Verteiler sie inzwischen erledigt oder gebucht, bleibt
// das UPDATE ohne Wirkung — kein Doppelzaehlen.
async function bookFailures(tx: Tx, failures: readonly Failure[], at: Date): Promise<void> {
  const retryAt = new Date(at.getTime() + DISPATCH_RETRY_DELAY_MS);
  for (const failure of failures) {
    await tx.execute(sql`
      update event_dispatch
         set attempts = attempts + 1,
             last_error_code = ${failure.code},
             status = case when attempts + 1 >= ${DISPATCH_MAX_ATTEMPTS} then 'failed' else 'pending' end,
             next_attempt_at = case when attempts + 1 >= ${DISPATCH_MAX_ATTEMPTS} then null
                                    else ${retryAt}::timestamptz end
       where tenant_id = ${TENANT}
         and event_id = ${failure.eventId}
         and status = 'pending'
         and attempts = ${failure.attempts}
    `);
  }
}
