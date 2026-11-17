import {
  ErrorReportSchema,
  type ClientErrorReport,
  type ErrorReport,
  type ErrorReporter,
} from '@fluvo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { createErrorReportPoint, type ErrorReportPoint } from '../src/error-report/point.js';
import {
  capturedReportLog,
  PREVIOUS_VERSION,
  SERVER_VERSION,
  sequentialIds,
  testUuid,
  type CapturedReportLog,
} from './helpers/error-report.js';
import { searchableFor } from './helpers/control-values.js';

// Meldepunkt (ADR 0060 Abschnitte 1 und 3): baut aus einem Fehler des Servers oder einer geprüften Meldung
// des Geräts die interne Meldung mit fester Feldliste. Text, Stack, eigene Felder des Fehlers und echte
// Adressen gehen nie hinein; Tenant und Gerät einer Gerätemeldung kommen allein aus der Anmeldung. Der
// Punkt wirft nie — auch nicht, wenn schon der Bau der Meldung oder die Anschlussstelle scheitert.

const NOW = new Date('2026-11-16T09:30:00.000Z');
const FIRST_ID = testUuid(1, '0001');

const TENANT_ID = testUuid(1, 'a000');
const OTHER_TENANT_ID = testUuid(2, 'a000');
const ORDER_ID = testUuid(1, 'b000');
const EVENT_ID = testUuid(1, 'c000');
const DEVICE_ID = testUuid(1, 'd000');

// Erfundener Kontrollwert, der für Personendaten in einem Fehler steht; er darf nie in einer Meldung oder
// einer Logzeile des Meldewegs auftauchen.
const CONTROL = 'Kontrollwert Erika Beispielfrau (erfunden) +49 30 23125 042';

interface Setup {
  readonly point: ErrorReportPoint;
  readonly reports: ErrorReport[];
  readonly captured: CapturedReportLog;
}

function setup(
  options: {
    readonly reporter?: ErrorReporter;
    readonly now?: () => Date;
    readonly newId?: () => string;
    readonly previousVersion?: string;
  } = {},
): Setup {
  const reports: ErrorReport[] = [];
  const captured = capturedReportLog();
  const point = createErrorReportPoint({
    reporter: options.reporter ?? { report: (report) => void reports.push(report) },
    log: captured.log,
    now: options.now ?? (() => NOW),
    newId: options.newId ?? sequentialIds(),
    version: SERVER_VERSION,
    ...(options.previousVersion === undefined ? {} : { previousVersion: options.previousVersion }),
  });
  return { point, reports, captured };
}

function onlyReport(reports: readonly ErrorReport[]): ErrorReport {
  expect(reports).toHaveLength(1);
  const [report] = reports;
  if (report === undefined) throw new Error('no report');
  return report;
}

// Eine Fehlerklasse mit frei gesetztem Namen: so kann ein Name aussehen, den eine Bibliothek vergibt.
function errorClassNamed(name: string): new (message: string) => Error {
  class Named extends Error {}
  Object.defineProperty(Named, 'name', { value: name });
  return Named;
}

// Ein Fehler, dessen Meldung, Stack und eigene Felder den Kontrollwert tragen.
function errorCarryingControl(): Error {
  const error = new Error(`lookup failed for ${CONTROL}`);
  error.stack = `Error: lookup failed for ${CONTROL}\n    at handler (/app/${CONTROL}.js:1:1)`;
  return Object.assign(error, {
    detail: `Key (contact_phone)=(${CONTROL}) already exists.`,
    phone: CONTROL,
    url: `/api/orders/search?q=${CONTROL}`,
    body: { contact_name: CONTROL },
    headers: { cookie: CONTROL },
    cause: new Error(CONTROL),
  });
}

// Jeder Zugriff wirft: Lesen, Prototyp, Schlüssel, Beschreibungen.
function hostileError(): object {
  const boom = (): never => {
    throw new Error(CONTROL);
  };
  return new Proxy(new Error(CONTROL), {
    get: boom,
    has: boom,
    ownKeys: boom,
    getOwnPropertyDescriptor: boom,
    getPrototypeOf: boom,
  });
}

const CLIENT_INPUT: ClientErrorReport = {
  kind: 'client.schema_mismatch',
  error_type: 'ZodError',
  route: '/api/orders/:id',
  version: SERVER_VERSION,
  order_id: ORDER_ID,
  count: 3,
};

describe('error report point: server errors', () => {
  it('builds a report with only the fixed fields', () => {
    const { point, reports } = setup();

    point.server('server.unexpected', new TypeError('boom'));

    expect(onlyReport(reports)).toStrictEqual({
      report_id: FIRST_ID,
      source: 'server',
      kind: 'server.unexpected',
      error_type: 'TypeError',
      route: 'none',
      version: SERVER_VERSION,
      at: NOW.toISOString(),
    });
  });

  it('gives every report a fresh id from the id source', () => {
    const { point, reports } = setup();

    point.server('server.unexpected', new Error('one'));
    point.server('server.unexpected', new Error('two'));

    expect(reports.map((report) => report.report_id)).toEqual([
      testUuid(1, '0001'),
      testUuid(2, '0001'),
    ]);
  });

  it('names the error type after the error class', () => {
    class OrderStoreFailure extends Error {}
    const { point, reports } = setup();

    point.server('server.unexpected', new OrderStoreFailure('boom'));

    expect(onlyReport(reports).error_type).toBe('OrderStoreFailure');
  });

  it.each([
    ['a space', 'Erika Beispielfrau'],
    ['a long run of digits', 'Kunde4930231250'],
    ['a leading digit', '030Error'],
    ['too many characters', `E${'x'.repeat(70)}`],
  ])('reports the type as unknown when the class name has %s', (_label, name) => {
    const Named = errorClassNamed(name);
    const { point, reports } = setup();

    point.server('server.unexpected', new Named('boom'));

    const report = onlyReport(reports);
    expect(report.error_type).toBe('unknown');
    expect(JSON.stringify(report)).not.toContain(name);
  });

  it('keeps an error code that is a SQLSTATE', () => {
    const { point, reports } = setup();

    point.server('server.unexpected', Object.assign(new Error('duplicate'), { code: '23505' }));

    expect(onlyReport(reports).error_code).toBe('23505');
  });

  it.each([
    ['five capitals that are no SQLSTATE', 'MEIER'],
    ['a name', 'Erika_Beispielfrau'],
    ['a phone number', '+49 30 23125 042'],
    ['a number instead of a string', 23505],
  ])('leaves out an error code that is %s', (_label, code) => {
    const { point, reports } = setup();

    point.server('server.unexpected', Object.assign(new Error('boom'), { code }));

    expect(onlyReport(reports)).not.toHaveProperty('error_code');
  });

  it('takes type and code from the context for an error without an object', () => {
    const { point, reports } = setup();

    point.server('server.db_idle_connection', undefined, {
      errorType: 'DatabaseError',
      errorCode: '57P01',
    });

    expect(onlyReport(reports)).toStrictEqual({
      report_id: FIRST_ID,
      source: 'server',
      kind: 'server.db_idle_connection',
      error_type: 'DatabaseError',
      error_code: '57P01',
      route: 'none',
      version: SERVER_VERSION,
      at: NOW.toISOString(),
    });
  });

  it('checks type and code from the context against the fixed patterns', () => {
    const { point, reports } = setup();

    point.server('server.db_idle_connection', undefined, {
      errorType: 'Erika Beispielfrau (erfunden)',
      errorCode: '+49 30 23125 042',
    });

    const report = onlyReport(reports);
    expect(report.error_type).toBe('unknown');
    expect(report).not.toHaveProperty('error_code');
  });

  it.each([
    ['a route pattern', '/api/orders/:id/advance', '/api/orders/:id/advance'],
    ['the fixed value for no route', 'none', 'none'],
    ['the fixed value for no match', 'unmatched', 'unmatched'],
    ['a real address with a query', '/api/orders/search?q=Erika+Beispielfrau', 'unmatched'],
    ['an absolute address', 'https://fluvo.example.invalid/api/orders', 'unmatched'],
    ['a path with a space', '/api/orders/Erika Beispielfrau', 'unmatched'],
  ])('takes %s as route %s', (_label, route, expected) => {
    const { point, reports } = setup();

    point.server('server.unexpected', new Error('boom'), { route });

    expect(onlyReport(reports).route).toBe(expected);
  });

  it('carries tenant, order, event, device and module when they have the right form', () => {
    const { point, reports } = setup();

    point.server('server.dispatch_failed', new Error('boom'), {
      tenantId: TENANT_ID,
      orderId: ORDER_ID,
      eventId: EVENT_ID,
      deviceId: DEVICE_ID,
      module: 'printing',
    });

    expect(onlyReport(reports)).toMatchObject({
      tenant_id: TENANT_ID,
      order_id: ORDER_ID,
      event_id: EVENT_ID,
      device_id: DEVICE_ID,
      module: 'printing',
    });
  });

  it('leaves out ids and module that do not have the right form', () => {
    const { point, reports } = setup();

    point.server('server.dispatch_failed', new Error('boom'), {
      tenantId: 'Pizzeria Beispiel (erfunden)',
      orderId: '+49 30 23125 042',
      eventId: '42',
      deviceId: 'Tablet Kasse',
      module: 'Printing Module',
    });

    const report = onlyReport(reports);
    for (const key of ['tenant_id', 'order_id', 'event_id', 'device_id', 'module']) {
      expect(report).not.toHaveProperty(key);
    }
  });

  it('never carries message, stack or own fields of the error', () => {
    const { point, reports, captured } = setup();

    point.server('server.unexpected', errorCarryingControl(), {
      route: `/api/orders/search?q=${CONTROL}`,
      tenantId: TENANT_ID,
    });

    const report = onlyReport(reports);
    expect(ErrorReportSchema.safeParse(report).success).toBe(true);
    expect(JSON.stringify(report)).not.toContain('Kontrollwert');
    expect(searchableFor(JSON.stringify(report), '23125')).not.toContain('23125');
    expect(captured.text()).not.toContain('Kontrollwert');
  });

  it('never carries a thrown string or plain object', () => {
    const { point, reports } = setup();

    point.server('server.unexpected', CONTROL);
    point.server('server.unexpected', { message: CONTROL, phone: CONTROL });

    expect(reports).toHaveLength(2);
    for (const report of reports) {
      expect(ErrorReportSchema.safeParse(report).success).toBe(true);
      expect(JSON.stringify(report)).not.toContain('Kontrollwert');
    }
  });

  it('does not throw when every access to the error throws', () => {
    const { point, reports, captured } = setup();

    expect(() => point.server('server.unexpected', hostileError())).not.toThrow();

    // Entweder eine Meldung mit festen Werten oder die feste Zeile über den gescheiterten Bau.
    const failed = captured.withEvent('error_report_failed');
    expect(reports.length + failed.length).toBe(1);
    for (const report of reports) {
      expect(ErrorReportSchema.safeParse(report).success).toBe(true);
    }
    expect(JSON.stringify(reports)).not.toContain('Kontrollwert');
    expect(captured.text()).not.toContain('Kontrollwert');
  });

  it.each([
    [
      'the clock',
      {
        now: (): Date => {
          throw new Error(CONTROL);
        },
      },
    ],
    [
      'the id source',
      {
        newId: (): string => {
          throw new Error(CONTROL);
        },
      },
    ],
  ])('writes a fixed line and does not throw when %s throws', (_label, options) => {
    const { point, reports, captured } = setup(options);

    expect(() => point.server('server.unexpected', new Error('boom'))).not.toThrow();

    expect(reports).toEqual([]);
    expect(captured.withEvent('error_report_failed')).toStrictEqual([
      { event: 'error_report_failed', kind: 'server.unexpected' },
    ]);
    expect(captured.text()).not.toContain('Kontrollwert');
  });

  it('writes a fixed line when the reporter throws and does not report again', () => {
    const report = vi.fn<ErrorReporter['report']>(() => {
      throw new Error(CONTROL);
    });
    const { point, captured } = setup({ reporter: { report } });

    expect(() => point.server('server.unexpected', new Error('boom'))).not.toThrow();

    expect(report).toHaveBeenCalledTimes(1);
    expect(captured.withEvent('error_report_failed')).toStrictEqual([
      { event: 'error_report_failed', kind: 'server.unexpected' },
    ]);
    expect(captured.text()).not.toContain('Kontrollwert');
  });
});

describe('error report point: device reports', () => {
  const origin = { tenantId: TENANT_ID, deviceId: DEVICE_ID };

  it('builds a report with tenant and device from the sign-in', () => {
    const { point, reports } = setup();

    point.client(origin, CLIENT_INPUT);

    expect(onlyReport(reports)).toStrictEqual({
      report_id: FIRST_ID,
      source: 'client',
      kind: 'client.schema_mismatch',
      error_type: 'ZodError',
      route: '/api/orders/:id',
      version: SERVER_VERSION,
      at: NOW.toISOString(),
      tenant_id: TENANT_ID,
      device_id: DEVICE_ID,
      reported_order_id: ORDER_ID,
      device_count: 3,
    });
  });

  it('never takes the tenant or device from the content of the report', () => {
    const { point, reports } = setup();
    // Mehr Felder, als die Eingangsform kennt: ein Objekt, das an der Prüfung vorbeigekommen wäre.
    const smuggled = {
      ...CLIENT_INPUT,
      tenant_id: OTHER_TENANT_ID,
      device_id: testUuid(9, 'd000'),
    };

    point.client(origin, smuggled);

    const report = onlyReport(reports);
    expect(report.tenant_id).toBe(TENANT_ID);
    expect(report.device_id).toBe(DEVICE_ID);
    expect(JSON.stringify(report)).not.toContain(OTHER_TENANT_ID);
  });

  it('leaves out the order id the device names when there is none', () => {
    const { point, reports } = setup();
    const { order_id: _orderId, ...withoutOrder } = CLIENT_INPUT;

    point.client(origin, withoutOrder);

    const report = onlyReport(reports);
    expect(report).not.toHaveProperty('reported_order_id');
    expect(report).not.toHaveProperty('order_id');
  });

  it.each([
    ['the current server version', SERVER_VERSION, SERVER_VERSION],
    ['the previous server version', PREVIOUS_VERSION, PREVIOUS_VERSION],
    ['a version the server does not know', 'Erika-Beispiel', 'unknown'],
  ])('keeps %s as version %s', (_label, version, expected) => {
    const { point, reports } = setup({ previousVersion: PREVIOUS_VERSION });

    point.client(origin, { ...CLIENT_INPUT, version });

    expect(onlyReport(reports).version).toBe(expected);
  });

  it('reports a device version as unknown when the server has no previous version', () => {
    const { point, reports } = setup();

    point.client(origin, { ...CLIENT_INPUT, version: PREVIOUS_VERSION });

    expect(onlyReport(reports).version).toBe('unknown');
  });

  it('does not throw when the reporter throws', () => {
    const { point, captured } = setup({
      reporter: {
        report: () => {
          throw new Error(CONTROL);
        },
      },
    });

    expect(() => point.client(origin, CLIENT_INPUT)).not.toThrow();
    expect(captured.withEvent('error_report_failed')).toStrictEqual([
      { event: 'error_report_failed', kind: 'client.schema_mismatch' },
    ]);
    expect(captured.text()).not.toContain('Kontrollwert');
  });

  it('does not throw when the clock throws', () => {
    const { point, reports } = setup({
      now: () => {
        throw new Error(CONTROL);
      },
    });

    expect(() => point.client(origin, CLIENT_INPUT)).not.toThrow();
    expect(reports).toEqual([]);
  });
});
