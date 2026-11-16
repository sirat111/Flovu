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
import { searchableFor } from './helpers/control-values.js';

// Umsetzung „Protokoll plus Bündelung plus Nachricht an den Wächter“ (ADR 0060 Abschnitte 5, 6 und 8): die
// erste Meldung eines Fingerabdrucks geht sofort hinaus, Wiederholungen als eine Sammelnachricht nach dem
// Bündel-Fenster. Die Nachricht trägt nur feste technische Kennungen, nie Tenant-, Bestell-, Ereignis- oder
// Geräte-ID. Deckel je Quelle (Geräte zusätzlich je Tenant); Geräte verdrängen nie den Server. Senden läuft
// getrennt von `report()`; ein Ausfall wird als feste Zeile ohne Adresse protokolliert.

const START = new Date('2026-11-16T09:30:00.000Z');
const MINUTE = 60_000;
const BUNDLE_WINDOW_MS = 30 * MINUTE;
const CAP_WINDOW_MS = 60 * MINUTE;

const TENANT_ID = testUuid(1, 'a000');
const OTHER_TENANT_ID = testUuid(2, 'a000');
const DEVICE_ID = testUuid(1, 'd000');

// Kontrollwerte in Form echter IDs: sie stehen in den Logzeilen, nie in einer Nachricht.
const CONTROL_TENANT_ID = testUuid(0xc1, 'cccc');
const CONTROL_ORDER_ID = testUuid(0xc2, 'cccc');
const CONTROL_REPORTED_ORDER_ID = testUuid(0xc3, 'cccc');
const CONTROL_EVENT_ID = testUuid(0xc4, 'cccc');
const CONTROL_DEVICE_ID = testUuid(0xc5, 'cccc');
const CONTROL_MODULE = 'kontrollmodul';
const CONTROL_IDS = [
  CONTROL_TENANT_ID,
  CONTROL_ORDER_ID,
  CONTROL_REPORTED_ORDER_ID,
  CONTROL_EVENT_ID,
  CONTROL_DEVICE_ID,
];

// Eine erfundene Melde-Adresse: sie ist ein Geheimnis und steht in keiner Logzeile.
const SECRET_URL = 'https://waechter.example.invalid/ping/Kontrollwert-geheim-7e57';

const ROUTES = [
  '/api/orders',
  '/api/orders/:id',
  '/api/orders/:id/advance',
  '/api/orders/:id/cancel',
  '/api/menu',
  '/api/menu/items',
  '/api/session',
  '/api/users',
  '/api/devices',
  '/api/closures',
  '/api/health',
  '/api/opening-hours',
] as const;

interface Reports {
  // Eine Meldung mit eigener Kennung, zur aktuellen Zeit der Uhr.
  server(overrides?: Partial<ErrorReport>): ErrorReport;
  client(overrides?: Partial<ErrorReport>): ErrorReport;
}

function reportsAt(clock: ManualClock): Reports {
  let n = 0;
  const base = (): Partial<ErrorReport> => {
    n += 1;
    return { report_id: testUuid(n, 'f000'), at: clock.now().toISOString() };
  };
  return {
    server: (overrides = {}) => errorReport({ ...base(), ...overrides }),
    client: (overrides = {}) =>
      errorReport({
        ...base(),
        source: 'client',
        kind: 'client.unexpected',
        error_type: 'TypeError',
        route: 'app',
        tenant_id: TENANT_ID,
        device_id: DEVICE_ID,
        device_count: 1,
        ...overrides,
      }),
  };
}

// Ein Fingerabdruck je Index: andere Route, gleiche Quelle.
function routeAt(index: number): string {
  const route = ROUTES[index % ROUTES.length];
  if (route === undefined) throw new Error('no route');
  return route;
}

interface FakeSend {
  readonly send: WatcherSend;
  readonly bodies: string[];
  calls(): number;
}

function acceptingSend(result: boolean | 'reject' = true): FakeSend {
  const bodies: string[] = [];
  const send = vi.fn<WatcherSend>((body) => {
    bodies.push(body);
    if (result === 'reject') return Promise.reject(new Error(`connect failed: ${SECRET_URL}`));
    return Promise.resolve(result);
  });
  return { send, bodies, calls: () => send.mock.calls.length };
}

// Ein Versand, der erst auf Zuruf antwortet.
interface HeldSend extends FakeSend {
  releaseAll(): void;
}

function heldSend(): HeldSend {
  const bodies: string[] = [];
  const pending: (() => void)[] = [];
  const send = vi.fn<WatcherSend>((body) => {
    bodies.push(body);
    return new Promise<boolean>((resolve) => pending.push(() => resolve(true)));
  });
  return {
    send,
    bodies,
    calls: () => send.mock.calls.length,
    releaseAll: () => {
      while (pending.length > 0) pending.shift()?.();
    },
  };
}

function messagesOf(bodies: readonly string[]): WatcherMessage[] {
  return bodies.map((body) => WatcherMessageSchema.parse(JSON.parse(body)));
}

interface Setup {
  readonly clock: ManualClock;
  readonly captured: CapturedReportLog;
  readonly reports: Reports;
  readonly reporter: ReturnType<typeof createWatcherReporter>;
}

function setup(
  send: WatcherSend,
  options: {
    readonly limits?: Partial<WatcherLimits>;
    readonly content?: 'technical' | 'status_only';
    readonly logLimits?: {
      clientLinesPerDevice: number;
      clientLineWindowMs: number;
      maxDevices: number;
    };
  } = {},
): Setup {
  const clock = manualClock(START);
  const captured = capturedReportLog();
  const reporter = createWatcherReporter({
    log: captured.log,
    now: clock.now,
    send,
    limits: { bundleWindowMs: BUNDLE_WINDOW_MS, capWindowMs: CAP_WINDOW_MS, ...options.limits },
    ...(options.content === undefined ? {} : { content: options.content }),
    ...(options.logLimits === undefined ? {} : { logLimits: options.logLimits }),
  });
  return { clock, captured, reports: reportsAt(clock), reporter };
}

describe('watcher reporter: bundling', () => {
  it('sends the first report of a fingerprint at once with only technical fields', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send);
    const report = reports.server({ tenant_id: TENANT_ID });

    reporter.report(report);
    await reporter.idle();

    expect(messagesOf(fake.bodies)).toStrictEqual([
      {
        report_id: report.report_id,
        message: 'error',
        source: 'server',
        kind: 'server.unexpected',
        error_type: 'TypeError',
        route: '/api/orders/:id/advance',
        version: report.version,
        first_at: report.at,
        last_at: report.at,
        count: 1,
      },
    ]);
  });

  it('carries the error code in the message when the report has one', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send);

    reporter.report(reports.server({ error_code: '57P01', kind: 'server.db_idle_connection' }));
    await reporter.idle();

    expect(messagesOf(fake.bodies)).toMatchObject([{ error_code: '57P01' }]);
  });

  it('writes a log line for every report, each with the id of its bundle', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock, captured } = setup(fake.send);
    const first = reports.server({ order_id: CONTROL_ORDER_ID });
    clock.advance(MINUTE);
    const repeat = reports.server({ order_id: testUuid(7, 'b000') });

    reporter.report(first);
    reporter.report(repeat);
    await reporter.idle();

    expect(captured.withEvent('error_report')).toMatchObject([
      { report_id: first.report_id, order_id: CONTROL_ORDER_ID, bundle_id: first.report_id },
      { report_id: repeat.report_id, order_id: testUuid(7, 'b000'), bundle_id: first.report_id },
    ]);
  });

  it('counts repeats and sends one repeated message after the bundle window', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock } = setup(fake.send);
    const first = reports.server();
    reporter.report(first);
    clock.advance(MINUTE);
    const second = reports.server({ tenant_id: OTHER_TENANT_ID });
    reporter.report(second);
    clock.advance(4 * MINUTE);
    const third = reports.server();
    reporter.report(third);
    await reporter.idle();
    expect(fake.calls()).toBe(1);

    // Vor Ablauf des Fensters bleibt es bei der ersten Nachricht.
    clock.advance(10 * MINUTE);
    reporter.flush();
    await reporter.idle();
    expect(fake.calls()).toBe(1);

    clock.advance(BUNDLE_WINDOW_MS);
    reporter.flush();
    reporter.flush();
    await reporter.idle();

    const [, repeated, ...rest] = messagesOf(fake.bodies);
    expect(rest).toEqual([]);
    expect(repeated).toMatchObject({
      report_id: first.report_id,
      message: 'repeated',
      count: 2,
      first_at: second.at,
      last_at: third.at,
    });
  });

  it('sends no repeated message when nothing repeated', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock } = setup(fake.send);

    reporter.report(reports.server());
    clock.advance(BUNDLE_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();

    expect(messagesOf(fake.bodies).map((message) => message.message)).toEqual(['error']);
  });

  it.each([
    ['source', { source: 'client', kind: 'client.unexpected', route: 'app' }],
    ['kind', { kind: 'server.dispatch_failed' }],
    ['error type', { error_type: 'RangeError' }],
    ['route', { route: '/api/orders/:id/cancel' }],
    ['version', { version: 'build-2026-11-17' }],
  ] satisfies [string, Partial<ErrorReport>][])(
    'treats a report with another %s as a new fingerprint',
    async (_label, difference) => {
      const fake = acceptingSend();
      const { reporter, reports } = setup(fake.send);

      reporter.report(reports.server());
      reporter.report(reports.server(difference));
      await reporter.idle();

      expect(messagesOf(fake.bodies).map((message) => message.message)).toEqual(['error', 'error']);
    },
  );

  it('treats reports that differ only in their ids as one fingerprint', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send);

    reporter.report(reports.server({ tenant_id: TENANT_ID, order_id: testUuid(1, 'b000') }));
    reporter.report(reports.server({ tenant_id: OTHER_TENANT_ID, order_id: testUuid(2, 'b000') }));
    reporter.report(reports.server({ event_id: testUuid(3, 'c000'), module: 'printing' }));
    await reporter.idle();

    expect(fake.calls()).toBe(1);
  });

  it('never counts the number the device names for the bundle', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock } = setup(fake.send);

    reporter.report(reports.client({ device_count: 1_000 }));
    reporter.report(reports.client({ device_count: 1_000 }));
    clock.advance(BUNDLE_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();

    const messages = messagesOf(fake.bodies);
    expect(messages.map((message) => message.count)).toEqual([1, 1]);
  });
});

describe('watcher reporter: content of the message', () => {
  it('never carries tenant, order, event or device id, module or device count', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock, captured } = setup(fake.send);
    const ids = {
      tenant_id: CONTROL_TENANT_ID,
      device_id: CONTROL_DEVICE_ID,
    } satisfies Partial<ErrorReport>;

    reporter.report(
      reports.server({
        ...ids,
        order_id: CONTROL_ORDER_ID,
        event_id: CONTROL_EVENT_ID,
        module: CONTROL_MODULE,
        error_code: '23505',
      }),
    );
    reporter.report(reports.server({ ...ids, order_id: CONTROL_ORDER_ID, error_code: '23505' }));
    reporter.report(
      reports.client({ ...ids, reported_order_id: CONTROL_REPORTED_ORDER_ID, device_count: 777 }),
    );
    reporter.report(
      reports.client({ ...ids, reported_order_id: CONTROL_REPORTED_ORDER_ID, device_count: 777 }),
    );
    clock.advance(BUNDLE_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();

    const sent = fake.bodies.join('\n');
    expect(messagesOf(fake.bodies).map((message) => message.message)).toEqual([
      'error',
      'error',
      'repeated',
      'repeated',
    ]);
    for (const id of CONTROL_IDS) expect(sent).not.toContain(id);
    expect(sent).not.toContain(CONTROL_MODULE);
    expect(searchableFor(sent, '777')).not.toContain('777');
    for (const key of [
      'tenant_id',
      'order_id',
      'event_id',
      'device_id',
      'module',
      'device_count',
    ]) {
      expect(sent).not.toContain(`"${key}"`);
    }
    // Im Protokoll stehen die IDs dagegen vollständig.
    const logged = captured.text();
    for (const id of CONTROL_IDS) expect(logged).toContain(id);
  });

  it('sends only status and time when set to status only', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send, { content: 'status_only' });
    const report = reports.server({ tenant_id: CONTROL_TENANT_ID, error_code: '23505' });

    reporter.report(report);
    await reporter.idle();

    expect(fake.bodies.map((body): unknown => JSON.parse(body))).toStrictEqual([
      { status: 'error', at: report.at },
    ]);
  });
});

describe('watcher reporter: caps', () => {
  it('caps messages per source and sends one withheld message after the cap window', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock, captured } = setup(fake.send, {
      limits: { capPerSource: 2, capPerTenant: 100 },
    });

    for (let i = 0; i < 5; i += 1) reporter.report(reports.server({ route: routeAt(i) }));
    await reporter.idle();
    expect(fake.calls()).toBe(2);
    // Die Logzeilen entstehen trotzdem.
    expect(captured.withEvent('error_report')).toHaveLength(5);

    reporter.flush();
    await reporter.idle();
    expect(fake.calls()).toBe(2);

    clock.advance(CAP_WINDOW_MS + MINUTE);
    reporter.flush();
    reporter.flush();
    await reporter.idle();

    const withheld = messagesOf(fake.bodies).filter((message) => message.message === 'withheld');
    expect(withheld).toHaveLength(1);
    expect(withheld[0]?.withheld_server).toBe(3);
    expect(withheld[0]?.withheld_client ?? 0).toBe(0);
  });

  it('lets a server message out after devices have used up their cap', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send, {
      limits: { capPerSource: 2, capPerTenant: 100 },
    });

    for (let i = 0; i < 6; i += 1) reporter.report(reports.client({ route: routeAt(i) }));
    const server = reports.server();
    reporter.report(server);
    await reporter.idle();

    const messages = messagesOf(fake.bodies);
    expect(messages.filter((message) => message.source === 'client')).toHaveLength(2);
    expect(messages).toContainEqual(
      expect.objectContaining({ report_id: server.report_id, message: 'error', source: 'server' }),
    );
  });

  it('caps device messages per tenant as well', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock } = setup(fake.send, {
      limits: { capPerSource: 100, capPerTenant: 2 },
    });

    for (let i = 0; i < 4; i += 1) reporter.report(reports.client({ route: routeAt(i) }));
    reporter.report(reports.client({ tenant_id: OTHER_TENANT_ID, route: routeAt(9) }));
    await reporter.idle();
    expect(fake.calls()).toBe(3);

    clock.advance(CAP_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();

    const withheld = messagesOf(fake.bodies).filter((message) => message.message === 'withheld');
    expect(withheld).toHaveLength(1);
    expect(withheld[0]?.withheld_client).toBe(2);
  });

  it('names the withheld count for each source in one message', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock } = setup(fake.send, {
      limits: { capPerSource: 1, capPerTenant: 100 },
    });

    for (let i = 0; i < 3; i += 1) reporter.report(reports.server({ route: routeAt(i) }));
    for (let i = 0; i < 4; i += 1) reporter.report(reports.client({ route: routeAt(i) }));
    clock.advance(CAP_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();

    const withheld = messagesOf(fake.bodies).filter((message) => message.message === 'withheld');
    expect(withheld).toMatchObject([{ withheld_server: 2, withheld_client: 3 }]);
  });

  it('never counts the number the device names for the cap', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send, {
      limits: { capPerSource: 3, capPerTenant: 3 },
    });

    for (let i = 0; i < 3; i += 1) {
      reporter.report(reports.client({ route: routeAt(i), device_count: 1_000 }));
    }
    await reporter.idle();

    expect(fake.calls()).toBe(3);
  });

  it('keeps existing bundles when the bundle memory is full', async () => {
    const fake = acceptingSend();
    const { reporter, reports, clock, captured } = setup(fake.send, {
      limits: { maxBundles: 2, capPerSource: 100, capPerTenant: 100 },
    });
    const first = reports.server({ route: routeAt(0) });

    reporter.report(first);
    reporter.report(reports.server({ route: routeAt(1) }));
    // Ein dritter Fingerabdruck passt nicht mehr in den Speicher.
    reporter.report(reports.server({ route: routeAt(2) }));
    reporter.report(reports.server({ route: routeAt(0) }));
    await reporter.idle();

    // Der erste Fingerabdruck wurde nicht verdrängt: seine Wiederholung ist keine neue erste Meldung.
    const firstRoute = messagesOf(fake.bodies).filter((message) => message.route === routeAt(0));
    expect(firstRoute.map((message) => message.message)).toEqual(['error']);
    expect(captured.withEvent('error_report')).toHaveLength(4);

    clock.advance(BUNDLE_WINDOW_MS + MINUTE);
    reporter.flush();
    await reporter.idle();

    expect(messagesOf(fake.bodies)).toContainEqual(
      expect.objectContaining({ report_id: first.report_id, message: 'repeated', count: 1 }),
    );
  });

  it('device reports never take the bundle memory of the server', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send, {
      limits: { maxBundles: 2, capPerSource: 100, capPerTenant: 100 },
    });

    for (let i = 0; i < 5; i += 1) reporter.report(reports.client({ route: routeAt(i) }));
    const server = reports.server({ route: routeAt(0) });
    reporter.report(server);
    await reporter.idle();

    expect(messagesOf(fake.bodies)).toContainEqual(
      expect.objectContaining({ report_id: server.report_id, source: 'server', message: 'error' }),
    );
  });

  it('keeps reports apart that differ only in their SQLSTATE', async () => {
    const fake = acceptingSend();
    const { reporter, reports } = setup(fake.send);

    reporter.report(reports.server({ error_code: '40001' }));
    reporter.report(reports.server({ error_code: '23505' }));
    await reporter.idle();

    expect(messagesOf(fake.bodies).map((message) => message.error_code)).toEqual([
      '40001',
      '23505',
    ]);
  });
});

describe('watcher reporter: delivery', () => {
  it.each([
    ['refuses the message', false],
    ['rejects', 'reject'],
  ] satisfies [string, boolean | 'reject'][])(
    'writes a fixed line without the address when sending %s',
    async (_label, result) => {
      const fake = acceptingSend(result);
      const { reporter, reports, captured } = setup(fake.send);
      const report = reports.server();

      reporter.report(report);
      await reporter.idle();

      const failed = captured.withEvent('error_report_delivery_failed');
      expect(failed).toHaveLength(1);
      const [line] = failed;
      expect(line?.['event']).toBe('error_report_delivery_failed');
      expect(Object.keys(line ?? {}).every((key) => ['event', 'kind', 'count'].includes(key))).toBe(
        true,
      );
      if (line !== undefined && 'kind' in line) expect(line['kind']).toBe(report.kind);
      expect(captured.text()).not.toContain('waechter.example.invalid');
      expect(captured.text()).not.toContain('Kontrollwert');
      // Die Zeile des Fehlers selbst bleibt stehen.
      expect(captured.withEvent('error_report')).toHaveLength(1);
    },
  );

  it('does not throw when sending throws instead of rejecting', async () => {
    const send = vi.fn<WatcherSend>(() => {
      throw new Error(`connect failed: ${SECRET_URL}`);
    });
    const { reporter, reports, captured } = setup(send);

    expect(() => reporter.report(reports.server())).not.toThrow();
    await reporter.idle();

    expect(captured.withEvent('error_report_delivery_failed')).toHaveLength(1);
    expect(captured.text()).not.toContain('waechter.example.invalid');
  });

  it('returns from report while a message is still being sent', async () => {
    const send = vi.fn<WatcherSend>(() => new Promise<boolean>(() => undefined));
    const { reporter, reports, captured } = setup(send);

    reporter.report(reports.server({ route: routeAt(0) }));
    reporter.report(reports.server({ route: routeAt(1) }));
    await settle();

    expect(captured.withEvent('error_report')).toHaveLength(2);
    expect(send).toHaveBeenCalled();
  });

  it('waits in idle for messages still being sent', async () => {
    const fake = heldSend();
    const { reporter, reports } = setup(fake.send);
    let idle = false;

    reporter.report(reports.server());
    const waiting = reporter.idle().then(() => {
      idle = true;
    });
    await settle();
    expect(idle).toBe(false);

    fake.releaseAll();
    await waiting;
    expect(idle).toBe(true);
    expect(fake.calls()).toBe(1);
  });

  it('drops new messages when the queue is full and still writes their log lines', async () => {
    const fake = heldSend();
    const { reporter, reports, captured } = setup(fake.send, {
      limits: { queueSize: 2, capPerSource: 100, capPerTenant: 100 },
    });

    for (let i = 0; i < 10; i += 1) reporter.report(reports.server({ route: routeAt(i) }));
    await settle();
    // Höchstens die Warteschlange und eine laufende Sendung.
    expect(fake.calls()).toBeLessThanOrEqual(3);
    expect(captured.withEvent('error_report')).toHaveLength(10);

    // Verworfene Nachrichten kommen auch später nicht mehr.
    for (let round = 0; round < 5; round += 1) {
      fake.releaseAll();
      await settle();
    }
    await reporter.idle();
    expect(fake.calls()).toBeGreaterThanOrEqual(1);
    expect(fake.calls()).toBeLessThanOrEqual(3);
  });

  it('applies the log limits for devices', async () => {
    const fake = acceptingSend();
    const { reporter, reports, captured } = setup(fake.send, {
      logLimits: { clientLinesPerDevice: 1, clientLineWindowMs: CAP_WINDOW_MS, maxDevices: 10 },
    });

    reporter.report(reports.client());
    reporter.report(reports.client());
    reporter.report(reports.server());
    await reporter.idle();

    const lines = captured.withEvent('error_report');
    expect(lines.filter((line) => line['source'] === 'client')).toHaveLength(1);
    expect(lines.filter((line) => line['source'] === 'server')).toHaveLength(1);
  });

  it('never throws, even when the log throws', async () => {
    const fake = acceptingSend(false);
    const clock = manualClock(START);
    const reporter = createWatcherReporter({
      log: {
        error: () => {
          throw new Error('log down');
        },
        warn: () => {
          throw new Error('log down');
        },
      },
      now: clock.now,
      send: fake.send,
    });
    const reports = reportsAt(clock);

    expect(() => {
      reporter.report(reports.server());
      reporter.report(reports.client());
    }).not.toThrow();
    await expect(reporter.idle()).resolves.toBeUndefined();
    clock.advance(CAP_WINDOW_MS + MINUTE);
    expect(() => reporter.flush()).not.toThrow();
  });
});
