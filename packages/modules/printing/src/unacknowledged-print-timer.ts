import {
  countExpiredUnacknowledgedOrders,
  listDueUnacknowledgedOrders,
  listRecordedUnacknowledgedPrints,
  recordUnacknowledgedPrint,
  type ModuleTimer,
  type TenantScope,
  type TimerLogInput,
  type TimerTenantResult,
} from '@fluvo/core';
import { listTenantIds, pgError, type Tx } from '@fluvo/db';
import { hasActivePrinter, ordersMissingFirstPrint, placeMissingFirstPrints } from './handlers.js';
import type { RecordUnacknowledgedPrintResult } from '@fluvo/schemas';
import { logUnacknowledgedPrintFailed, type UnacknowledgedPrintFailure } from './printing-log.js';

// Takt des Notdrucks (FA-06 2a, ADR 0010, ADR 0056 Punkt 5): Er sucht je Restaurant nicht rechtzeitig quittierte
// Bestellungen und laesst den Kern den Notdruck festhalten; den Druckauftrag legt der Handler auf
// `order.printed_unacknowledged` an. Was faellig ist, steht in der Datenbank: Nach einem Neustart holt der naechste
// Durchlauf Versaeumtes nach.
// Ohne aktiven Drucker wird nichts festgehalten, sonst stuende „gedruckt“ im Protokoll, obwohl nichts druckt. Das geht
// je Vorfall einmal an den Meldeweg: Solange etwas faellig ist und der Drucker fehlt, schweigen die naechsten
// Durchlaeufe; kommt ein Drucker dazu, druckt der Bon noch.
// Wird der Drucker erst nach dem Festhalten getauscht, laege der Bon am alten, bis jemand quittiert. Solange die
// Bestellung nicht zu alt ist, legt der Takt ihn deshalb am neuen Drucker nach.

export const UNACKNOWLEDGED_PRINT_TIMER = 'print_timeout';
// Die Frist ist in Minuten gedacht, ein paar Sekunden Verzug stoeren nicht.
const INTERVAL_MS = 5_000;
// Je Restaurant und Durchlauf; was darueber liegt, kommt im naechsten.
const ORDERS_PER_RUN = 50;

export interface UnacknowledgedPrintTimerOptions {
  // Vorgabe: alle Restaurants (`listTenantIds` aus `@fluvo/db`).
  readonly listTenants?: (now: Date) => Promise<readonly string[]>;
}

export function unacknowledgedPrintTimer(
  options: UnacknowledgedPrintTimerOptions = {},
): ModuleTimer {
  // Nur im Arbeitsspeicher: Nach einem Neustart wird ein anhaltender Vorfall noch einmal gemeldet, eher doppelt als nie.
  const printerMissing = new Set<string>();
  const expiredChecked = new Set<string>();
  const failureLogged = new Set<string>();

  async function runTenant(scope: TenantScope, now: Date): Promise<TimerTenantResult> {
    const { tenantId } = scope;
    const firstRun = !expiredChecked.has(tenantId);
    const { due, expired, printer, missing } = await scope.transaction(async (tx) => {
      const orderIds = await listDueUnacknowledgedOrders(tx, now, ORDERS_PER_RUN);
      const recorded = await listRecordedUnacknowledgedPrints(tx, now);
      const active =
        orderIds.length + recorded.length > 0 && (await hasActivePrinter(tx, { tenantId }));
      return {
        due: orderIds,
        expired: firstRun ? await countExpiredUnacknowledgedOrders(tx, now) : 0,
        printer: active,
        missing: active ? await ordersMissingFirstPrint(tx, { tenantId, orderIds: recorded }) : [],
      };
    });
    // Beim Start schon zu alt fuer den Notdruck, etwa nach einem langen Ausfall: Sie drucken nicht mehr von selbst und
    // sollen im Log trotzdem nicht fehlen. Was im laufenden Betrieb zu alt wird, war vorher gemeldet (kein Drucker oder
    // gescheitert).
    const logs: readonly TimerLogInput[] =
      expired === 0
        ? []
        : [{ level: 'warn', code: 'unacknowledged_print_expired', count: expired }];

    if (due.length > 0 && !printer) {
      expiredChecked.add(tenantId);
      if (printerMissing.has(tenantId)) return { logs };
      return {
        logs,
        notices: [{ code: 'no_printer' }],
        // Erst wenn die Meldung uebergeben ist, gilt der Vorfall als gemeldet.
        afterNotices: () => {
          printerMissing.add(tenantId);
          return Promise.resolve();
        },
      };
    }
    printerMissing.delete(tenantId);
    await forEachOrder(
      scope,
      [
        ...due.map((orderId) => ({ orderId, run: (tx: Tx) => recordPrint(tx, orderId, now) })),
        ...missing.map((orderId) => ({
          orderId,
          run: (tx: Tx) => placeMissingFirstPrints(tx, { tenantId, orderId }).then(() => null),
        })),
      ],
      failureLogged,
    );
    expiredChecked.add(tenantId);
    return { logs };
  }

  return {
    name: UNACKNOWLEDGED_PRINT_TIMER,
    intervalMs: INTERVAL_MS,
    listTenants: options.listTenants ?? (() => listTenantIds()),
    runTenant,
  };
}

type Refusal = Extract<RecordUnacknowledgedPrintResult, { readonly ok: false }>['error'];

// Wurde eben quittiert oder storniert, ist das kein Fehler; jede andere Ablehnung schon, denn der Takt fragt nur nach
// faelligen Bestellungen.
async function recordPrint(tx: Tx, orderId: string, now: Date): Promise<Refusal | null> {
  const result = await recordUnacknowledgedPrint(tx, { order_id: orderId }, { now: () => now });
  if (result.ok || result.error === 'acknowledged' || result.error === 'not_open') return null;
  return result.error;
}

interface OrderStep {
  readonly orderId: string;
  readonly run: (tx: Tx) => Promise<Refusal | null>;
}

// Je Bestellung eine eigene Transaktion: Eine, die scheitert, haelt die uebrigen nicht auf. Danach wirft der Lauf den
// ersten Fehler, damit der Durchlauf ihn loggt und meldet. Welche Bestellung scheiterte, steht je Serverlauf einmal im
// Log (`failureLogged`), nicht bei jedem Durchlauf.
async function forEachOrder(
  scope: TenantScope,
  steps: readonly OrderStep[],
  failureLogged: Set<string>,
): Promise<void> {
  const errors: unknown[] = [];
  const failed = (orderId: string, error: unknown, cause: UnacknowledgedPrintFailure) => {
    errors.push(error);
    const incident = `${scope.tenantId}:${orderId}`;
    if (failureLogged.has(incident)) return;
    failureLogged.add(incident);
    logUnacknowledgedPrintFailed({ tenant_id: scope.tenantId, order_id: orderId }, cause);
  };
  for (const { orderId, run } of steps) {
    try {
      const refusal = await scope.transaction(run);
      if (refusal !== null) {
        const refused = new Error(`printing: unacknowledged print refused: ${refusal}`);
        failed(orderId, refused, { reason: refusal });
      }
    } catch (error) {
      const { code } = pgError(error);
      failed(orderId, error, code === undefined ? {} : { sqlstate: code });
    }
  }
  if (errors.length > 0) throw errors[0];
}
