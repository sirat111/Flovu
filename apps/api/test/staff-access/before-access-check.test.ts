import { fastify, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS,
  guardBeforeAccessCheck,
} from '../../src/staff-access/before-access-check.js';
import { ACCOUNT, FAILURE_TEXT, RESTAURANT_A, START } from './ending-support.js';
import {
  accessCookieOf,
  enter,
  issueTicket,
  lapseHarness,
  linesWith,
  probe,
  redeem,
  signInOperator,
  type BeforeAccessCheckFactory,
  type LapseHarness,
  type ReportedProblem,
} from '../operator/operator-session-lapse-support.js';

// Vor jeder Pruefung eines Zugriffs (Einloesen, Anfrage im Zugriff) laeuft ein hereingereichter Schritt, der die
// abgelaufenen Betreiber-Sitzungen aufraeumt (ADR 0075 Punkt 2). Er darf nie in die Anfrage werfen: Ein Wurf steht als
// feste Logzeile und Meldung da, und die Anfrage laeuft mit der gewohnten Pruefung weiter. Kein Konto, kein Ticket,
// kein Sitzungswert und kein Text des Fehlers in Log oder Meldung.

class InventedSweepOutage extends Error {
  override readonly name = 'InventedSweepOutage';
}

const FAILED_EVENT = 'staff_access.before_access_check_failed';

const EXPECTED_REPORT: ReportedProblem = {
  kind: 'server.customer_access_sweep_failed',
  context: { route: 'none', errorType: 'before_access_check_failed' },
};

const opened: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
});

const throwingStep: BeforeAccessCheckFactory = ({ log, report }) =>
  guardBeforeAccessCheck({
    step: () => {
      throw new InventedSweepOutage(FAILURE_TEXT);
    },
    log,
    report,
  });

async function throwingHarness(): Promise<LapseHarness> {
  const h = await lapseHarness(throwingStep);
  opened.push(h.app);
  return h;
}

class InventedLogOutage extends Error {
  override readonly name = 'InventedLogOutage';
}

// Derselbe Logger, nur dass jede Zeile auf Fehler-Stufe wirft, wie bei einem gestoerten Ausgabeziel.
function throwingAtError(log: FastifyBaseLogger): FastifyBaseLogger {
  return new Proxy(log, {
    get: (target, property, receiver): unknown =>
      property === 'error'
        ? () => {
            throw new InventedLogOutage(FAILURE_TEXT);
          }
        : Reflect.get(target, property, receiver),
  });
}

function expectNothingSecretIn(h: LapseHarness, secrets: readonly string[]): void {
  const text = h.logLines.join('\n') + JSON.stringify(h.reports);
  for (const secret of [...secrets, ACCOUNT, FAILURE_TEXT]) {
    expect(text, `enthaelt ${secret}`).not.toContain(secret);
  }
}

describe('the guarded step before an access check', () => {
  it('hands the time on to the step', () => {
    const logger = fastify();
    opened.push(logger);
    const seen: Date[] = [];
    const check = guardBeforeAccessCheck({
      step: (now) => void seen.push(now),
      log: logger.log,
      report: { server: () => undefined },
    });
    check(START);
    expect(seen).toEqual([START]);
  });

  it('never throws, and logs and reports a failing step without its text', () => {
    const lines: string[] = [];
    const reports: ReportedProblem[] = [];
    const logger = fastify({
      logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    opened.push(logger);
    const check = guardBeforeAccessCheck({
      step: () => {
        throw new InventedSweepOutage(FAILURE_TEXT);
      },
      log: logger.log,
      report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
    });

    expect(() => check(START)).not.toThrow();

    const failed = lines.filter((line) => line.includes(`"event":"${FAILED_EVENT}"`));
    expect(failed).toHaveLength(1);
    expect(JSON.parse(failed[0] ?? 'null')).toMatchObject({
      level: 50,
      error_class: 'InventedSweepOutage',
    });
    expect(reports).toEqual([EXPECTED_REPORT]);
    expect(lines.join('\n') + JSON.stringify(reports)).not.toContain(FAILURE_TEXT);
  });

  it('never throws even when its log line throws, and still reports', () => {
    const logger = fastify();
    opened.push(logger);
    const reports: ReportedProblem[] = [];
    const check = guardBeforeAccessCheck({
      step: () => {
        throw new InventedSweepOutage(FAILURE_TEXT);
      },
      log: throwingAtError(logger.log),
      report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
    });

    expect(() => check(START)).not.toThrow();
    expect(reports).toEqual([EXPECTED_REPORT]);
  });
});

describe('a step before an access check that fails over and over', () => {
  it('writes one log line per window, the next naming how many it held back', () => {
    const lines: string[] = [];
    const reports: ReportedProblem[] = [];
    const logger = fastify({
      logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    opened.push(logger);
    const check = guardBeforeAccessCheck({
      step: () => {
        throw new InventedSweepOutage(FAILURE_TEXT);
      },
      log: logger.log,
      report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
    });
    const later = new Date(START.getTime() + BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS - 1);

    check(START);
    check(START);
    check(later);

    const failed = (): unknown[] =>
      lines
        .filter((line) => line.includes(`"event":"${FAILED_EVENT}"`))
        .map((line): unknown => JSON.parse(line));
    expect(failed()).toEqual([
      expect.objectContaining({
        level: 50,
        error_class: 'InventedSweepOutage',
        suppressed_count: 0,
      }),
    ]);
    expect(reports).toEqual([EXPECTED_REPORT]);

    check(new Date(START.getTime() + BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS));

    expect(failed()).toEqual([
      expect.objectContaining({ suppressed_count: 0 }),
      expect.objectContaining({
        level: 50,
        error_class: 'InventedSweepOutage',
        suppressed_count: 2,
      }),
    ]);
    expect(reports).toEqual([EXPECTED_REPORT, EXPECTED_REPORT]);
    expect(lines.join('\n') + JSON.stringify(reports)).not.toContain(FAILURE_TEXT);
  });
});

describe('a failing step before an access check', () => {
  it('lets a usable ticket be redeemed as usual, with a log line and a report', async () => {
    const h = await throwingHarness();
    signInOperator(h);
    const ticket = issueTicket(h);

    const res = await redeem(h, ticket);

    expect(res.statusCode).toBe(303);
    const session = accessCookieOf(res);
    expect(session).toBeDefined();
    expect(linesWith(h, FAILED_EVENT)).toHaveLength(1);
    expect(h.reports).toEqual([EXPECTED_REPORT]);
    expectNothingSecretIn(h, [ticket, session ?? '']);
  });

  it('lets a redeem open its access when it fails after the start and its log line throws', async () => {
    let calls = 0;
    const h = await lapseHarness(({ log, report }) =>
      guardBeforeAccessCheck({
        // Der erste Schritt laeuft vor dem Vormerken, der zweite nach dem geschriebenen Beginn.
        step: () => {
          calls += 1;
          if (calls === 2) throw new InventedSweepOutage(FAILURE_TEXT);
        },
        log: throwingAtError(log),
        report,
      }),
    );
    opened.push(h.app);
    signInOperator(h);
    const ticket = issueTicket(h);

    const res = await redeem(h, ticket);

    expect(calls).toBe(2);
    expect(res.statusCode).toBe(303);
    const session = accessCookieOf(res);
    expect(session).toBeDefined();
    expect(h.store.openSessions(h.clock.deps.now()).map((open) => open.access.tenantId)).toEqual([
      RESTAURANT_A,
    ]);
    expect(h.store.storedKeys()).toHaveLength(1);
    expect(h.reports).toEqual([EXPECTED_REPORT]);
    expectNothingSecretIn(h, [ticket, session ?? '']);
  });

  it('lets a request in a running access be answered as usual, with a log line', async () => {
    const h = await throwingHarness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    // Die Logzeile steht einmal je Fenster; die Anfrage im naechsten Fenster schreibt ihre eigene.
    h.clock.advance(BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS);

    const res = await probe(h, session);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ tenantId: RESTAURANT_A });
    expect(linesWith(h, FAILED_EVENT)).toHaveLength(2);
    expect(h.reports.length).toBeGreaterThanOrEqual(1);
    expect(h.reports.every((report) => report.kind === EXPECTED_REPORT.kind)).toBe(true);
    expectNothingSecretIn(h, [session]);
  });
});
