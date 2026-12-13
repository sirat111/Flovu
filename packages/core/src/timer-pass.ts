import { withTenant } from '@fluvo/db';
import type { Clock } from './deps.js';
import { classifyHandlerError, type HandlerErrorClass } from './dispatch-failure-class.js';
import type { EventRegistry, RegisteredTimer, TenantScope } from './event-registry.js';

// Ein Durchlauf der Takte der Module (ADR 0056 Punkt 5). Je Takt: die Restaurants mit fälliger Arbeit nennen lassen,
// dann je Restaurant den Lauf mit einem an dieses Restaurant gebundenen Zugang (`withTenant`). Ein Wurf bei einem
// Restaurant hält die übrigen nicht auf und erscheint nur mit Kennung, Klasse und höchstens SQLSTATE; das Modul kann das
// Restaurant dann zurückhalten (`onRunFailed`). Die Uhr wird hereingereicht: Der Rundblick bekommt die Zeit des
// Durchlaufs, jedes Restaurant die Zeit seines eigenen Starts, damit Sperre und Frist nicht davon abhängen, wie lange die
// Restaurants davor brauchten. Meldungen, Logzeilen und Fehler eines Restaurants gehen gleich nach seinem Lauf weiter,
// nicht erst am Ende des Durchlaufs; erst nach den Meldungen bucht das Modul, dass gemeldet wurde: Endet der Prozess
// dazwischen, wird eher doppelt gemeldet als gar nicht.

export interface TimerPassDeps extends Clock {
  // Nur diese Takte; ohne Angabe alle.
  readonly names?: readonly string[];
  // Übergibt eine Meldung an den Meldeweg. Ohne Angabe gilt eine Meldung als übergeben, sobald sie im Ergebnis steht.
  readonly onNotice?: (notice: TimerNotice) => Promise<void>;
  // Gibt eine Logzeile und einen Fehler sofort weiter; sie stehen zusätzlich im Ergebnis. Dürfen nicht werfen.
  readonly onLog?: (log: TimerLog) => void;
  readonly onFailure?: (failure: TimerFailure) => void;
}

// Code der Logzeile, wenn auch `onRunFailed` scheitert; gemeldet bleibt der ursprüngliche Fehler.
const RUN_FAILED_HOOK_FAILED = 'run_failed_hook_failed';

// Eine Meldung eines Restaurant-Laufs, nur mit Kennungen, Code und HTTP-Status.
export interface TimerNotice {
  readonly moduleKey: string;
  readonly timer: string;
  readonly tenantId: string;
  readonly code: string;
  readonly httpStatus?: number;
}

// Eine Logzeile eines Restaurant-Laufs, nur mit Kennungen, Stufe, Code, HTTP-Status und Zahl gleicher Faelle.
export interface TimerLog {
  readonly moduleKey: string;
  readonly timer: string;
  readonly tenantId: string;
  readonly level: 'info' | 'warn';
  readonly code: string;
  readonly httpStatus?: number;
  readonly count?: number;
}

export type TimerFailure =
  | ({
      readonly reason: 'scan_failed';
      readonly moduleKey: string;
      readonly timer: string;
    } & HandlerErrorClass)
  | ({
      readonly reason: 'tenant_failed';
      readonly moduleKey: string;
      readonly timer: string;
      readonly tenantId: string;
    } & HandlerErrorClass);

export interface TimerRun {
  readonly moduleKey: string;
  readonly timer: string;
  // Restaurants, deren Lauf begonnen hat, auch die gescheiterten.
  readonly tenants: number;
  // Ein Restaurant-Lauf hat den Takt für die übrigen beendet.
  readonly stopped: boolean;
}

export interface TimerPassSummary {
  readonly runs: readonly TimerRun[];
  readonly notices: readonly TimerNotice[];
  readonly failures: readonly TimerFailure[];
  // Nur vorhanden, wenn ein Restaurant-Lauf etwas zu loggen hatte.
  readonly logs?: readonly TimerLog[];
}

// Der Zugang zu genau einem Restaurant: jede Transaktion unter `withTenant` dieses Restaurants.
export const tenantScope = (tenantId: string): TenantScope => ({
  tenantId,
  transaction: (fn) => withTenant(tenantId, fn),
});

const statusOf = (httpStatus: number | undefined) =>
  httpStatus === undefined ? {} : { httpStatus };

interface PassContext {
  readonly deps: TimerPassDeps;
  readonly notices: TimerNotice[];
  readonly failures: TimerFailure[];
  readonly logs: TimerLog[];
}

function addLog(ctx: PassContext, log: TimerLog): void {
  ctx.logs.push(log);
  ctx.deps.onLog?.(log);
}

function addFailure(ctx: PassContext, failure: TimerFailure): void {
  ctx.failures.push(failure);
  ctx.deps.onFailure?.(failure);
}

// Ein Restaurant: Lauf, Logzeilen, Meldungen, Buchung danach. `true`, wenn der Takt für die übrigen endet.
async function runOne(
  ctx: PassContext,
  timer: RegisteredTimer,
  tenantId: string,
): Promise<boolean> {
  const where = { moduleKey: timer.moduleKey, timer: timer.name, tenantId };
  const scope = tenantScope(tenantId);
  const now = ctx.deps.now();
  try {
    const result = await timer.runTenant(scope, now);
    for (const log of result.logs ?? []) {
      addLog(ctx, {
        ...where,
        level: log.level,
        code: log.code,
        ...statusOf(log.httpStatus),
        ...(log.count === undefined ? {} : { count: log.count }),
      });
    }
    for (const input of result.notices ?? []) {
      const notice: TimerNotice = { ...where, code: input.code, ...statusOf(input.httpStatus) };
      ctx.notices.push(notice);
      if (ctx.deps.onNotice !== undefined) await ctx.deps.onNotice(notice);
    }
    if (result.afterNotices !== undefined) await result.afterNotices();
    return result.stopPass === true;
  } catch (error) {
    addFailure(ctx, { reason: 'tenant_failed', ...where, ...classifyHandlerError(error) });
    if (timer.onRunFailed !== undefined) {
      try {
        // Mit der Zeit des Fehlers, nicht des Starts: Der Lauf kann lange gedauert haben.
        await timer.onRunFailed(scope, ctx.deps.now());
      } catch {
        // Der zweite Fehler verdrängt den ersten nicht: Gemeldet bleibt der ursprüngliche, dieser steht nur im Log, ohne
        // seine Meldung (Regel 8).
        addLog(ctx, { ...where, level: 'warn', code: RUN_FAILED_HOOK_FAILED });
      }
    }
    return false;
  }
}

async function runTimer(ctx: PassContext, timer: RegisteredTimer, now: Date): Promise<TimerRun> {
  const where = { moduleKey: timer.moduleKey, timer: timer.name };
  let tenantIds: readonly string[];
  try {
    tenantIds = await timer.listTenants(now);
  } catch (error) {
    addFailure(ctx, { reason: 'scan_failed', ...where, ...classifyHandlerError(error) });
    return { ...where, tenants: 0, stopped: false };
  }
  let tenants = 0;
  for (const tenantId of tenantIds) {
    tenants += 1;
    // Nacheinander: Ein Takt bleibt so unter dem Limit des Anbieters und kann bei Drosselung aufhören.
    if (await runOne(ctx, timer, tenantId)) return { ...where, tenants, stopped: true };
  }
  return { ...where, tenants, stopped: false };
}

export async function runTimerPass(
  registry: EventRegistry,
  deps: TimerPassDeps,
): Promise<TimerPassSummary> {
  const now = deps.now();
  const timers = registry
    .timers()
    .filter((timer) => deps.names === undefined || deps.names.includes(timer.name));
  const ctx: PassContext = { deps, notices: [], failures: [], logs: [] };
  const runs: TimerRun[] = [];
  for (const timer of timers) runs.push(await runTimer(ctx, timer, now));
  const { notices, failures, logs } = ctx;
  return { runs, notices, failures, ...(logs.length === 0 ? {} : { logs }) };
}
