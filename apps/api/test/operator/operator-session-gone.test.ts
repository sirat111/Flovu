import { randomBytes } from 'node:crypto';
import { createOperatorSessions, OPERATOR_SESSION_IDLE_MS } from '@fluvo/core/operator-auth';
import type { ServerErrorKind } from '@fluvo/schemas';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerErrorContext } from '../../src/error-report/point.js';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import type { StaffAccessEndReason } from '../../src/staff-access/end-of-access.js';
import { createOperatorSessionGoneEnd } from '../../src/staff-access/operator-session-gone.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { oneTurn } from '../staff-access/ending-support.js';

// Endet eine Betreiber-Sitzung ohne Abmelden, endet der Zugriff ihres Kontos (ADR 0075 Punkt 2). Der Rueckruf laeuft
// synchron mitten im Speicher der Betreiber-Sitzungen; der darf nie einen Wurf sehen, sonst bliebe dort eine weitere
// abgelaufene Sitzung liegen und mit ihr der Zugriff ihres Kontos. Eine Stoerung beim Herausnehmen und ein Ende, das
// trotz seines Vertrags ablehnt, stehen deshalb als feste Logzeile und als Meldung da, nie als Wurf und nie als
// unbehandelte Ablehnung. Kein Konto und kein Text eines Fehlers in Log oder Meldung.
//
// Erfundene Kennungen mit dem Praefix 7e57e57e.

const START = new Date('2026-12-18T09:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const MARK = '2026-12-18 08:00:00.123456+00';
const FAILURE_TEXT = 'erfundene Stoerung beim Beenden 0533';

class InventedStoreOutage extends Error {
  override readonly name = 'InventedStoreOutage';
}

class InventedLogOutage extends Error {
  override readonly name = 'InventedLogOutage';
}

interface Report {
  readonly kind: ServerErrorKind;
  readonly context: ServerErrorContext | undefined;
}

interface Ended {
  readonly access: EndedStaffAccess;
  readonly reason: StaffAccessEndReason;
}

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function setup(
  options: {
    readonly store?: StaffAccessStore;
    readonly end?: (access: EndedStaffAccess, reason: StaffAccessEndReason) => Promise<void>;
    // Der Logger wirft bei jeder Fehlerzeile, wie bei einem kaputten Ziel des Logs.
    readonly logThrows?: boolean;
  } = {},
) {
  const lines: string[] = [];
  logger = fastify({
    logger: {
      level: 'info',
      stream: {
        write: (line: string) => {
          if (options.logThrows === true && line.includes('"level":50')) {
            throw new InventedLogOutage(FAILURE_TEXT);
          }
          lines.push(line);
        },
      },
    },
  });
  const store =
    options.store ?? createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });
  const ended: Ended[] = [];
  const reports: Report[] = [];
  const gone = createOperatorSessionGoneEnd({
    store,
    ending: {
      end:
        options.end ??
        (async (access, reason) => {
          ended.push({ access, reason });
        }),
    },
    now: () => START,
    log: logger.log,
    report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
  });
  return { store, gone, ended, reports, lines };
}

function enter(store: StaffAccessStore, accountId: string, tenantId: string): void {
  const ticket = store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, START);
  const pending = store.reserveTicket(ticket, START);
  if (pending === null) throw new Error('test setup: ticket not redeemable');
  expect(store.commit(pending)).toEqual({ ok: true });
}

const linesWith = (lines: readonly string[], event: string): string[] =>
  lines.filter((line) => line.includes(`"event":"${event}"`));

function expectNothingSecretIn(lines: readonly string[], reports: readonly Report[]): void {
  const text = lines.join('\n') + JSON.stringify(reports);
  for (const secret of [ACCOUNT, OTHER_ACCOUNT, FAILURE_TEXT]) {
    expect(text, `enthaelt ${secret}`).not.toContain(secret);
  }
}

// Ein Speicher, der beim Herausnehmen fuer das genannte Konto wirft wie bei einem Fehler im Code.
function storeFailingFor(accountId: string): StaffAccessStore {
  const base = createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });
  return {
    ...base,
    endForAccount: (given, now) => {
      if (given === accountId) throw new InventedStoreOutage(FAILURE_TEXT);
      return base.endForAccount(given, now);
    },
  };
}

describe('the end of the access when an operator session is gone', () => {
  it('ends the access of the account with operator_session_ended', () => {
    const s = setup();
    enter(s.store, ACCOUNT, RESTAURANT_A);
    s.gone(ACCOUNT);
    expect(s.ended).toEqual([
      {
        access: { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
        reason: 'operator_session_ended',
      },
    ]);
  });

  it('never throws when taking the access fails, and logs and reports it without the account', () => {
    const s = setup({ store: storeFailingFor(ACCOUNT) });
    enter(s.store, ACCOUNT, RESTAURANT_A);
    expect(() => s.gone(ACCOUNT)).not.toThrow();
    const lines = linesWith(s.lines, 'staff_access.operator_session_end_failed');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? 'null')).toMatchObject({
      level: 50,
      error_class: 'InventedStoreOutage',
    });
    expect(s.reports).toEqual([
      {
        kind: 'server.operator_audit_failed',
        context: { route: 'none', errorType: 'operator_session_end_failed' },
      },
    ]);
    expectNothingSecretIn(s.lines, s.reports);
  });

  it('turns an end that rejects against its contract into a log line and a report, never an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const s = setup({
        end: () => Promise.reject(new InventedStoreOutage(FAILURE_TEXT)),
      });
      enter(s.store, ACCOUNT, RESTAURANT_A);
      s.gone(ACCOUNT);
      // Unbehandelte Ablehnungen meldet Node erst nach den Mikroaufgaben; zwei Runden reichen dafuer.
      await oneTurn();
      await oneTurn();
      expect(unhandled).toEqual([]);
      const lines = linesWith(s.lines, 'staff_access.operator_session_end_failed');
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0] ?? 'null')).toMatchObject({
        level: 50,
        tenant_id: RESTAURANT_A,
        error_class: 'InventedStoreOutage',
      });
      expect(s.reports).toEqual([
        {
          kind: 'server.operator_audit_failed',
          context: {
            route: 'none',
            errorType: 'operator_session_end_failed',
            tenantId: RESTAURANT_A,
          },
        },
      ]);
      expectNothingSecretIn(s.lines, s.reports);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('the end of the access with a logger that throws', () => {
  it('never throws when taking the access fails, and still reports it', () => {
    const s = setup({ store: storeFailingFor(ACCOUNT), logThrows: true });
    enter(s.store, ACCOUNT, RESTAURANT_A);
    expect(() => s.gone(ACCOUNT)).not.toThrow();
    expect(s.reports).toEqual([
      {
        kind: 'server.operator_audit_failed',
        context: { route: 'none', errorType: 'operator_session_end_failed' },
      },
    ]);
    expectNothingSecretIn(s.lines, s.reports);
  });

  it('turns an end that rejects into a report, never an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const s = setup({
        end: () => Promise.reject(new InventedStoreOutage(FAILURE_TEXT)),
        logThrows: true,
      });
      enter(s.store, ACCOUNT, RESTAURANT_A);
      s.gone(ACCOUNT);
      // Unbehandelte Ablehnungen meldet Node erst nach den Mikroaufgaben; zwei Runden reichen dafuer.
      await oneTurn();
      await oneTurn();
      expect(unhandled).toEqual([]);
      expect(s.reports).toEqual([
        {
          kind: 'server.operator_audit_failed',
          context: {
            route: 'none',
            errorType: 'operator_session_end_failed',
            tenantId: RESTAURANT_A,
          },
        },
      ]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('lets the store of operator sessions end the access of a second expired session', () => {
    const s = setup({ store: storeFailingFor(ACCOUNT), logThrows: true });
    enter(s.store, ACCOUNT, RESTAURANT_A);
    enter(s.store, OTHER_ACCOUNT, RESTAURANT_B);
    const sessions = createOperatorSessions({
      randomBytes: (size) => randomBytes(size),
      onSessionGone: s.gone,
    });
    sessions.start({ accountId: ACCOUNT, credentialsMark: MARK }, START);
    sessions.start({ accountId: OTHER_ACCOUNT, credentialsMark: MARK }, START);
    const later = new Date(START.getTime() + OPERATOR_SESSION_IDLE_MS);
    expect(() => sessions.sweep(later)).not.toThrow();
    expect(sessions.size()).toBe(0);
    expect(s.ended.map((entry) => [entry.access.tenantId, entry.reason])).toEqual([
      [RESTAURANT_B, 'operator_session_ended'],
    ]);
  });
});

describe('the store of operator sessions with this callback', () => {
  it('still ends the access of a second expired session when taking the first access fails', () => {
    const s = setup({ store: storeFailingFor(ACCOUNT) });
    enter(s.store, ACCOUNT, RESTAURANT_A);
    enter(s.store, OTHER_ACCOUNT, RESTAURANT_B);
    const sessions = createOperatorSessions({
      randomBytes: (size) => randomBytes(size),
      onSessionGone: s.gone,
    });
    sessions.start({ accountId: ACCOUNT, credentialsMark: MARK }, START);
    sessions.start({ accountId: OTHER_ACCOUNT, credentialsMark: MARK }, START);
    const later = new Date(START.getTime() + OPERATOR_SESSION_IDLE_MS);
    expect(() => sessions.sweep(later)).not.toThrow();
    expect(sessions.size()).toBe(0);
    expect(s.ended.map((entry) => [entry.access.tenantId, entry.reason])).toEqual([
      [RESTAURANT_B, 'operator_session_ended'],
    ]);
  });
});
