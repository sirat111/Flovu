import {
  VOICE_MODULE_KEY,
  type VoiceProviderCheck,
  type VoiceProviderProbe,
} from '@fluvo/module-voice';
import { NO_ROUTE } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import { timerTicker, type Ticker } from './dispatch-loop.js';
import type { ErrorReportPoint } from './error-report/point.js';

// Waechter ueber den Telefon-Anbieter im Serverprozess (Regel 1, ADR 0060): Faellt der Anbieter aus, merkt es sonst erst
// ein Takt je Restaurant nach Stunden, denn ausbleibende Anrufe sind kein Fehler. Eine Probe je Takt fuer das ganze Konto;
// ein einzelner Fehlschlag steht nur im Log, der dritte in Folge ist ein Ausfall. Der Stand lebt nur im Prozess (ADR
// 0036): Nach einem Neustart zaehlt der Waechter neu und meldet einen laufenden Ausfall noch einmal.

// Bei einer Probe alle fuenf Minuten meldet sich ein Ausfall damit nach zehn bis fuenfzehn Minuten und jeweils hoechstens
// zehn Sekunden Frist, ein Aussetzer von unter zehn Minuten gar nicht.
const FAILURES_UNTIL_DOWN = 3;
const REMIND_AFTER_MS = 6 * 60 * 60_000;

export interface VoiceProviderWatchOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly probe: VoiceProviderProbe;
  readonly now: () => Date;
  readonly log: FastifyBaseLogger;
  readonly report: Pick<ErrorReportPoint, 'server'>;
  readonly ticker?: Ticker;
}

// Was der Server vorgibt; Uhr, Log und Meldeweg setzt die App ein.
export type VoiceProviderWatchSettings = Omit<VoiceProviderWatchOptions, 'now' | 'log' | 'report'>;

export interface VoiceProviderWatch {
  start(): void;
  stop(): void;
}

interface Failing {
  readonly since: Date;
  readonly failures: number;
  // Je Grund die letzte Meldung in diesem Ausfall: Ein neuer Grund (etwa ein abgelehnter Schluessel statt Schweigen)
  // verlangt etwas anderes vom Betreiber und meldet sich sofort.
  readonly reportedAt: ReadonlyMap<string, Date>;
}

const minutesBetween = (from: Date, to: Date): number =>
  Math.round((to.getTime() - from.getTime()) / 60_000);

export function createVoiceProviderWatch(options: VoiceProviderWatchOptions): VoiceProviderWatch {
  const { probe, now, log, report } = options;
  const { provider } = probe;
  const ticker = options.ticker ?? timerTicker;
  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let failing: Failing | undefined;

  function succeeded(): void {
    if (failing !== undefined && failing.reportedAt.size > 0) {
      log.info(
        {
          event: 'voice.provider_recovered',
          provider,
          down_minutes: minutesBetween(failing.since, now()),
        },
        'voice provider answers again',
      );
    }
    failing = undefined;
  }

  function failed(reason: string, httpStatus: number | undefined): void {
    const at = now();
    const current: Failing = {
      since: failing?.since ?? at,
      failures: (failing?.failures ?? 0) + 1,
      reportedAt: failing?.reportedAt ?? new Map(),
    };
    failing = current;
    const fields = {
      provider,
      reason,
      ...(httpStatus === undefined ? {} : { http_status: httpStatus }),
      failures: current.failures,
    };
    log.warn({ event: 'voice.provider_probe_failed', ...fields }, 'voice provider probe failed');

    if (current.failures < FAILURES_UNTIL_DOWN) return;
    const reportedAt = current.reportedAt.get(reason);
    if (reportedAt !== undefined && at.getTime() - reportedAt.getTime() < REMIND_AFTER_MS) return;
    failing = { ...current, reportedAt: new Map([...current.reportedAt, [reason, at]]) };
    log.error(
      {
        event: 'voice.provider_down',
        ...fields,
        down_minutes: minutesBetween(current.since, at),
      },
      'voice provider does not answer',
    );
    report.server('server.voice_provider_down', null, {
      route: NO_ROUTE,
      module: VOICE_MODULE_KEY,
      errorType: reason,
    });
  }

  // Gedrosselt, vom Anbieter oder schon vom eigenen Begrenzer: Das sagt nichts darueber, ob der Anbieter antwortet.
  function throttled(httpStatus: number | undefined): void {
    log.warn(
      {
        event: 'voice.provider_probe_failed',
        provider,
        reason: 'rate_limited',
        ...(httpStatus === undefined ? {} : { http_status: httpStatus }),
      },
      'voice provider probe was throttled',
    );
  }

  async function runOnce(): Promise<void> {
    let answer: VoiceProviderCheck;
    try {
      answer = await probe.check();
    } catch (error) {
      if (stopped) return;
      // Ein Fehler im Code der Probe, nicht beim Anbieter. Der Serializer `err` schreibt nur Typ und Programmstellen.
      log.error(
        { event: 'voice.provider_probe_threw', provider, err: error },
        'voice provider probe threw',
      );
      failed('probe_failed', undefined);
      return;
    }
    if (stopped) return;
    if (answer.ok) succeeded();
    else if (answer.error === 'rate_limited') throttled(answer.httpStatus);
    else failed(answer.error, answer.httpStatus);
  }

  async function tick(): Promise<void> {
    cancelPlanned = undefined;
    if (stopped) return;
    try {
      await runOnce();
    } finally {
      plan(options.intervalMs);
    }
  }

  function plan(delayMs: number): void {
    if (stopped) return;
    cancelPlanned = ticker.schedule(tick, delayMs);
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      plan(options.initialDelayMs);
    },
    // Wartet nicht auf eine laufende Probe: Sie liest nur, und ihr Ergebnis zaehlt nach dem Ende nicht mehr.
    stop() {
      stopped = true;
      cancelPlanned?.();
      cancelPlanned = undefined;
    },
  };
}
