import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ErrorReportSchema,
  type ClientErrorReport,
  type ErrorReport,
  type ErrorReporter,
} from '@fluvo/schemas';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { KeyedThrottleConfig } from '../src/throttle.js';
import {
  seedSignedInSession,
  unknownSessionCookie,
  type SessionFixture,
} from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';

// Endpunkt der Tablet-App fuer Fehlermeldungen (ADR 0060 Abschnitte 3, 4 und 9): nur mit angemeldetem
// Geraet, Herkunftspruefung, strikte Eingangsform ohne Freitext, Groessengrenze, eigene Drossel, die
// Meldungen zaehlt, und eine Antwort ohne Inhalt. Tenant und Geraet kommen allein aus der Anmeldung. Was
// abgewiesen wird, erreicht den Reporter nie. Der Reporter ist ein Testdoppel an der Anschlussstelle; die
// Sitzungen liegen in der echten Datenbank.

const URL = '/api/client-errors';
const FIXED_NOW = new Date('2026-11-16T09:30:00.000Z');
const WINDOW_MS = 60_000;
const CURRENT_VERSION = 'test-build-7';
const PREVIOUS_VERSION = 'test-build-6';
const BODY_LIMIT_BYTES = 4096;
const FOREIGN_ORIGIN = 'https://angreifer.erfunden';
// Erfundene Werte, die nie in Meldung, Logzeile oder Antwort stehen duerfen.
const FAKE_VERSION = 'Erika-Beispiel';
const FAKE_ERROR_TYPE = 'Erika_Beispiel_Fehler';
const FAKE_TEXT = 'Erika Beispiel, +49 30 23125 042 (erfunden)';
const REPORTED_ORDER_ID = '0e0e0e0e-0000-4000-8000-0000000000d1';

// Grosszuegige Drossel fuer Tests, die nicht die Drossel pruefen.
const ROOMY_THROTTLE: KeyedThrottleConfig = {
  limit: 1_000,
  tenantLimit: 1_000,
  windowMs: WINDOW_MS,
  maxKeys: 1_000,
  globalLimit: 10_000,
};

const SCHEMA_MISMATCH: ClientErrorReport = {
  kind: 'client.schema_mismatch',
  error_type: 'ZodError',
  route: '/api/orders/:id',
  version: CURRENT_VERSION,
  order_id: REPORTED_ORDER_ID,
  count: 3,
};

const RENDER_ERROR: ClientErrorReport = {
  kind: 'client.unexpected',
  error_type: 'TypeError',
  route: 'app',
  version: PREVIOUS_VERSION,
  count: 1,
};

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

function reportEntries(lines: readonly string[]): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) continue;
    if (Reflect.get(parsed, 'event') !== 'error_report') continue;
    entries.push(Object.fromEntries(Object.entries(parsed)));
  }
  return entries;
}

type App = ReturnType<typeof buildApp>;

function appWith(
  fake: FakeReporter,
  options: Partial<BuildAppOptions> = {},
): { readonly app: App; advance(ms: number): void } {
  const clock = movableClock(FIXED_NOW);
  const app = buildApp({
    deps: clock.deps,
    errorReporter: () => fake.reporter,
    appVersion: { current: CURRENT_VERSION, previous: PREVIOUS_VERSION },
    clientErrorThrottle: ROOMY_THROTTLE,
    ...options,
  });
  return { app, advance: (ms) => clock.advance(ms) };
}

function send(
  app: App,
  session: SessionFixture | undefined,
  payload: unknown,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url: URL,
    headers: {
      ...(session === undefined ? {} : { cookie: session.cookie }),
      'content-type': 'application/json',
      ...headers,
    },
    payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

function batchOf(count: number): { reports: ClientErrorReport[] } {
  return { reports: Array.from({ length: count }, () => RENDER_ERROR) };
}

describe('POST /api/client-errors', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function signedIn(tenant?: SessionFixture['tenant']): Promise<SessionFixture> {
    return seedSignedInSession(migrator, {
      role: 'annahme',
      now: FIXED_NOW,
      ...(tenant === undefined ? {} : { tenant }),
    });
  }

  it('answers 204 without content and reports each entry with tenant and device from the session', async () => {
    const session = await signedIn();
    const fake = fakeReporter();
    const { app } = appWith(fake);
    try {
      const res = await send(app, session, { reports: [SCHEMA_MISMATCH, RENDER_ERROR] });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(2);
    for (const report of fake.reports) {
      expect(ErrorReportSchema.safeParse(report).success).toBe(true);
    }
    expect(fake.reports[0]).toEqual({
      report_id: expect.any(String),
      source: 'client',
      kind: 'client.schema_mismatch',
      error_type: 'ZodError',
      route: '/api/orders/:id',
      version: CURRENT_VERSION,
      at: FIXED_NOW.toISOString(),
      tenant_id: session.tenantId,
      device_id: session.deviceId,
      // Die Bestell-ID des Geraets ist nur auf Form geprueft und steht deshalb nie als `order_id`.
      reported_order_id: REPORTED_ORDER_ID,
      device_count: 3,
    });
    expect(fake.reports[1]).toEqual({
      report_id: expect.any(String),
      source: 'client',
      kind: 'client.unexpected',
      error_type: 'TypeError',
      route: 'app',
      // Die vorige Fassung des Servers gilt ebenfalls als bekannt.
      version: PREVIOUS_VERSION,
      at: FIXED_NOW.toISOString(),
      tenant_id: session.tenantId,
      device_id: session.deviceId,
      device_count: 1,
    });
  });

  it('rejects a request without a valid session with 401 and reports nothing', async () => {
    const session = await signedIn();
    const fake = fakeReporter();
    const { app } = appWith(fake);
    try {
      const missing = await send(app, undefined, { reports: [RENDER_ERROR] });
      expect(missing.statusCode).toBe(401);
      const unknown = await send(
        app,
        undefined,
        { reports: [RENDER_ERROR] },
        {
          cookie: unknownSessionCookie(),
        },
      );
      expect(unknown.statusCode).toBe(401);
      expect(fake.reports).toEqual([]);

      // Gegenprobe: mit Sitzung geht dieselbe Meldung durch.
      expect((await send(app, session, { reports: [RENDER_ERROR] })).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(fake.reports).toHaveLength(1);
  });

  it('rejects a foreign Origin with 403 and reports nothing', async () => {
    const session = await signedIn();
    const fake = fakeReporter();
    const { app } = appWith(fake);
    try {
      const foreign = await send(
        app,
        session,
        { reports: [RENDER_ERROR] },
        {
          origin: FOREIGN_ORIGIN,
        },
      );
      expect(foreign.statusCode).toBe(403);
      expect(fake.reports).toEqual([]);

      // Gegenprobe: ohne Fremdherkunft geht dieselbe Meldung durch.
      expect((await send(app, session, { reports: [RENDER_ERROR] })).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(fake.reports).toHaveLength(1);
  });

  const INVALID_BODIES: ReadonlyArray<{ readonly name: string; readonly body: unknown }> = [
    { name: 'unknown top-level field', body: { reports: [RENDER_ERROR], note: FAKE_TEXT } },
    { name: 'field message', body: { reports: [{ ...RENDER_ERROR, message: FAKE_TEXT }] } },
    { name: 'field stack', body: { reports: [{ ...RENDER_ERROR, stack: FAKE_TEXT }] } },
    { name: 'field source', body: { reports: [{ ...RENDER_ERROR, source: 'server' }] } },
    {
      name: 'field device_id',
      body: { reports: [{ ...RENDER_ERROR, device_id: REPORTED_ORDER_ID }] },
    },
    {
      name: 'free text error type',
      body: { reports: [{ ...RENDER_ERROR, error_type: FAKE_TEXT }] },
    },
    { name: 'free text route', body: { reports: [{ ...RENDER_ERROR, route: FAKE_TEXT }] } },
    {
      name: 'real address instead of a route pattern',
      body: { reports: [{ ...RENDER_ERROR, route: `/api/orders/${REPORTED_ORDER_ID}` }] },
    },
    { name: 'server kind', body: { reports: [{ ...RENDER_ERROR, kind: 'server.unexpected' }] } },
    { name: 'free text version', body: { reports: [{ ...RENDER_ERROR, version: FAKE_TEXT }] } },
    {
      name: 'order id that is no UUID',
      body: { reports: [{ ...RENDER_ERROR, order_id: FAKE_TEXT }] },
    },
    { name: 'more than five reports', body: batchOf(6) },
    { name: 'no report', body: { reports: [] } },
    { name: 'count zero', body: { reports: [{ ...RENDER_ERROR, count: 0 }] } },
    { name: 'count above the cap', body: { reports: [{ ...RENDER_ERROR, count: 1_001 }] } },
    { name: 'count not an integer', body: { reports: [{ ...RENDER_ERROR, count: 1.5 }] } },
    { name: 'a bare report without batch', body: RENDER_ERROR },
  ];

  for (const { name, body } of INVALID_BODIES) {
    it(`rejects ${name} with 400 and reports nothing`, async () => {
      const session = await signedIn();
      const fake = fakeReporter();
      const lines: string[] = [];
      const { app } = appWith(fake, { log: collectingLog(lines) });
      try {
        const res = await send(app, session, body);
        expect(res.statusCode).toBe(400);
        expect(res.body).not.toContain('Erika');
        expect(fake.reports).toEqual([]);

        // Gegenprobe: eine gueltige Meldung geht in derselben App durch.
        expect((await send(app, session, { reports: [RENDER_ERROR] })).statusCode).toBe(204);
      } finally {
        await app.close();
      }
      expect(fake.reports).toHaveLength(1);
      expect(lines.join('\n')).not.toContain('Erika');
    });
  }

  it('accepts a body of 4096 bytes and rejects one byte more with 413, reporting nothing for it', async () => {
    const session = await signedIn();
    const fake = fakeReporter();
    const { app } = appWith(fake);
    // Mit Leerzeichen aufgefuelltes, sonst gueltiges JSON: nur die Groesse unterscheidet die beiden.
    const json = JSON.stringify({ reports: [RENDER_ERROR] });
    const atLimit = json + ' '.repeat(BODY_LIMIT_BYTES - Buffer.byteLength(json));
    const overLimit = `${atLimit} `;
    expect(Buffer.byteLength(atLimit)).toBe(BODY_LIMIT_BYTES);
    try {
      const tooLarge = await send(app, session, overLimit);
      expect(tooLarge.statusCode).toBe(413);
      expect(fake.reports).toEqual([]);

      expect((await send(app, session, atLimit)).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(fake.reports).toHaveLength(1);
  });

  it('a forged but well-formed version becomes unknown in the report and the log line', async () => {
    const session = await signedIn();
    const forged: ClientErrorReport = { ...RENDER_ERROR, version: FAKE_VERSION };

    const fake = fakeReporter();
    const { app } = appWith(fake);
    const lines: string[] = [];
    // Ohne eigenen Reporter schreibt die App die Meldung als Logzeile.
    const logged = buildApp({
      deps: movableClock(FIXED_NOW).deps,
      log: collectingLog(lines),
      appVersion: { current: CURRENT_VERSION, previous: PREVIOUS_VERSION },
      clientErrorThrottle: ROOMY_THROTTLE,
    });
    try {
      const res = await send(app, session, { reports: [forged] });
      expect(res.statusCode).toBe(204);
      expect((await send(logged, session, { reports: [forged] })).statusCode).toBe(204);
    } finally {
      await app.close();
      await logged.close();
    }

    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0]).toMatchObject({ version: 'unknown' });
    expect(JSON.stringify(fake.reports)).not.toContain(FAKE_VERSION);

    const entries = reportEntries(lines);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ source: 'client', version: 'unknown' });
    expect(lines.join('\n')).not.toContain(FAKE_VERSION);
  });

  it('a forged error type is rejected with 400 and appears nowhere', async () => {
    const session = await signedIn();
    const fake = fakeReporter();
    const lines: string[] = [];
    const { app } = appWith(fake, { log: collectingLog(lines) });
    try {
      const res = await send(app, session, {
        reports: [{ ...RENDER_ERROR, error_type: FAKE_ERROR_TYPE }],
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(FAKE_ERROR_TYPE);

      // Gegenprobe: mit einem Fehlertyp aus der Liste geht die Meldung durch.
      expect((await send(app, session, { reports: [RENDER_ERROR] })).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(fake.reports).toHaveLength(1);
    expect(JSON.stringify(fake.reports)).not.toContain(FAKE_ERROR_TYPE);
    expect(lines.join('\n')).not.toContain(FAKE_ERROR_TYPE);
  });

  describe('throttle counts reports, not requests', () => {
    it('lets one request with five reports through at limit 5 and answers the next single report with 429 and Retry-After', async () => {
      const session = await signedIn();
      const fake = fakeReporter();
      const { app, advance } = appWith(fake, {
        clientErrorThrottle: {
          limit: 5,
          tenantLimit: 1_000,
          windowMs: WINDOW_MS,
          maxKeys: 100,
          globalLimit: 1_000,
        },
      });
      try {
        expect((await send(app, session, batchOf(5))).statusCode).toBe(204);

        const limited = await send(app, session, batchOf(1));
        expect(limited.statusCode).toBe(429);
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(fake.reports).toHaveLength(5);

        // Nach Ablauf des Fensters geht es wieder.
        advance(WINDOW_MS);
        expect((await send(app, session, batchOf(1))).statusCode).toBe(204);
      } finally {
        await app.close();
      }
      expect(fake.reports).toHaveLength(6);
    });

    it('counts before the body check: an invalid request uses up budget', async () => {
      const session = await signedIn();
      const fake = fakeReporter();
      const { app } = appWith(fake, {
        clientErrorThrottle: {
          limit: 1,
          tenantLimit: 1_000,
          windowMs: WINDOW_MS,
          maxKeys: 100,
          globalLimit: 1_000,
        },
      });
      try {
        const invalid = await send(app, session, { reports: [RENDER_ERROR], note: FAKE_TEXT });
        expect(invalid.statusCode).toBe(400);
        expect((await send(app, session, batchOf(1))).statusCode).toBe(429);
      } finally {
        await app.close();
      }
      expect(fake.reports).toEqual([]);
    });

    it('caps a tenant by reports across its devices and leaves other devices of other tenants alone', async () => {
      const first = await signedIn();
      const second = await signedIn(first.tenant);
      const other = await signedIn();
      const fake = fakeReporter();
      const { app } = appWith(fake, {
        clientErrorThrottle: {
          limit: 100,
          tenantLimit: 6,
          windowMs: WINDOW_MS,
          maxKeys: 100,
          globalLimit: 1_000,
        },
      });
      try {
        expect((await send(app, first, batchOf(5))).statusCode).toBe(204);
        expect((await send(app, second, batchOf(1))).statusCode).toBe(204);
        expect((await send(app, second, batchOf(1))).statusCode).toBe(429);
        expect((await send(app, other, batchOf(5))).statusCode).toBe(204);
      } finally {
        await app.close();
      }
      expect(fake.reports).toHaveLength(11);
    });

    it('caps all devices together by reports at the global limit', async () => {
      const first = await signedIn();
      const other = await signedIn();
      const fake = fakeReporter();
      const { app } = appWith(fake, {
        clientErrorThrottle: {
          limit: 100,
          tenantLimit: 100,
          windowMs: WINDOW_MS,
          maxKeys: 100,
          globalLimit: 3,
        },
      });
      try {
        expect((await send(app, first, batchOf(3))).statusCode).toBe(204);
        expect((await send(app, other, batchOf(1))).statusCode).toBe(429);
      } finally {
        await app.close();
      }
      expect(fake.reports).toHaveLength(3);
    });
  });

  it('two tenants: each report carries tenant and device of its own session; a sent tenant_id is rejected', async () => {
    const tenantA = await signedIn();
    const tenantB = await signedIn();
    expect(tenantA.tenantId).not.toBe(tenantB.tenantId);
    const fake = fakeReporter();
    const { app } = appWith(fake);
    try {
      expect((await send(app, tenantA, { reports: [RENDER_ERROR] })).statusCode).toBe(204);
      expect((await send(app, tenantB, { reports: [SCHEMA_MISMATCH] })).statusCode).toBe(204);

      // Eine mitgeschickte Tenant-ID des anderen Restaurants — in der Meldung oder daneben — wird abgewiesen.
      const inReport = await send(app, tenantA, {
        reports: [{ ...RENDER_ERROR, tenant_id: tenantB.tenantId }],
      });
      expect(inReport.statusCode).toBe(400);
      const besideReports = await send(app, tenantA, {
        reports: [RENDER_ERROR],
        tenant_id: tenantB.tenantId,
      });
      expect(besideReports.statusCode).toBe(400);
    } finally {
      await app.close();
    }

    expect(fake.reports).toHaveLength(2);
    expect(fake.reports[0]).toMatchObject({
      kind: RENDER_ERROR.kind,
      tenant_id: tenantA.tenantId,
      device_id: tenantA.deviceId,
    });
    expect(fake.reports[1]).toMatchObject({
      kind: SCHEMA_MISMATCH.kind,
      tenant_id: tenantB.tenantId,
      device_id: tenantB.deviceId,
    });
    // Die Meldung von A traegt nichts von B.
    const reportOfA = JSON.stringify(fake.reports[0]);
    expect(reportOfA).not.toContain(tenantB.tenantId);
    expect(reportOfA).not.toContain(tenantB.deviceId);
  });
});
