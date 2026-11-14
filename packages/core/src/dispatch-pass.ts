import { listTenantsWithPendingDispatch, sql, withTenant, type Tx } from '@fluvo/db';
import { DispatchedEventSchema, type DispatchedEvent } from '@fluvo/schemas';
import type { Clock } from './deps.js';
import {
  bookFailures,
  endBlockedRow,
  endInvalidRow,
  unbookedReport,
  type ClaimedRow,
  type DispatchDeliveryFailure,
  type HandlerFailure,
} from './dispatch-bookkeeping.js';
import { classifyHandlerError, type HandlerErrorClass } from './dispatch-failure-class.js';
import { hasEntitlement } from './entitlement.js';
import type { EventRegistry, RegisteredModule } from './event-registry.js';
import { toIso } from './order-list-rows.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Ein Durchlauf des Outbox-Verteilers (ADR 0056 Punkt 2, 3, 7, 8). Je Tenant mit offener Arbeit eine
// `withTenant`-Transaktion: hoechstens `batchSize` faellige `pending`-Zeilen beanspruchen
// (`FOR UPDATE OF d SKIP LOCKED` — `fluvo_app` darf `order_events` nicht sperren und muss es nicht), je
// Bestellung nach `seq` aufsteigend den Handlern der freigeschalteten Module uebergeben, danach
// `dispatched`. Jedes Ereignis laeuft in einem eigenen Savepoint: wirft ein Handler, verschwinden nur
// dessen Wirkungen. Die Fehlerbuchfuehrung folgt in einer zweiten, kurzen Transaktion
// (`dispatch-bookkeeping.ts`). Die Uhr wird hereingereicht; gelesen wird sie einmal je Durchlauf.

const DEFAULT_BATCH_SIZE = 100;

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
  // Zeilen, deren Zustellung scheiterte: gebuchte Fehlversuche, in `failed` beendete Zeilen und — nur im
  // geworfenen `DispatchPassError` — Handler-Fehler, deren Buchung scheiterte.
  readonly errored: number;
  // Je solcher Zeile ein Eintrag, damit der Takt sie einzeln ins Log schreiben kann.
  readonly failures: readonly DispatchDeliveryFailure[];
}

// Ein Tenant, fuer den der Durchlauf gar nicht arbeiten konnte: nur ID, Klasse und hoechstens SQLSTATE.
export type TenantPassFailure = { readonly tenantId: string } & HandlerErrorClass;

// Wurf eines Durchlaufs, in dem mindestens ein Tenant unerwartet scheiterte. Weiterhin ein
// `AggregateError` mit den rohen Fehlern (nur fuer den Aufrufer, nie ins Log); dazu alles, was in diesem
// Durchlauf zugestellt und gebucht wurde, damit es nicht mit dem Wurf verloren geht, und je gescheitertem
// Tenant ein personenfreier Eintrag. Ohne Parameter-Properties (siehe `HandlerFailed`).
export class DispatchPassError extends AggregateError {
  readonly summary: DispatchPassSummary;
  readonly tenantFailures: readonly TenantPassFailure[];
  constructor(
    errors: readonly unknown[],
    summary: DispatchPassSummary,
    tenantFailures: readonly TenantPassFailure[],
  ) {
    super(errors, 'runDispatchPass: tenant pass failed');
    this.name = 'DispatchPassError';
    this.summary = summary;
    this.tenantFailures = tenantFailures;
  }
}

interface TenantOutcome {
  readonly dispatched: number;
  // In der Tenant-Transaktion sofort in `failed` beendet (ungueltig oder blockiert).
  readonly ended: readonly DispatchDeliveryFailure[];
  readonly failures: readonly HandlerFailure[];
}

type EventOutcome =
  | { readonly kind: 'dispatched' }
  | { readonly kind: 'ended'; readonly report: DispatchDeliveryFailure }
  | { readonly kind: 'failed'; readonly moduleKey: string; readonly error: HandlerErrorClass };

// Grenzt den Wurf eines Handlers von Fehlern des Verteilers selbst ab. Traegt bewusst weder Meldung noch
// Ursache des Handler-Fehlers weiter, nur das Modul und die Klasse.
// Ohne Parameter-Property: Node fuehrt den Kern auch per Typ-Entfernung aus (Vorfuehrung).
class HandlerFailed extends Error {
  readonly moduleKey: string;
  readonly classified: HandlerErrorClass;
  constructor(moduleKey: string, classified: HandlerErrorClass) {
    super('handler failed');
    this.moduleKey = moduleKey;
    this.classified = classified;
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
  const failures: DispatchDeliveryFailure[] = [];
  // Handler-Fehler sind gebucht und gezaehlt. Was darueber hinaus scheitert (Datenbank weg, Sperr-Limit,
  // Entitlement-Abfrage), ist unerwartet: Es haelt die anderen Tenants nicht auf, wird aber nach dem
  // Durchlauf als `DispatchPassError` geworfen, damit der Aufrufer es sieht. Scheitert die erste
  // Transaktion, bleiben die Zeilen des Tenants unveraendert offen; scheitert erst das Buchen, ist die erste
  // schon committet und ihr Ergebnis zaehlt mit, und die Handler-Fehler erscheinen ungebucht im Bericht —
  // sonst stuende von ihnen nirgends Ereignis und Bestellung.
  const tenantErrors: unknown[] = [];
  const tenantFailures: TenantPassFailure[] = [];
  for (const tenantId of await listTenants()) {
    try {
      const outcome = await withTenant(tenantId, (tx) =>
        deliverTenant(tx, tenantId, modules, entitled, at, batchSize),
      );
      dispatched += outcome.dispatched;
      failures.push(...outcome.ended);
      if (outcome.failures.length > 0) {
        try {
          failures.push(
            ...(await withTenant(tenantId, (tx) => bookFailures(tx, outcome.failures, at))),
          );
        } catch (error) {
          // Die Buchungs-Transaktion ist ganz zurueckgerollt; keiner der Fehler steht in der Zeile.
          failures.push(...outcome.failures.map(unbookedReport));
          throw error;
        }
      }
    } catch (error) {
      tenantErrors.push(error);
      tenantFailures.push({ tenantId, ...classifyHandlerError(error) });
    }
  }
  const summary = { dispatched, errored: failures.length, failures };
  if (tenantErrors.length > 0) throw new DispatchPassError(tenantErrors, summary, tenantFailures);
  return summary;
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
  if (res.rows.length === 0) return { dispatched: 0, ended: [], failures: [] };

  const active: RegisteredModule[] = [];
  for (const module of modules) {
    if (await entitled(tx, tenantId, module.key)) active.push(module);
  }

  // Ein Ereignis einer Bestellung ist dran, wenn alle aelteren offenen derselben Bestellung in diesem
  // Durchlauf zugestellt wurden. Sonst bleibt es — und alle juengeren — unberuehrt offen.
  const deliveredOfOrder = new Map<string, number>();
  const heldOrders = new Set<string>();
  const failures: HandlerFailure[] = [];
  const ended: DispatchDeliveryFailure[] = [];
  let dispatched = 0;
  for (const row of res.rows) {
    const orderId = row.order_id;
    let outcome: EventOutcome;
    if (orderId !== null && row.older_failed > 0) {
      // Hinter einem endgueltig gescheiterten aelteren Ereignis kaeme es nie an die Reihe; es endet
      // sichtbar, statt unbegrenzt offen zu bleiben. Ist das aeltere inzwischen wieder angestossen,
      // bleibt die Zeile offen und die Bestellung fuer diesen Durchlauf gehalten.
      const report = await endBlockedRow(tx, row);
      if (report === null) {
        heldOrders.add(orderId);
        continue;
      }
      outcome = { kind: 'ended', report };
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
    if (outcome.kind === 'ended') ended.push(outcome.report);
    else failures.push({ row, moduleKey: outcome.moduleKey, error: outcome.error });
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
    // Eine Log-Zeile, die die Ereignisform verletzt, kann kein Handler je verarbeiten: sofort `failed`.
    return { kind: 'ended', report: await endInvalidRow(tx, row) };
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
      return { kind: 'failed', moduleKey: error.moduleKey, error: error.classified };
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
      } catch (error) {
        // Der Savepoint rollt die Wirkungen zurueck; gebucht wird nur der Code des Moduls, gemeldet
        // zusaetzlich die Klasse des Fehlers.
        throw new HandlerFailed(module.key, classifyHandlerError(error));
      }
    }
  }
}
