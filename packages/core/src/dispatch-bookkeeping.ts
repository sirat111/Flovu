import { sql, type Tx } from '@fluvo/db';
import {
  OrderEventTypeSchema,
  type DispatchErrorCode,
  type DispatchFailureReason,
  type OrderEventType,
} from '@fluvo/schemas';
import type { HandlerErrorClass } from './dispatch-failure-class.js';
import type { Numeric } from './order-list-rows.js';
import { assertAffected, rowCountOf, TENANT } from './sql-helpers.js';

// Buchfuehrung gescheiterter Zustellungen des Verteilers (ADR 0056 Punkt 8): Wartezeit und Grenze der
// Versuche, das Beenden und Buchen der Outbox-Zeile und der Bericht je Fehlschlag. Der Bericht traegt
// nur IDs, feste Werte und Zahlen; was ein Handler geworfen hat, steht darin hoechstens als Klasse und
// SQLSTATE (Regel 8).

// Teil der Kern-Schnittstelle: Server, Vorfuehrung und Tests rechnen mit denselben Werten.
export const DISPATCH_MAX_ATTEMPTS = 5;
export const DISPATCH_RETRY_BASE_DELAY_MS = 10_000;
// Greift bei 5 Versuchen noch nicht; er haelt die Wartezeit begrenzt, falls die Versuchszahl steigt,
// damit ein Bon nicht Stunden spaeter ueberraschend entsteht.
export const DISPATCH_RETRY_MAX_DELAY_MS = 300_000;

// Wartezeit nach dem n-ten Fehlschlag: verdoppelt sich ab der Basis, gedeckelt. Ein Handler-Fehler ist
// meist ein kurzer Datenbank- oder Codefehler; anfangs schnell erneut, danach seltener.
export function dispatchRetryDelayMs(failedAttempts: number): number {
  const doublings = Math.max(0, failedAttempts - 1);
  return Math.min(DISPATCH_RETRY_BASE_DELAY_MS * 2 ** doublings, DISPATCH_RETRY_MAX_DELAY_MS);
}

export type ClaimedRow = {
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

interface DeliveryFailureBase {
  readonly tenantId: string;
  readonly eventId: string;
  readonly orderId: string | null;
  // Nur eine bekannte Ereignisart; sonst (bei `event_invalid` moeglich) der feste Wert `unknown`. Der
  // rohe Spaltentext geht nie hinaus (Regel 8).
  readonly eventType: OrderEventType | 'unknown';
  // Stand nach diesem Durchlauf.
  readonly attempts: number;
}

// Eine ohne Handler sofort beendete Zeile: ungueltig oder blockiert.
type EndReason = Exclude<DispatchFailureReason, 'handler_failed'>;

// Ein Fehlschlag, wie `runDispatchPass` ihn meldet. Ein Handler-Fehler nennt Modul, Klasse und den
// naechsten Versuch; eine sofort beendete Zeile hat kein Modul und keinen naechsten Versuch. `booked`
// sagt, ob der Stand in der Outbox-Zeile steht: false nur, wenn das Buchen eines Handler-Fehlers selbst
// scheiterte — dann ist die Zeile unveraendert offen, ohne bekannten naechsten Versuch.
export type DispatchDeliveryFailure = DeliveryFailureBase &
  (
    | (HandlerErrorClass & {
        readonly reason: Extract<DispatchFailureReason, 'handler_failed'>;
        readonly moduleKey: string;
        readonly final: boolean;
        readonly retryAt: Date | null;
        readonly booked: boolean;
      })
    | {
        readonly reason: EndReason;
        readonly moduleKey: null;
        readonly errorClass: null;
        readonly final: true;
        readonly retryAt: null;
        readonly booked: true;
      }
  );

// Ein Handler-Wurf, noch nicht gebucht.
export interface HandlerFailure {
  readonly row: ClaimedRow;
  readonly moduleKey: string;
  readonly error: HandlerErrorClass;
}

// Fester Code, nie aus Meldung oder Name des Fehlers abgeleitet: Er ist im Scan ueber alle Tenants
// lesbar (Migration 0035). Der Modulschluessel ist bei der Anmeldung gegen ein Muster geprueft.
const handlerFailedCode = (moduleKey: string): DispatchErrorCode => `${moduleKey}:handler_failed`;

type AttemptsRow = { attempts: number; status: string };

// Sofort und ohne Wiederholung beenden, in der Tenant-Transaktion: Hier lief kein Handler, also gibt es
// keinen Rollback, der die Buchung mitnaehme. Die Zeile ist beansprucht und gesperrt, ihre Versuchszahl
// steht also fest. Ein ungueltiges Ereignis wurde versucht und zaehlt einen Versuch.
export async function endInvalidRow(tx: Tx, row: ClaimedRow): Promise<DispatchDeliveryFailure> {
  const updated = await tx.execute(sql`
    update event_dispatch
       set status = 'failed',
           last_error_code = 'event_invalid',
           next_attempt_at = null,
           attempts = attempts + 1
     where tenant_id = ${TENANT} and event_id = ${row.id} and status = 'pending'
  `);
  assertAffected(updated, 'runDispatchPass: claimed outbox row is no longer pending');
  return endedReport(row, row.attempts + 1, 'event_invalid');
}

// Ein blockiertes Ereignis wurde nie versucht. Beendet wird es nur, wenn beim Schreiben noch ein aelteres
// Ereignis derselben Bestellung `failed` ist: Hat ein Betreiber die Bestellung inzwischen wieder
// angestossen (eigene Transaktion, sperrt nicht gegen den Verteiler), sieht das UPDATE unter READ
// COMMITTED den frischen Stand, trifft nichts, und die Zeile bleibt `pending` (Ergebnis null).
export async function endBlockedRow(
  tx: Tx,
  row: ClaimedRow,
): Promise<DispatchDeliveryFailure | null> {
  const updated = await tx.execute(sql`
    update event_dispatch d
       set status = 'failed',
           last_error_code = 'blocked_by_failed',
           next_attempt_at = null
     where d.tenant_id = ${TENANT}
       and d.event_id = ${row.id}
       and d.status = 'pending'
       and exists (
         select 1
           from order_events e
           join order_events e2
             on e2.tenant_id = e.tenant_id and e2.order_id = e.order_id and e2.seq < e.seq
           join event_dispatch d2 on d2.tenant_id = e2.tenant_id and d2.event_id = e2.id
          where e.tenant_id = ${TENANT}
            and e.id = d.event_id
            and d2.status = 'failed'
       )
  `);
  return rowCountOf(updated) === 0 ? null : endedReport(row, row.attempts, 'blocked_by_failed');
}

function endedReport(
  row: ClaimedRow,
  attempts: number,
  reason: EndReason,
): DispatchDeliveryFailure {
  return {
    ...reportBase(row, attempts),
    reason,
    moduleKey: null,
    errorClass: null,
    final: true,
    retryAt: null,
    booked: true,
  };
}

// Zweite Transaktion nach dem Rollback, damit er die Zaehlung nicht mitnimmt. Nur Zeilen, die noch so
// aussehen wie beim Beanspruchen: Hat ein zweiter Verteiler sie inzwischen erledigt oder gebucht, bleibt
// das UPDATE ohne Wirkung — kein Doppelzaehlen, und gemeldet wird nur, was hier wirklich gebucht wurde.
export async function bookFailures(
  tx: Tx,
  failures: readonly HandlerFailure[],
  at: Date,
): Promise<DispatchDeliveryFailure[]> {
  const booked: DispatchDeliveryFailure[] = [];
  for (const { row, moduleKey, error } of failures) {
    const attempts = row.attempts + 1;
    const final = attempts >= DISPATCH_MAX_ATTEMPTS;
    const retryAt = final ? null : new Date(at.getTime() + dispatchRetryDelayMs(attempts));
    const res = await tx.execute<AttemptsRow>(sql`
      update event_dispatch
         set attempts = attempts + 1,
             last_error_code = ${handlerFailedCode(moduleKey)},
             status = ${final ? 'failed' : 'pending'},
             next_attempt_at = ${retryAt}::timestamptz
       where tenant_id = ${TENANT}
         and event_id = ${row.id}
         and status = 'pending'
         and attempts = ${row.attempts}
      returning attempts, status
    `);
    const written = res.rows[0];
    if (written === undefined) continue;
    booked.push({
      ...reportBase(row, written.attempts),
      ...error,
      reason: 'handler_failed',
      moduleKey,
      final: written.status === 'failed',
      retryAt,
      booked: true,
    });
  }
  return booked;
}

// Bericht ueber einen Handler-Fehler, dessen Buchung gescheitert ist: Die Zeile steht unveraendert so da
// wie beim Beanspruchen, wird also im naechsten Durchlauf erneut versucht; wann, steht nicht fest.
export function unbookedReport({ row, moduleKey, error }: HandlerFailure): DispatchDeliveryFailure {
  return {
    ...reportBase(row, row.attempts),
    ...error,
    reason: 'handler_failed',
    moduleKey,
    final: false,
    retryAt: null,
    booked: false,
  };
}

function reportBase(row: ClaimedRow, attempts: number): DeliveryFailureBase {
  return {
    tenantId: row.tenant_id,
    eventId: row.id,
    orderId: row.order_id,
    eventType: knownEventType(row.type),
    attempts,
  };
}

function knownEventType(type: string): OrderEventType | 'unknown' {
  const parsed = OrderEventTypeSchema.safeParse(type);
  return parsed.success ? parsed.data : 'unknown';
}
