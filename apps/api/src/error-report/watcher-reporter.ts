import { randomUUID } from 'node:crypto';
import type {
  ErrorKind,
  ErrorReport,
  ErrorSource,
  WatcherContent,
  WatcherMessage,
} from '@fluvo/schemas';
import type { ReportLogger } from './logger.js';
import type { FlushableReporter } from './log-reporter.js';
import { createReportLog, type ReportLogLimits } from './report-log.js';
import { watcherBody } from './watcher-body.js';
import { createCapGate, type WithheldSummary } from './watcher-cap.js';
import { createOutbox, type WatcherReset, type WatcherSend } from './watcher-outbox.js';

// Umsetzung „Protokoll plus Buendelung plus Nachricht an den Waechter“ (ADR 0060 Abschnitte 5, 6, 8).
//
// Die erste Meldung eines Fingerabdrucks geht sofort hinaus; Wiederholungen werden gezaehlt und nach dem
// Buendel-Fenster als eine Sammelnachricht geschickt. Jede Logzeile traegt die Kennung ihres Buendels, so findet
// sich zu einer Nachricht alles im Protokoll. Die Nachricht traegt nur technische Kennungen, nie Tenant-, Bestell-,
// Ereignis- oder Geraete-ID (Weg b). Der ganze Zustand liegt im Speicher des Prozesses und ist begrenzt (wie die
// Drossel, ADR 0036); ein Neustart setzt ihn zurueck. Bestehende Buendel werden nie verdraengt.

export type { WatcherReset, WatcherSend } from './watcher-outbox.js';

export interface WatcherLimits {
  readonly bundleWindowMs: number;
  readonly capWindowMs: number;
  readonly capPerSource: number;
  readonly capPerTenant: number;
  // Buendel-Speicher je Quelle.
  readonly maxBundles: number;
  readonly maxTenants: number;
  readonly queueSize: number;
}

// Startwerte, keine Fakten (ADR 0060 Abschnitt 5): am Testserver mit absichtlich ausgeloesten Serien nachjustieren.
export const DEFAULT_WATCHER_LIMITS: WatcherLimits = {
  bundleWindowMs: 30 * 60_000,
  capWindowMs: 60 * 60_000,
  capPerSource: 10,
  capPerTenant: 5,
  maxBundles: 500,
  maxTenants: 1_000,
  queueSize: 50,
};

// Arten, die je Meldung einzeln hinausgehen: ohne Buendel, damit eine zweite kurz nach der ersten sofort ankommt, und
// ohne Deckel, damit eine Fehlerserie sie nicht zurueckhaelt. Sie zaehlen auch nicht gegen den Deckel, sonst druecken
// sie echte Fehler darunter. Deshalb nur seltene Hinweise, die ein Mensch je Vorfall sehen soll; die Grenze der
// Warteschlange gilt fuer sie wie fuer alle.
const UNBUNDLED_KINDS: ReadonlySet<ErrorKind> = new Set<ErrorKind>([
  // Beginn eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 6).
  'server.operator_customer_access_started',
]);

// Der Fingerabdruck traegt keine IDs: sonst waere jede Bestellung ein eigener Fehler.
type Fingerprint = Pick<ErrorReport, 'source' | 'kind' | 'error_type' | 'route' | 'version'> & {
  readonly error_code?: string;
};

interface Bundle {
  readonly id: string;
  readonly fingerprint: Fingerprint;
  windowEndsAt: number;
  repeats: number;
  repeatFirstAt: string | null;
  repeatLastAt: string | null;
}

function fingerprintOf(report: ErrorReport): Fingerprint {
  return {
    source: report.source,
    kind: report.kind,
    error_type: report.error_type,
    route: report.route,
    version: report.version,
    ...(report.error_code === undefined ? {} : { error_code: report.error_code }),
  };
}

function keyOf(f: Fingerprint): string {
  return [f.source, f.kind, f.error_type, f.error_code ?? '', f.route, f.version].join('\u0000');
}

function bundleMessage(
  bundle: Pick<Bundle, 'id' | 'fingerprint'>,
  message: 'error' | 'repeated',
  count: number,
  firstAt: string,
  lastAt: string,
): WatcherMessage {
  const f = bundle.fingerprint;
  return {
    report_id: bundle.id,
    message,
    source: f.source,
    kind: f.kind,
    error_type: f.error_type,
    ...(f.error_code === undefined ? {} : { error_code: f.error_code }),
    route: f.route,
    version: f.version,
    first_at: firstAt,
    last_at: lastAt,
    count,
  };
}

function withheldMessage(id: string, summary: WithheldSummary): WatcherMessage {
  return {
    report_id: id,
    message: 'withheld',
    first_at: new Date(summary.startedAt).toISOString(),
    last_at: new Date(summary.endedAt).toISOString(),
    count: summary.server + summary.client,
    withheld_server: summary.server,
    withheld_client: summary.client,
  };
}

export function createWatcherReporter(options: {
  readonly log: ReportLogger;
  readonly now: () => Date;
  readonly send: WatcherSend;
  // Erfolgs-Ping nach jeder angenommenen Nachricht (Reset-Adresse); ohne ihn kein Ping.
  readonly reset?: WatcherReset;
  readonly content?: WatcherContent;
  readonly limits?: Partial<WatcherLimits>;
  readonly logLimits?: Partial<ReportLogLimits>;
  readonly newId?: () => string;
}): FlushableReporter {
  const { log, now } = options;
  const limits = { ...DEFAULT_WATCHER_LIMITS, ...options.limits };
  const newId = options.newId ?? randomUUID;
  const reportLog = createReportLog({
    log,
    now,
    ...(options.logLimits === undefined ? {} : { limits: options.logLimits }),
  });
  const cap = createCapGate(limits);
  const outbox = createOutbox({
    log,
    send: options.send,
    ...(options.reset === undefined ? {} : { reset: options.reset }),
    queueSize: limits.queueSize,
  });
  const bundles = new Map<string, Bundle>();
  // Buendel-Speicher je Quelle: Geraete fuellen nie den Platz, den Servermeldungen brauchen.
  const bundleCount: Record<ErrorSource, number> = { server: 0, client: 0 };

  function dropBundle(key: string, bundle: Bundle): void {
    bundles.delete(key);
    bundleCount[bundle.fingerprint.source] -= 1;
  }

  // `watcherBody` prueft die Nachricht streng gegen ihre Feldliste: ein Feld mehr (etwa eine ID) wirft, statt
  // hinauszugehen.
  function enqueue(message: WatcherMessage, kind: string | null): void {
    const body = watcherBody(message, options.content ?? 'technical');
    outbox.enqueue({ body, kind, count: message.count });
  }

  // Zuerst ein abgelaufenes Deckel-Fenster schliessen: Was es zurueckhielt, nennt genau eine Nachricht.
  function rollCap(t: number): void {
    const summary = cap.roll(t);
    if (summary !== null) enqueue(withheldMessage(newId(), summary), null);
  }

  // Vor dem Deckel: Eine ungebuendelte Art beruehrt weder Buendel noch Deckel, auch nicht sein Fenster.
  function handleUnbundled(report: ErrorReport): void {
    reportLog.write(report);
    const single = { id: report.report_id, fingerprint: fingerprintOf(report) };
    enqueue(bundleMessage(single, 'error', 1, report.at, report.at), report.kind);
  }

  function handle(report: ErrorReport): void {
    if (UNBUNDLED_KINDS.has(report.kind)) {
      handleUnbundled(report);
      return;
    }
    const t = now().getTime();
    rollCap(t);
    const fingerprint = fingerprintOf(report);
    const key = keyOf(fingerprint);
    const existing = bundles.get(key);
    if (existing !== undefined && t >= existing.windowEndsAt && existing.repeats === 0) {
      dropBundle(key, existing);
    }
    const bundle = bundles.get(key);
    if (bundle !== undefined) {
      bundle.repeats += 1;
      bundle.repeatFirstAt ??= report.at;
      bundle.repeatLastAt = report.at;
      reportLog.write(report, bundle.id);
      return;
    }
    if (bundleCount[report.source] >= limits.maxBundles) {
      cap.withhold(report.source, t);
      reportLog.write(report);
      return;
    }
    const created: Bundle = {
      id: report.report_id,
      fingerprint,
      windowEndsAt: t + limits.bundleWindowMs,
      repeats: 0,
      repeatFirstAt: null,
      repeatLastAt: null,
    };
    bundles.set(key, created);
    bundleCount[report.source] += 1;
    reportLog.write(report, created.id);
    if (cap.admit(report.source, report.tenant_id, t)) {
      enqueue(bundleMessage(created, 'error', 1, report.at, report.at), report.kind);
    }
  }

  // Sammelnachricht je faelligem Buendel; sie traegt keine IDs, nur die Anzahl.
  function flushBundle(key: string, bundle: Bundle, t: number): void {
    const { repeatFirstAt, repeatLastAt } = bundle;
    if (bundle.repeats === 0 || repeatFirstAt === null || repeatLastAt === null) {
      dropBundle(key, bundle);
      return;
    }
    if (cap.admit(bundle.fingerprint.source, undefined, t)) {
      const message = bundleMessage(
        bundle,
        'repeated',
        bundle.repeats,
        repeatFirstAt,
        repeatLastAt,
      );
      enqueue(message, bundle.fingerprint.kind);
    }
    bundle.repeats = 0;
    bundle.repeatFirstAt = null;
    bundle.repeatLastAt = null;
    bundle.windowEndsAt = t + limits.bundleWindowMs;
  }

  function flushDue(): void {
    const t = now().getTime();
    rollCap(t);
    for (const [key, bundle] of [...bundles]) {
      if (t >= bundle.windowEndsAt) flushBundle(key, bundle, t);
    }
    reportLog.flush();
    outbox.reportDropped();
    outbox.reportNotArmed();
  }

  function failed(event: string): void {
    try {
      log.error({ event }, 'error report could not be processed');
    } catch {
      // Das Protokoll versagt; der eigentliche Vorgang laeuft weiter.
    }
  }

  return {
    report(report) {
      try {
        handle(report);
      } catch {
        failed('error_report_failed');
      }
    },
    flush() {
      try {
        flushDue();
      } catch {
        failed('error_report_flush_failed');
      }
    },
    idle: () => outbox.idle(),
  };
}
