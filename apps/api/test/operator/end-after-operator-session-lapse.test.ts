import { OPERATOR_SESSION_IDLE_MS } from '@fluvo/core/operator-auth';
import { STAFF_ACCESS_MARK_COOKIE_NAME } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS,
  guardBeforeAccessCheck,
} from '../../src/staff-access/before-access-check.js';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  ACCOUNT,
  ended,
  FAILURE_TEXT,
  RESTAURANT_A,
  type AuditEntry,
} from '../staff-access/ending-support.js';
import {
  endAccess,
  enter,
  lapseHarness,
  linesWith,
  probe,
  signInOperator,
  type BeforeAccessCheckFactory,
  type LapseHarness,
  type ReportedProblem,
} from './operator-session-lapse-support.js';

// „Zugriff beenden“ nach einer still abgelaufenen Betreiber-Sitzung (ADR 0075 Punkt 2): Auch dieser Weg ruft vor dem
// Herausnehmen der Sitzung den Schritt vor jeder Pruefung eines Zugriffs. So steht das Ende mit seinem wahren Grund
// `operator_session_ended` im Protokoll, nicht als `left`, auch wenn kein Takt und keine andere Anfrage dazwischen lag.
// Der Weg antwortet dann wie fuer einen Zugriff, den der Server nicht mehr kennt, und raeumt beide Cookies weg. Kein
// Takt laeuft; die Uhr wird von Hand vorgestellt.

const MINUTE = 60 * 1000;
const FAILED_EVENT = 'staff_access.before_access_check_failed';

const opened: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
});

async function harness(beforeAccessCheck?: BeforeAccessCheckFactory): Promise<LapseHarness> {
  const h = await (beforeAccessCheck === undefined
    ? lapseHarness()
    : lapseHarness(beforeAccessCheck));
  opened.push(h.app);
  return h;
}

class InventedSweepOutage extends Error {
  override readonly name = 'InventedSweepOutage';
}

const throwingStep: BeforeAccessCheckFactory = ({ log, report }) =>
  guardBeforeAccessCheck({
    step: () => {
      throw new InventedSweepOutage(FAILURE_TEXT);
    },
    log,
    report,
  });

const endsOf = (h: LapseHarness): AuditEntry[] =>
  h.audit.attempted.filter((entry) => entry.event === 'ended');

function expectCleared(res: LightMyRequestResponse, name: string): void {
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  const cookie = cookies.find((line) => line.startsWith(`${name}=`));
  expect(cookie, `${name} not cleared`).toBeDefined();
  expect(cookie?.startsWith(`${name}=;`)).toBe(true);
  expect(cookie?.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
}

// Haelt den Zugriff alle 10 Minuten wach, ohne den Betreiber-Bereich zu benutzen, bis die Betreiber-Sitzung genau
// ihre Leerlaufzeit erreicht hat. Der Zugriff selbst ist danach noch nicht abgelaufen.
async function idleOperatorWhileWorking(h: LapseHarness, session: string): Promise<void> {
  for (let step = 0; step < 2; step += 1) {
    h.clock.advance(10 * MINUTE);
    expect((await probe(h, session)).statusCode).toBe(200);
  }
  h.clock.advance(OPERATOR_SESSION_IDLE_MS - 20 * MINUTE);
}

describe('ending an access after its operator session ran out silently', () => {
  it('writes one end with operator_session_ended and answers like for an ended access', async () => {
    const h = await harness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    await idleOperatorWhileWorking(h, session);

    const res = await endAccess(h, session);
    await h.ending.settled();

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expectCleared(res, STAFF_ACCESS_COOKIE_NAME);
    expectCleared(res, STAFF_ACCESS_MARK_COOKIE_NAME);
    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'operator_session_ended')]);
    expect(h.store.storedKeys()).toEqual([]);
  });

  it('writes no second end on a further click', async () => {
    const h = await harness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    await idleOperatorWhileWorking(h, session);

    await endAccess(h, session);
    const again = await endAccess(h, session);
    await h.ending.settled();

    expect(again.statusCode).toBe(401);
    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'operator_session_ended')]);
  });
});

describe('ending an access while its operator session lives', () => {
  it('writes one end with left and answers 204', async () => {
    const h = await harness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    h.clock.advance(10 * MINUTE);

    const res = await endAccess(h, session);
    await h.ending.settled();

    expect(res.statusCode).toBe(204);
    expectCleared(res, STAFF_ACCESS_COOKIE_NAME);
    expectCleared(res, STAFF_ACCESS_MARK_COOKIE_NAME);
    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'left')]);
    expect(h.sessions.size()).toBe(1);
  });

  it('writes expired for an access that ran out and was not swept yet', async () => {
    const h = await harness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);

    const res = await endAccess(h, session);
    await h.ending.settled();

    expect(res.statusCode).toBe(204);
    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(h.sessions.size()).toBe(1);
  });
});

describe('ending an access when the step before it fails', () => {
  it('ends the access as usual with left, with a log line and a report', async () => {
    const h = await harness(throwingStep);
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    const linesBefore = linesWith(h, FAILED_EVENT).length;
    // Die Logzeile steht einmal je Fenster; das Beenden im naechsten Fenster schreibt seine eigene.
    h.clock.advance(BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS);

    const res = await endAccess(h, session);
    await h.ending.settled();

    expect(res.statusCode).toBe(204);
    expectCleared(res, STAFF_ACCESS_COOKIE_NAME);
    expectCleared(res, STAFF_ACCESS_MARK_COOKIE_NAME);
    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'left')]);
    expect(linesWith(h, FAILED_EVENT)).toHaveLength(linesBefore + 1);
    const expected: ReportedProblem = {
      kind: 'server.customer_access_sweep_failed',
      context: { route: 'none', errorType: 'before_access_check_failed' },
    };
    expect(h.reports.length).toBeGreaterThanOrEqual(1);
    expect(h.reports.every((report) => report.kind === expected.kind)).toBe(true);
    const text = h.logLines.join('\n') + JSON.stringify(h.reports) + res.body;
    for (const secret of [session, ACCOUNT, FAILURE_TEXT]) {
      expect(text, `enthaelt ${secret}`).not.toContain(secret);
    }
  });
});
