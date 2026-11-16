import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { ErrorReportSchema, type ErrorReport, type ErrorReporter } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Fehler-Meldeweg mit echter Anmeldung (ADR 0060 Abschnitte 2 und 3): Ein unerwarteter Fehler hinter einer
// Sitzung traegt Tenant und Geraet aus der Anmeldung; eine Bestellroute uebernimmt die Bestell-ID aus dem Pfad
// nur, wenn sie eine UUID ist. Ein Fehler einer ruhenden Datenbank-Verbindung wird als
// `server.db_idle_connection` gemeldet, mit Fehlertyp und SQLSTATE, ohne Fehlertext.

const FIXED_NOW = new Date('2026-11-16T09:30:00.000Z');
const ORDER_ROUTE = '/api/orders/:id/time';
// Erfundener Kontrollwert: steht fuer Personendaten im Fehlertext; ohne Hex-Ziffernfolge im Pfadsegment.
const CONTROL = 'Kontrollwert-Erika-Beispiel-erfunden';
const PATH_SEGMENT = 'kontrollwert-pfad-erika';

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

function reportLines(lines: readonly string[]): string[] {
  return lines.filter((line) => {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) return false;
    const event: unknown = Reflect.get(parsed, 'event');
    return typeof event === 'string' && event.startsWith('error_report');
  });
}

// Uhr, deren ZWEITER Aufruf wirft, alle anderen nicht: Den ersten macht die Sitzungspruefung
// (`requireSession`), den zweiten die Route `GET /orders/:id/time` selbst. So endet die Anfrage hinter einer
// gueltigen Sitzung mit einem unerwarteten Fehler, und ein spaeterer Blick auf die Uhr (etwa der Zeitpunkt
// der Meldung) bekommt wieder eine Zeit.
function clockFailingOnSecondCall(): ApiDeps {
  let calls = 0;
  return {
    now: () => {
      calls += 1;
      if (calls === 2) throw new Error(`uhr kaputt bei ${CONTROL}`);
      return FIXED_NOW;
    },
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

describe('error report of a failing request behind a session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function failingTimeRequest(
    session: SessionFixture,
    id: string,
  ): Promise<{ readonly reports: ErrorReport[]; readonly lines: string[] }> {
    const fake = fakeReporter();
    const lines: string[] = [];
    const app = buildApp({
      deps: clockFailingOnSecondCall(),
      log: collectingLog(lines),
      errorReporter: () => fake.reporter,
    });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${id}/time`,
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
    } finally {
      await app.close();
    }
    return { reports: fake.reports, lines };
  }

  it('carries the tenant from the session and the order id from the path when it is a UUID, never the device', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const orderId = randomUUID();

    const { reports, lines } = await failingTimeRequest(session, orderId);

    expect(reports).toHaveLength(1);
    expect(ErrorReportSchema.safeParse(reports[0]).success).toBe(true);
    expect(reports[0]).toMatchObject({
      source: 'server',
      kind: 'server.unexpected',
      route: ORDER_ROUTE,
      tenant_id: session.tenantId,
      order_id: orderId,
    });
    expect(reports[0]).not.toHaveProperty('device_id');
    expect(lines.join(' ')).not.toContain(session.deviceId);
    // Nie die Person oder die Sitzung, nie der Fehlertext.
    const text = JSON.stringify(reports);
    expect(text).not.toContain(session.userId);
    expect(text).not.toContain(session.sessionToken);
    expect(text).not.toContain(CONTROL);
    expect(reportLines(lines).join('\n')).not.toContain(CONTROL);
  });

  it('leaves out an order id from the path that is no UUID', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });

    const { reports, lines } = await failingTimeRequest(session, PATH_SEGMENT);

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      kind: 'server.unexpected',
      route: ORDER_ROUTE,
      tenant_id: session.tenantId,
    });
    expect(reports[0]).not.toHaveProperty('order_id');
    expect(JSON.stringify(reports)).not.toContain(PATH_SEGMENT);
    expect(reportLines(lines).join('\n')).not.toContain(PATH_SEGMENT);
  });

  it('reports the loss of an idle database connection with error type and SQLSTATE only', async () => {
    const tenant = await seedTenant(migrator);
    const fake = fakeReporter();
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines), errorReporter: () => fake.reporter });
    try {
      await app.ready();
      const rows = await withTenant(tenant.id, (tx) =>
        tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`),
      );
      const other = await connectApp();
      try {
        await other.query('select pg_terminate_backend($1)', [rows.rows[0]?.pid]);
      } finally {
        await closeQuietly(other);
      }

      await vi.waitFor(() => {
        expect(fake.reports.length).toBeGreaterThan(0);
      });
    } finally {
      await app.close();
    }

    const poolLine = lines.find((line) => line.includes('db_pool_idle_error'));
    expect(poolLine).toBeDefined();

    expect(fake.reports).toHaveLength(1);
    expect(ErrorReportSchema.safeParse(fake.reports[0]).success).toBe(true);
    expect(fake.reports[0]).toMatchObject({
      source: 'server',
      kind: 'server.db_idle_connection',
      error_code: '57P01',
      route: 'none',
    });
    // Der Klassenname aus dem Eintrag des Pools; in der Logzeile schwaerzt der Logger das Feld `name`, sie
    // taugt deshalb nicht als Vergleich.
    expect(fake.reports[0]?.error_type).not.toBe('unknown');
    expect(fake.reports[0]?.error_type).not.toBe('[redacted]');
    expect(JSON.stringify(fake.reports)).not.toContain('terminating connection');
  });
});
