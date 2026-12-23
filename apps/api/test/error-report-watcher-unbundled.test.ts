import { WatcherMessageSchema, type ErrorReport, type WatcherMessage } from '@fluvo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
  createWatcherReporter,
  type WatcherLimits,
  type WatcherSend,
} from '../src/error-report/watcher-reporter.js';
import {
  capturedReportLog,
  errorReport,
  manualClock,
  settle,
  testUuid,
  type CapturedReportLog,
  type ManualClock,
} from './helpers/error-report.js';

// Der Beginn eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 6) geht je Beginn einzeln an den
// Waechter: kein Buendel, damit ein zweiter Beginn kurz nach dem ersten sofort ankommt, und kein Deckel, damit eine
// Fehlerserie ihn nicht zurueckhaelt. Er zaehlt auch nicht gegen den Deckel der Fehler, sonst druecke er echte Fehler
// darunter. Die Grenze der Warteschlange gilt weiter. Die Nachricht traegt weder Restaurant noch Konto.

const START = new Date('2026-12-18T09:00:00.000Z');
const MINUTE = 60_000;
const BUNDLE_WINDOW_MS = 30 * MINUTE;
const CAP_WINDOW_MS = 60 * MINUTE;
const STARTED_KIND = 'server.operator_customer_access_started';

// Kontrollwert in Form einer echten ID: steht in der Logzeile, nie in der Nachricht.
const CONTROL_TENANT_ID = testUuid(0xc1, 'cccc');

const ROUTES = ['/api/orders', '/api/menu', '/api/users', '/api/devices', '/api/closures'] as const;

function routeAt(index: number): string {
  const route = ROUTES[index % ROUTES.length];
  if (route === undefined) throw new Error('no route');
  return route;
}

interface Reports {
  started(): ErrorReport;
  failure(route: string): ErrorReport;
}

function reportsAt(clock: ManualClock): Reports {
  let n = 0;
  const base = (): Partial<ErrorReport> => {
    n += 1;
    return { report_id: testUuid(n, 'f000'), at: clock.now().toISOString() };
  };
  return {
    started: () =>
      errorReport({
        ...base(),
        kind: STARTED_KIND,
        error_type: 'customer_access_started',
        route: 'none',
        tenant_id: CONTROL_TENANT_ID,
      }),
    failure: (route) => errorReport({ ...base(), route }),
  };
}

interface FakeSend {
  readonly send: WatcherSend;
  readonly bodies: string[];
  releaseAll(): void;
}

// `held`: Der Versand antwortet erst auf Zuruf.
function fakeSend(mode: 'accepting' | 'held' = 'accepting'): FakeSend {
  const bodies: string[] = [];
  const pending: (() => void)[] = [];
  const send = vi.fn<WatcherSend>((body) => {
    bodies.push(body);
    if (mode === 'accepting') return Promise.resolve(true);
    return new Promise<boolean>((resolve) => pending.push(() => resolve(true)));
  });
  return {
    send,
    bodies,
    releaseAll: () => {
      while (pending.length > 0) pending.shift()?.();
    },
  };
}

function messagesOf(bodies: readonly string[]): WatcherMessage[] {
  return bodies.map((body) => WatcherMessageSchema.parse(JSON.parse(body)));
}

const startMessages = (bodies: readonly string[]): WatcherMessage[] =>
  messagesOf(bodies).filter((message) => message.kind === STARTED_KIND);

interface Setup {
  readonly clock: ManualClock;
  readonly captured: CapturedReportLog;
  readonly reports: Reports;
  readonly reporter: ReturnType<typeof createWatcherReporter>;
}

function setup(send: WatcherSend, limits: Partial<WatcherLimits> = {}): Setup {
  const clock = manualClock(START);
  const captured = capturedReportLog();
  const reporter = createWatcherReporter({
    log: captured.log,
    now: clock.now,
    send,
    limits: { bundleWindowMs: BUNDLE_WINDOW_MS, capWindowMs: CAP_WINDOW_MS, ...limits },
  });
  return { clock, captured, reports: reportsAt(clock), reporter };
}

describe('watcher reporter: start of a customer access', () => {
  it('sends one message with count 1 and only technical fields, and writes its log line', async () => {
    const fake = fakeSend();
    const { reporter, reports, captured } = setup(fake.send);
    const report = reports.started();

    reporter.report(report);
    await reporter.idle();

    expect(messagesOf(fake.bodies)).toStrictEqual([
      {
        report_id: report.report_id,
        message: 'error',
        source: 'server',
        kind: STARTED_KIND,
        error_type: 'customer_access_started',
        route: 'none',
        version: report.version,
        first_at: report.at,
        last_at: report.at,
        count: 1,
      },
    ]);
    expect(fake.bodies.join('\n')).not.toContain(CONTROL_TENANT_ID);
    expect(captured.withEvent('error_report')).toMatchObject([
      { report_id: report.report_id, kind: STARTED_KIND, tenant_id: CONTROL_TENANT_ID },
    ]);
  });

  it('sends a second start within the bundle window at once as its own message', async () => {
    const fake = fakeSend();
    const { reporter, reports, clock } = setup(fake.send);
    const first = reports.started();
    clock.advance(MINUTE);
    const second = reports.started();

    reporter.report(first);
    reporter.report(second);
    await reporter.idle();

    expect(startMessages(fake.bodies)).toMatchObject([
      { report_id: first.report_id, message: 'error', count: 1 },
      { report_id: second.report_id, message: 'error', count: 1 },
    ]);

    // Auch nach dem Buendel-Fenster kommt keine Sammelnachricht nach.
    clock.advance(BUNDLE_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();
    expect(messagesOf(fake.bodies).map((message) => message.message)).toEqual(['error', 'error']);
  });

  it('uses nothing of the hourly cap of errors, however many starts there are', async () => {
    const fake = fakeSend();
    const { reporter, reports, clock } = setup(fake.send, { capPerSource: 2 });

    for (let i = 0; i < 5; i += 1) reporter.report(reports.started());
    const failures = [reports.failure(routeAt(0)), reports.failure(routeAt(1))];
    for (const failure of failures) reporter.report(failure);
    reporter.report(reports.failure(routeAt(2)));
    await reporter.idle();

    const messages = messagesOf(fake.bodies);
    expect(startMessages(fake.bodies)).toHaveLength(5);
    expect(messages.filter((message) => message.kind === 'server.unexpected')).toMatchObject(
      failures.map((failure) => ({ report_id: failure.report_id, message: 'error' })),
    );

    // Zurueckgehalten war nur der dritte Fehler, kein Beginn.
    clock.advance(CAP_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();
    const withheld = messagesOf(fake.bodies).filter((message) => message.message === 'withheld');
    expect(withheld).toMatchObject([{ count: 1, withheld_server: 1, withheld_client: 0 }]);
  });

  it('is not held back by a used-up cap of errors', async () => {
    const fake = fakeSend();
    const { reporter, reports } = setup(fake.send, { capPerSource: 2 });

    for (let i = 0; i < 4; i += 1) reporter.report(reports.failure(routeAt(i)));
    const start = reports.started();
    reporter.report(start);
    await reporter.idle();

    expect(startMessages(fake.bodies)).toMatchObject([{ report_id: start.report_id, count: 1 }]);
  });

  it('is not held back by a full bundle memory', async () => {
    const fake = fakeSend();
    const { reporter, reports } = setup(fake.send, { maxBundles: 1 });

    reporter.report(reports.failure(routeAt(0)));
    reporter.report(reports.failure(routeAt(1)));
    const start = reports.started();
    reporter.report(start);
    await reporter.idle();

    expect(startMessages(fake.bodies)).toMatchObject([{ report_id: start.report_id }]);
  });

  it('is dropped and logged like any message when the queue is full, its log line still written', async () => {
    const fake = fakeSend('held');
    const { reporter, reports, captured } = setup(fake.send, { queueSize: 2 });

    for (let i = 0; i < 6; i += 1) reporter.report(reports.started());
    await settle();
    expect(captured.withEvent('error_report')).toHaveLength(6);

    for (let round = 0; round < 5; round += 1) {
      fake.releaseAll();
      await settle();
    }
    await reporter.idle();
    // Eine laufende Sendung und zwei in der Warteschlange; die uebrigen sind verworfen.
    expect(fake.bodies).toHaveLength(3);

    reporter.flush();
    expect(captured.withEvent('error_report_queue_full')).toEqual([
      { event: 'error_report_queue_full', dropped: 3 },
    ]);
  });
});
