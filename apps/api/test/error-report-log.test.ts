import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { createLogReporter } from '../src/error-report/log-reporter.js';
import { createReportLog } from '../src/error-report/report-log.js';
import { capturedReportLog, errorReport, manualClock, testUuid } from './helpers/error-report.js';

// Logzeilen des Meldewegs (ADR 0060 Abschnitt 5): jede Meldung wird eine Zeile mit allen Feldern, auch den
// IDs. Zeilen des Servers werden nie gedeckelt; ein Gerät schreibt je Zeitfenster höchstens n Zeilen, danach
// steht nur noch eine Zeile mit der Zahl der weiteren — sonst könnte ein Gerät echte Zeilen aus dem nach
// Größe rotierenden Protokoll schieben. Die Umsetzung „nur Protokoll“ schreibt dieselben Zeilen und wirft nie.

const START = new Date('2026-11-16T09:30:00.000Z');
const WINDOW_MS = 10 * 60_000;

const TENANT_ID = testUuid(1, 'a000');
const OTHER_TENANT_ID = testUuid(2, 'a000');
const ORDER_ID = testUuid(1, 'b000');
const EVENT_ID = testUuid(1, 'c000');
const DEVICE_ID = testUuid(1, 'd000');
const OTHER_DEVICE_ID = testUuid(2, 'd000');
const BUNDLE_ID = testUuid(1, 'e000');

let nextReport = 0;

// Eine Meldung eines Geräts, jede mit eigener Kennung.
function deviceReport(overrides: Partial<ErrorReport> = {}): ErrorReport {
  nextReport += 1;
  return errorReport({
    report_id: testUuid(nextReport, 'f000'),
    source: 'client',
    kind: 'client.unexpected',
    error_type: 'TypeError',
    route: 'app',
    tenant_id: TENANT_ID,
    device_id: DEVICE_ID,
    device_count: 1,
    ...overrides,
  });
}

function serverReport(overrides: Partial<ErrorReport> = {}): ErrorReport {
  nextReport += 1;
  return errorReport({ report_id: testUuid(nextReport, 'f000'), ...overrides });
}

const LIMITS = { clientLinesPerDevice: 3, clientLineWindowMs: WINDOW_MS, maxDevices: 100 };

describe('report log', () => {
  it('writes one error line with every field of the report', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: () => START });
    const report = serverReport({
      error_code: '23505',
      tenant_id: TENANT_ID,
      order_id: ORDER_ID,
      event_id: EVENT_ID,
      module: 'printing',
      device_id: DEVICE_ID,
    });

    reportLog.write(report);

    expect(captured.entries).toStrictEqual([
      {
        level: 'error',
        message: 'error reported',
        fields: { event: 'error_report', ...report },
      },
    ]);
  });

  it('adds the bundle id when one is given', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: () => START });

    reportLog.write(serverReport(), BUNDLE_ID);

    expect(captured.withEvent('error_report')).toMatchObject([{ bundle_id: BUNDLE_ID }]);
  });

  it('marks an order id named by the device as unverified', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: () => START });

    reportLog.write(deviceReport({ reported_order_id: ORDER_ID }));
    reportLog.write(serverReport({ order_id: ORDER_ID }));

    const [fromDevice, fromServer] = captured.withEvent('error_report');
    expect(fromDevice).toMatchObject({
      reported_order_id: ORDER_ID,
      reported_order_id_unverified: true,
    });
    expect(fromServer).not.toHaveProperty('reported_order_id_unverified');
  });

  it('never caps lines of the server', () => {
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: clock.now, limits: LIMITS });

    for (let i = 0; i < 50; i += 1) reportLog.write(serverReport({ tenant_id: TENANT_ID }));
    clock.advance(WINDOW_MS + 1);
    reportLog.flush();

    expect(captured.withEvent('error_report')).toHaveLength(50);
    expect(captured.withEvent('error_report_device_suppressed')).toEqual([]);
  });

  it('writes at most the limit of lines per device within the window', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: () => START, limits: LIMITS });

    for (let i = 0; i < 5; i += 1) reportLog.write(deviceReport());

    expect(captured.withEvent('error_report')).toHaveLength(3);
  });

  it('writes the number of further reports once the window has ended', () => {
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: clock.now, limits: LIMITS });

    for (let i = 0; i < 5; i += 1) reportLog.write(deviceReport());
    reportLog.flush();
    // Vor Ablauf des Fensters steht die Zahl noch nicht fest.
    expect(captured.withEvent('error_report_device_suppressed')).toEqual([]);

    clock.advance(WINDOW_MS + 1);
    reportLog.flush();
    reportLog.flush();

    expect(captured.withEvent('error_report_device_suppressed')).toStrictEqual([
      {
        event: 'error_report_device_suppressed',
        tenant_id: TENANT_ID,
        device_id: DEVICE_ID,
        suppressed: 2,
      },
    ]);
  });

  it('writes the number of further reports when the device reports again in a new window', () => {
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: clock.now, limits: LIMITS });

    for (let i = 0; i < 4; i += 1) reportLog.write(deviceReport());
    clock.advance(WINDOW_MS + 1);
    reportLog.write(deviceReport());

    expect(captured.withEvent('error_report_device_suppressed')).toStrictEqual([
      {
        event: 'error_report_device_suppressed',
        tenant_id: TENANT_ID,
        device_id: DEVICE_ID,
        suppressed: 1,
      },
    ]);
    // Im neuen Fenster zählt das Gerät von vorn: seine Meldung steht wieder als eigene Zeile.
    expect(captured.withEvent('error_report')).toHaveLength(4);

    reportLog.flush();
    expect(captured.withEvent('error_report_device_suppressed')).toHaveLength(1);
  });

  it('writes no count line for a device that stayed within the limit', () => {
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: clock.now, limits: LIMITS });

    for (let i = 0; i < 3; i += 1) reportLog.write(deviceReport());
    clock.advance(WINDOW_MS + 1);
    reportLog.flush();

    expect(captured.withEvent('error_report_device_suppressed')).toEqual([]);
  });

  it('counts each device on its own', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: () => START, limits: LIMITS });

    for (let i = 0; i < 5; i += 1) reportLog.write(deviceReport());
    reportLog.write(deviceReport({ device_id: OTHER_DEVICE_ID }));
    reportLog.write(deviceReport({ tenant_id: OTHER_TENANT_ID }));

    const lines = captured.withEvent('error_report');
    expect(lines).toHaveLength(5);
    expect(lines.filter((line) => line['device_id'] === OTHER_DEVICE_ID)).toHaveLength(1);
    expect(lines.filter((line) => line['tenant_id'] === OTHER_TENANT_ID)).toHaveLength(1);
  });

  it('counts a report once, whatever count the device names', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({ log: captured.log, now: () => START, limits: LIMITS });

    for (let i = 0; i < 3; i += 1) reportLog.write(deviceReport({ device_count: 1_000 }));

    expect(captured.withEvent('error_report')).toHaveLength(3);
  });

  it('keeps writing lines of the server when the memory for devices is full', () => {
    const captured = capturedReportLog();
    const reportLog = createReportLog({
      log: captured.log,
      now: () => START,
      limits: { clientLinesPerDevice: 1, clientLineWindowMs: WINDOW_MS, maxDevices: 2 },
    });

    expect(() => {
      for (let device = 1; device <= 20; device += 1) {
        for (let i = 0; i < 3; i += 1) {
          reportLog.write(deviceReport({ device_id: testUuid(device, 'd100') }));
        }
      }
    }).not.toThrow();
    const server = serverReport();
    reportLog.write(server);

    expect(captured.withEvent('error_report').at(-1)).toMatchObject({
      report_id: server.report_id,
    });
  });
});

describe('log-only reporter', () => {
  it('writes the line for each report and is idle at once', async () => {
    const captured = capturedReportLog();
    const reporter = createLogReporter({ log: captured.log, now: () => START });
    const report = serverReport({ tenant_id: TENANT_ID, order_id: ORDER_ID });

    reporter.report(report);
    await reporter.idle();

    expect(captured.withEvent('error_report')).toMatchObject([
      { event: 'error_report', ...report },
    ]);
  });

  it('caps lines of a device and passes flush on to the log', () => {
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reporter = createLogReporter({ log: captured.log, now: clock.now, limits: LIMITS });

    for (let i = 0; i < 5; i += 1) reporter.report(deviceReport());
    clock.advance(WINDOW_MS + 1);
    reporter.flush();

    expect(captured.withEvent('error_report')).toHaveLength(3);
    expect(captured.withEvent('error_report_device_suppressed')).toMatchObject([{ suppressed: 2 }]);
  });

  it('never throws, even when the log throws', () => {
    const reporter = createLogReporter({
      log: {
        error: () => {
          throw new Error('log down');
        },
        warn: () => {
          throw new Error('log down');
        },
      },
      now: () => START,
      limits: LIMITS,
    });

    expect(() => {
      for (let i = 0; i < 5; i += 1) reporter.report(deviceReport());
      reporter.report(serverReport());
      reporter.flush();
    }).not.toThrow();
  });
});
