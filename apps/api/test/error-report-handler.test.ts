import { randomBytes, randomUUID } from 'node:crypto';
import {
  CLIENT_API_ROUTES,
  ErrorReportSchema,
  type ErrorReport,
  type ErrorReporter,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';

// Fehler-Meldeweg im Fehler-Handler des Servers (ADR 0060 Abschnitte 2, 3 und 9): Ein unerwarteter Fehler
// einer Route (der 500er-Weg) ergibt genau eine Meldung `server.unexpected` mit dem Routen-MUSTER und nur
// Feldern aus der festen Liste; die Antwort bleibt dieselbe. 4xx wird nie gemeldet. Ein werfender Reporter
// aendert die Antwort nicht. Ohne Datenbank: die werfende Route registriert der Test selbst auf der gebauten
// App, der Reporter ist ein Testdoppel an der Anschlussstelle.

// Erfundener Kontrollwert: steht fuer Personendaten in Fehlertext, Stack, Fehlerfeldern, Query und Body.
// Er darf weder in einer Meldung noch in einer Logzeile des Meldewegs auftauchen.
const CONTROL = 'Kontrollwert-Erika-Beispiel-23125-erfunden';
const FIXED_NOW = new Date('2026-11-16T09:30:00.000Z');
const CURRENT_VERSION = 'test-build-7';
const PROBE_ROUTE = '/api/probe/crash';
const PROBE_CONFLICT_ROUTE = '/api/probe/conflict';
const PROBE_SQLSTATE_ROUTE = '/api/probe/sqlstate';

function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

// Fehlerklasse der werfenden Testroute: Meldung, Stack und eigene Felder tragen den Kontrollwert, `code`
// sieht nicht wie ein SQLSTATE aus.
class ProbeFailure extends Error {
  readonly detail = CONTROL;
  readonly phone = CONTROL;
  readonly code = 'KONTROLLE_ERFUNDEN';
  constructor() {
    super(`absturz fuer ${CONTROL}`);
    this.stack = `Error: absturz fuer ${CONTROL}\n    at probe (${CONTROL}.ts:1:1)`;
  }
}

interface FakeReporter {
  readonly reporter: ErrorReporter;
  readonly reports: ErrorReport[];
}

function fakeReporter(): FakeReporter {
  const reports: ErrorReport[] = [];
  return {
    reports,
    reporter: {
      report(report) {
        reports.push(report);
      },
    },
  };
}

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return { level: 'info', stream: { write: (line: string) => void lines.push(line) } };
}

// Logzeilen des Meldewegs: alle mit einem `event`, das mit `error_report` beginnt.
function reportLines(lines: readonly string[]): string[] {
  return lines.filter((line) => {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) return false;
    const event: unknown = Reflect.get(parsed, 'event');
    return typeof event === 'string' && event.startsWith('error_report');
  });
}

function eventEntries(lines: readonly string[], event: string): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) continue;
    if (Reflect.get(parsed, 'event') !== event) continue;
    entries.push(Object.fromEntries(Object.entries(parsed)));
  }
  return entries;
}

// Baut die App und haengt vor `ready` die Testrouten an: eine wirft den Kontroll-Fehler, eine einen
// Client-Fehler mit Status 409, eine einen Fehler mit SQLSTATE.
function appWithProbes(options: BuildAppOptions): ReturnType<typeof buildApp> {
  const app = buildApp(options);
  app.post(PROBE_ROUTE, async () => {
    throw new ProbeFailure();
  });
  app.post(PROBE_CONFLICT_ROUTE, async () => {
    throw Object.assign(new Error(`konflikt fuer ${CONTROL}`), { statusCode: 409 });
  });
  app.post(PROBE_SQLSTATE_ROUTE, async () => {
    throw Object.assign(new Error(`deadlock bei ${CONTROL}`), { code: '40P01' });
  });
  return app;
}

function crash(app: ReturnType<typeof buildApp>) {
  return app.inject({
    method: 'POST',
    url: `${PROBE_ROUTE}?phone=${encodeURIComponent(CONTROL)}&q=${encodeURIComponent(CONTROL)}`,
    payload: { contact_phone: CONTROL, note: CONTROL },
  });
}

describe('error handler reports unexpected errors', () => {
  it('answers 500 unchanged and hands exactly one server.unexpected report with the route pattern to the reporter', async () => {
    const fake = fakeReporter();
    const app = appWithProbes({
      deps: fixedDeps(),
      errorReporter: () => fake.reporter,
      appVersion: { current: CURRENT_VERSION },
    });
    try {
      const res = await crash(app);
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(1);
    const [report] = fake.reports;
    expect(ErrorReportSchema.safeParse(report).success).toBe(true);
    expect(report).toEqual({
      report_id: expect.any(String),
      source: 'server',
      kind: 'server.unexpected',
      error_type: 'ProbeFailure',
      route: PROBE_ROUTE,
      version: CURRENT_VERSION,
      at: FIXED_NOW.toISOString(),
    });
  });

  it('puts no message, stack, error field, query or body value into the report or the report log lines', async () => {
    const fake = fakeReporter();
    const lines: string[] = [];
    const app = appWithProbes({
      deps: fixedDeps(),
      log: collectingLog(lines),
      errorReporter: () => fake.reporter,
      appVersion: { current: CURRENT_VERSION },
    });
    try {
      expect((await crash(app)).statusCode).toBe(500);
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(1);
    expect(JSON.stringify(fake.reports)).not.toContain(CONTROL);
    // Ein `code`, der kein SQLSTATE ist, geht nicht als Fehlercode hinaus.
    expect(fake.reports[0]).not.toHaveProperty('error_code');
    expect(reportLines(lines).join('\n')).not.toContain(CONTROL);
    // Die bisherige Zeile des Fehler-Handlers bleibt bestehen.
    expect(lines.some((line) => line.includes('request failed'))).toBe(true);
  });

  it('without a reporter option writes the report as a log line of the app logger, without the control value', async () => {
    const lines: string[] = [];
    const app = appWithProbes({
      deps: fixedDeps(),
      log: collectingLog(lines),
      appVersion: { current: CURRENT_VERSION },
    });
    try {
      expect((await crash(app)).statusCode).toBe(500);
    } finally {
      await app.close();
    }

    const entries = eventEntries(lines, 'error_report');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: 'server',
      kind: 'server.unexpected',
      error_type: 'ProbeFailure',
      route: PROBE_ROUTE,
      version: CURRENT_VERSION,
    });
    expect(reportLines(lines).join('\n')).not.toContain(CONTROL);
  });

  it('keeps a SQLSTATE as error code', async () => {
    const fake = fakeReporter();
    const app = appWithProbes({ deps: fixedDeps(), errorReporter: () => fake.reporter });
    try {
      const res = await app.inject({ method: 'POST', url: PROBE_SQLSTATE_ROUTE, payload: {} });
      expect(res.statusCode).toBe(500);
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0]).toMatchObject({
      kind: 'server.unexpected',
      route: PROBE_SQLSTATE_ROUTE,
      error_code: '40P01',
    });
    expect(JSON.stringify(fake.reports)).not.toContain(CONTROL);
  });

  it('a reporter that throws does not change status or body of the answer', async () => {
    const throwing: ErrorReporter = {
      report() {
        throw new Error(`reporter kaputt ${CONTROL}`);
      },
    };
    const reference = fakeReporter();
    const brokenApp = appWithProbes({ deps: fixedDeps(), errorReporter: () => throwing });
    const workingApp = appWithProbes({
      deps: fixedDeps(),
      errorReporter: () => reference.reporter,
    });
    try {
      const broken = await crash(brokenApp);
      const working = await crash(workingApp);
      expect(broken.statusCode).toBe(500);
      expect(broken.statusCode).toBe(working.statusCode);
      expect(broken.body).toBe(working.body);
      expect(broken.json()).toEqual({ error: 'internal_error' });
    } finally {
      await brokenApp.close();
      await workingApp.close();
    }
    // Gegenprobe: der funktionierende Reporter hat die Meldung bekommen.
    expect(reference.reports).toHaveLength(1);
  });
});

describe('error handler never reports a 4xx', () => {
  it('reports nothing for 400, 401, 404, 409, 413 and 429', async () => {
    const fake = fakeReporter();
    const lines: string[] = [];
    const app = appWithProbes({
      deps: fixedDeps(),
      log: collectingLog(lines),
      errorReporter: () => fake.reporter,
      signInIpThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100 },
    });
    try {
      // 400: kaputtes JSON scheitert an Fastifys Body-Pruefung, vor der werfenden Route.
      const malformed = await app.inject({
        method: 'POST',
        url: PROBE_ROUTE,
        headers: { 'content-type': 'application/json' },
        payload: `{"note": "${CONTROL}"`,
      });
      expect(malformed.statusCode).toBe(400);

      // 400: Body-Pruefung einer Route mit Zod-Schema (strikt, fremdes Feld). Verbraucht zugleich das
      // einzige Budget der Anmelde-Drossel je Quell-IP.
      const invalid = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { unexpected: CONTROL },
      });
      expect(invalid.statusCode).toBe(400);

      // 429: das Budget je Quell-IP ist verbraucht.
      const limited = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: {},
      });
      expect(limited.statusCode).toBe(429);

      // 401: ohne Sitzung.
      const unauthorized = await app.inject({ method: 'POST', url: '/api/orders', payload: {} });
      expect(unauthorized.statusCode).toBe(401);

      // 404: unbekannte Route.
      const unknown = await app.inject({
        method: 'GET',
        url: `/api/gibt-es-nicht/${encodeURIComponent(CONTROL)}`,
      });
      expect(unknown.statusCode).toBe(404);

      // 409: ein Client-Fehler, den eine Route wirft.
      const conflict = await app.inject({ method: 'POST', url: PROBE_CONFLICT_ROUTE, payload: {} });
      expect(conflict.statusCode).toBe(409);

      // 413: Body ueber der allgemeinen Grenze.
      const tooLarge = await app.inject({
        method: 'POST',
        url: PROBE_ROUTE,
        payload: { note: 'x'.repeat(1_100_000) },
      });
      expect(tooLarge.statusCode).toBe(413);

      // Gegenprobe in derselben App: der 500er-Weg meldet.
      expect((await crash(app)).statusCode).toBe(500);
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0]).toMatchObject({ kind: 'server.unexpected', route: PROBE_ROUTE });
  });
});

describe('report point on the app', () => {
  it('is available as app.errorReport and reports through the configured reporter', async () => {
    const fake = fakeReporter();
    const app = buildApp({ deps: fixedDeps(), errorReporter: () => fake.reporter });
    try {
      await app.ready();
      expect(app.errorReport).toBeDefined();
      app.errorReport.server('server.unexpected', new Error(`ausserhalb ${CONTROL}`));
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0]).toMatchObject({
      source: 'server',
      kind: 'server.unexpected',
      error_type: 'Error',
      // Ohne Anfrage gibt es keine Route.
      route: 'none',
      // Ohne Angabe gilt die Fassung `dev`.
      version: 'dev',
    });
    expect(JSON.stringify(fake.reports)).not.toContain(CONTROL);
  });

  it('an unknown route pattern becomes unmatched, never the given value', async () => {
    const fake = fakeReporter();
    const app = buildApp({ deps: fixedDeps(), errorReporter: () => fake.reporter });
    try {
      await app.ready();
      expect(app.errorReport).toBeDefined();
      app.errorReport.server('server.unexpected', new Error('x'), {
        route: `/api/orders/${CONTROL} ?phone=${CONTROL}`,
      });
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0]).toMatchObject({ route: 'unmatched' });
    expect(JSON.stringify(fake.reports)).not.toContain(CONTROL);
  });
});

describe('route patterns the tablet may report', () => {
  it('every pattern in CLIENT_API_ROUTES is a registered GET or POST route of the server', async () => {
    const app = buildApp({ deps: fixedDeps() });
    try {
      await app.ready();
      const missing = CLIENT_API_ROUTES.filter(
        (url) => !app.hasRoute({ method: 'GET', url }) && !app.hasRoute({ method: 'POST', url }),
      );
      expect(missing).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('the endpoint for tablet error reports is registered as POST', async () => {
    const app = buildApp({ deps: fixedDeps() });
    try {
      await app.ready();
      expect(app.hasRoute({ method: 'POST', url: '/api/client-errors' })).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe('report reporter lifecycle', () => {
  it('flushes due messages before waiting for running sends when the app closes', async () => {
    const calls: string[] = [];
    const app = buildApp({
      deps: fixedDeps(),
      errorReporter: () => ({
        report: () => undefined,
        flush: () => void calls.push('flush'),
        idle: () => {
          calls.push('idle');
          return Promise.resolve();
        },
      }),
    });
    await app.ready();
    await app.close();

    expect(calls).toEqual(['flush', 'idle']);
  });

  it('leaves the end to a reporter that can close itself', async () => {
    const calls: string[] = [];
    const app = buildApp({
      deps: fixedDeps(),
      errorReporter: () => ({
        report: () => undefined,
        flush: () => void calls.push('flush'),
        close: () => {
          calls.push('close');
          return Promise.resolve();
        },
      }),
    });
    await app.ready();
    await app.close();

    expect(calls).toEqual(['close']);
  });
});
