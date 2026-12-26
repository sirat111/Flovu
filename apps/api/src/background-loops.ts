import {
  runDispatchPass,
  runOrderQuoteCleanup,
  runRetentionPass,
  runTimerPass,
  type EventRegistry,
} from '@fluvo/core';
import { NO_ROUTE, type ServerErrorKind } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import type { ApiDeps } from './deps.js';
import { createDispatchLoop } from './dispatch-loop.js';
import type { ErrorReportPoint, ServerErrorContext } from './error-report/point.js';
import { createModuleRegistry } from './modules.js';
import type { Ticker } from './pass-loop.js';
import { createPrintWatchLoop } from './print-watch-loop.js';
import { runPrintWatchPass } from './print-watch-pass.js';
import { createQuoteCleanupLoop } from './quote-cleanup-loop.js';
import { createRetentionLoop } from './retention-loop.js';
import { createTimerLoop, type TimerOptions } from './timer-loop.js';
import {
  createVoiceProviderWatch,
  type VoiceProviderWatchSettings,
} from './voice-provider-watch.js';

// Verdrahtung der Hintergrund-Takte: welcher Durchlauf in welchem Takt laeuft und was er meldet.

// Takt des Outbox-Verteilers (ADR 0056 Punkt 2). `listTenants` ersetzen Tests und die Vorfuehrung; ohne Angabe gilt
// der Rundblick ueber alle Tenants. Die Module kommen aus dem Modulverzeichnis der App.
export interface DispatchOptions {
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Takt der Loeschfrist (ADR 0066 Abschnitt 6). `listTenants` ersetzen Tests; ohne Angabe gilt der Rundblick ueber alle
// Restaurants.
export interface RetentionOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Aufraeum-Takt der Angebote (ADR 0070, Abschnitt „Loeschweg“). `listTenants` ersetzen Tests; ohne Angabe gilt der
// Rundblick ueber alle Restaurants.
export interface QuoteCleanupOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Waechter-Takt des Drucks. `listTenants` ersetzen Tests; ohne Angabe gilt der Rundblick ueber alle Restaurants.
export interface PrintWatchOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

export interface BackgroundLoopOptions {
  // Ohne Angabe laeuft kein Verteiler-Takt: inject()-Tests ziehen keine Hintergrund-Schleife mit.
  readonly dispatch?: DispatchOptions;
  // Ohne Angabe laeuft keine Loeschfrist-Durchsicht, aus demselben Grund.
  readonly retention?: RetentionOptions;
  // Ohne Angabe laeuft kein Aufraeum-Takt der Angebote, aus demselben Grund.
  readonly quoteCleanup?: QuoteCleanupOptions;
  // Ohne Angabe laeuft kein Waechter-Takt des Drucks, aus demselben Grund.
  readonly printWatch?: PrintWatchOptions;
  // Ohne Angabe laeuft kein Waechter ueber den Telefon-Anbieter, aus demselben Grund.
  readonly voiceProviderWatch?: VoiceProviderWatchSettings;
  // Takte der Module (ADR 0056 Punkt 5). Ohne Angabe laeuft keiner, aus demselben Grund.
  readonly timers?: TimerOptions;
  // Das eine Modulverzeichnis fuer Verteiler und Takte. Ohne Angabe die Module des Servers ohne Abgleich-Takt der
  // Telefon-KI, mit dem Meldeweg und der Uhr der App, gebaut nur, wenn eine der beiden Schleifen laeuft.
  readonly registry?: EventRegistry;
}

// Die Hintergrund-Schleifen im Serverprozess, je nur mit ihrer Option: Verteiler, Loeschfrist-Durchsicht,
// Aufraeum-Takt der Angebote, Waechter ueber Druck und Telefon-Anbieter und die Takte der Module. Verteiler und Takte teilen sich das
// Modulverzeichnis der App.
export function registerBackgroundLoops(
  app: FastifyInstance,
  deps: ApiDeps,
  options: BackgroundLoopOptions,
  errorReport: ErrorReportPoint,
): void {
  let shared = options.registry;
  const registry = (): EventRegistry =>
    (shared ??= createModuleRegistry({ report: errorReport, now: () => deps.now() }));
  if (options.dispatch !== undefined) {
    registerDispatchLoop(app, deps, options.dispatch, errorReport, registry());
  }
  if (options.timers !== undefined) {
    registerTimerLoops(app, deps, options.timers, errorReport, registry());
  }
  if (options.retention !== undefined) {
    registerRetentionLoop(app, deps, options.retention, errorReport);
  }
  if (options.quoteCleanup !== undefined) {
    registerQuoteCleanupLoop(app, deps, options.quoteCleanup, errorReport);
  }
  if (options.printWatch !== undefined) {
    registerPrintWatchLoop(app, deps, options.printWatch, errorReport);
  }
  if (options.voiceProviderWatch !== undefined) {
    registerVoiceProviderWatch(app, deps, options.voiceProviderWatch, errorReport);
  }
}

// Startet mit `ready` und endet mit `close` wie der Verteiler; die Uhr ist die der App. Die Meldungen baut der Takt
// selbst, nur aus IDs und festen Werten.
function registerPrintWatchLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  printWatch: PrintWatchOptions,
  errorReport: ErrorReportPoint,
): void {
  const listTenants = printWatch.listTenants;
  const loop = createPrintWatchLoop({
    initialDelayMs: printWatch.initialDelayMs,
    intervalMs: printWatch.intervalMs,
    log: app.log,
    report: errorReport,
    runPass: () =>
      runPrintWatchPass({
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(printWatch.ticker === undefined ? {} : { ticker: printWatch.ticker }),
    ...(printWatch.closeTimeoutMs === undefined
      ? {}
      : { closeTimeoutMs: printWatch.closeTimeoutMs }),
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Startet mit `ready` und endet mit `close`; die Uhr ist die der App.
function registerVoiceProviderWatch(
  app: FastifyInstance,
  deps: ApiDeps,
  settings: VoiceProviderWatchSettings,
  errorReport: ErrorReportPoint,
): void {
  const watch = createVoiceProviderWatch({
    ...settings,
    now: () => deps.now(),
    log: app.log,
    report: errorReport,
  });
  app.addHook('onReady', async () => {
    watch.start();
  });
  app.addHook('onClose', async () => {
    watch.stop();
  });
}

// Startet mit `ready`, nicht beim Bauen, und endet mit `close`; die Uhr ist die der App.
function registerDispatchLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  dispatch: DispatchOptions,
  errorReport: ErrorReportPoint,
  registry: EventRegistry,
): void {
  const listTenants = dispatch.listTenants;
  const loop = createDispatchLoop({
    intervalMs: dispatch.intervalMs,
    log: app.log,
    runPass: () =>
      runDispatchPass(registry, {
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(dispatch.ticker === undefined ? {} : { ticker: dispatch.ticker }),
    ...(dispatch.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: dispatch.closeTimeoutMs }),
    onFinalFailure: (failure) => {
      errorReport.server('server.dispatch_failed', null, {
        route: NO_ROUTE,
        tenantId: failure.tenantId,
        eventId: failure.eventId,
        ...(failure.orderId === null ? {} : { orderId: failure.orderId }),
        ...(failure.moduleKey === null ? {} : { module: failure.moduleKey }),
        errorType: failure.errorClass ?? failure.reason,
        ...('sqlstate' in failure ? { errorCode: failure.sqlstate } : {}),
      });
    },
    onPassFailure: (failure) => {
      errorReport.server('server.dispatch_failed', null, {
        route: NO_ROUTE,
        errorType: failure.reason,
        ...(failure.reason === 'tenant_failed' ? { tenantId: failure.tenantId } : {}),
        ...(failure.sqlstate === undefined ? {} : { errorCode: failure.sqlstate }),
      });
    },
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Meldungsart je Takt (Takt-Namen sind ueber alle Module eindeutig): Mehrere Takte eines Moduls melden so getrennt.
// Meldungen, gescheiterte Restaurants und gescheiterte Durchlaeufe eines Takts gehen unter derselben Art; ein Takt ohne
// eigene Art steht nur im Log.
const TIMER_REPORT_KINDS: Readonly<Partial<Record<string, ServerErrorKind>>> = {
  print_timeout: 'server.print_unacknowledged_skipped',
  voice_sync: 'server.voice_sync_failed',
  voice_fallback_sync: 'server.voice_sync_failed',
  voice_call_audit: 'server.voice_metering_gap',
  voice_drift: 'server.voice_config_drift',
  voice_fallback_drift: 'server.voice_config_drift',
};

// Je Takt eine Schleife in seinem eigenen Abstand; startet mit `ready` und endet mit `close` wie der Verteiler, die Uhr
// ist die der App. Gemeldet werden nur Restaurant, Modul, Code oder Grund und SQLSTATE; der HTTP-Status steht nur im Log.
function registerTimerLoops(
  app: FastifyInstance,
  deps: ApiDeps,
  timers: TimerOptions,
  errorReport: ErrorReportPoint,
  registry: EventRegistry,
): void {
  const loops = registry.timers().map((timer) => {
    const kind = TIMER_REPORT_KINDS[timer.name];
    const report = (context: ServerErrorContext): void => {
      if (kind === undefined) return;
      errorReport.server(kind, null, { route: NO_ROUTE, module: timer.moduleKey, ...context });
    };
    return createTimerLoop({
      intervalMs: timer.intervalMs,
      log: app.log,
      runPass: (deliver) =>
        runTimerPass(registry, {
          now: () => deps.now(),
          names: [timer.name],
          onNotice: deliver.notice,
          onLog: deliver.log,
          onFailure: deliver.failure,
        }),
      ...(timers.ticker === undefined ? {} : { ticker: timers.ticker }),
      ...(timers.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: timers.closeTimeoutMs }),
      onNotice: (notice) => {
        report({ tenantId: notice.tenantId, errorType: notice.code });
      },
      onFailure: (failure) => {
        report({
          errorType: failure.reason,
          ...('tenantId' in failure ? { tenantId: failure.tenantId } : {}),
          ...(failure.sqlstate === undefined ? {} : { errorCode: failure.sqlstate }),
        });
      },
    });
  });
  app.addHook('onReady', async () => {
    for (const loop of loops) loop.start();
  });
  app.addHook('onClose', async () => {
    for (const loop of loops) await loop.stop();
  });
}

// Startet mit `ready` und endet mit `close` wie der Verteiler; die Uhr ist die der App.
function registerRetentionLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  retention: RetentionOptions,
  errorReport: ErrorReportPoint,
): void {
  const listTenants = retention.listTenants;
  const loop = createRetentionLoop({
    initialDelayMs: retention.initialDelayMs,
    intervalMs: retention.intervalMs,
    log: app.log,
    runPass: () =>
      runRetentionPass({
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(retention.ticker === undefined ? {} : { ticker: retention.ticker }),
    ...(retention.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: retention.closeTimeoutMs }),
    onFailure: (failure) => {
      errorReport.server('server.retention_failed', null, {
        route: NO_ROUTE,
        errorType: failure.reason,
        ...('tenantId' in failure ? { tenantId: failure.tenantId } : {}),
        ...('sqlstate' in failure && failure.sqlstate !== undefined
          ? { errorCode: failure.sqlstate }
          : {}),
      });
    },
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Startet mit `ready` und endet mit `close` wie die Loeschfrist-Durchsicht; die Uhr ist die der App.
function registerQuoteCleanupLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  quoteCleanup: QuoteCleanupOptions,
  errorReport: ErrorReportPoint,
): void {
  const listTenants = quoteCleanup.listTenants;
  const loop = createQuoteCleanupLoop({
    initialDelayMs: quoteCleanup.initialDelayMs,
    intervalMs: quoteCleanup.intervalMs,
    log: app.log,
    report: errorReport,
    runPass: () =>
      runOrderQuoteCleanup({
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(quoteCleanup.ticker === undefined ? {} : { ticker: quoteCleanup.ticker }),
    ...(quoteCleanup.closeTimeoutMs === undefined
      ? {}
      : { closeTimeoutMs: quoteCleanup.closeTimeoutMs }),
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}
