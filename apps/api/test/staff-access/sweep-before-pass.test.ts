import { randomBytes } from 'node:crypto';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import type { StaffAccessEndReason } from '../../src/staff-access/end-of-access.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import {
  createStaffAccessSweepLoop,
  STAFF_ACCESS_CHECK_REPORT_WINDOW_MS,
} from '../../src/staff-access/sweep-loop.js';
import { manualTicker } from '../helpers/manual-ticker.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Der Aufraeum-Takt der Zugriffs-Sitzungen nimmt vor jedem Durchlauf einen hereingereichten Schritt mit der Uhr des
// Takts mit (`beforePass`): Die Einhaengestelle raeumt dort die abgelaufenen Betreiber-Sitzungen weg, deren Ende den
// Zugriff des Kontos beendet (ADR 0075 Punkt 2). Der Takt selbst kennt keinen Betreiber-Code. Was der Schritt aus dem
// Speicher nimmt, meldet der Durchlauf nicht ein zweites Mal als abgelaufen.
//
// Erfundene Kennungen mit dem Praefix 7e57e57e.

const START = new Date('2026-12-18T09:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000d1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000e1';

const STEP_FAILURE_TEXT = 'erfundene Stoerung vor dem Durchlauf 0611';

class InventedStepOutage extends Error {
  override readonly name = 'InventedStepOutage';
}

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function setup(beforePass: (now: Date) => void, givenStore?: StaffAccessStore) {
  const lines: string[] = [];
  logger = fastify({
    logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
  });
  let now = START;
  const store = givenStore ?? createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });
  const ends: { readonly access: EndedStaffAccess; readonly reason: StaffAccessEndReason }[] = [];
  const reports: unknown[] = [];
  const ticks = manualTicker();
  const loop = createStaffAccessSweepLoop({
    intervalMs: 30_000,
    store,
    now: () => now,
    ending: {
      end: async (access, reason) => {
        ends.push({ access, reason });
      },
    },
    checkAccount: async () => true,
    log: logger.log,
    report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
    ticker: ticks.ticker,
    beforePass,
  });
  return {
    store,
    lines,
    ends,
    reports,
    ticks,
    loop,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('the step before each sweep pass', () => {
  it('runs once per pass with the clock of the loop', async () => {
    const seen: Date[] = [];
    const s = setup((now) => void seen.push(now));
    s.loop.start();
    await s.ticks.fire();
    s.advance(30_000);
    await s.ticks.fire();
    expect(seen).toEqual([START, new Date(START.getTime() + 30_000)]);
    await s.loop.stop();
  });

  it('runs before the pass looks for expired accesses', async () => {
    let s: ReturnType<typeof setup> | undefined;
    const takenFirst: (EndedStaffAccess | null)[] = [];
    s = setup((now) => {
      takenFirst.push(s?.store.endForAccount(ACCOUNT, now) ?? null);
    });
    const ticket = s.store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: 'erfundener Stand' },
      START,
    );
    expect(redeemTicket(s.store, ticket, START)).not.toBeNull();
    s.advance(STAFF_ACCESS_IDLE_MS);
    s.loop.start();
    await s.ticks.fire();
    expect(takenFirst).toEqual([expect.objectContaining({ tenantId: RESTAURANT })]);
    expect(s.ends).toEqual([]);
    await s.loop.stop();
  });

  it('keeps the loop going when the step throws, and reports the step under its own type', async () => {
    let calls = 0;
    const s = setup(() => {
      calls += 1;
      throw new Error('erfundene Stoerung vor dem Durchlauf');
    });
    s.loop.start();
    await s.ticks.fire();
    await s.ticks.fire();
    expect(calls).toBe(2);
    expect(s.reports).toEqual([
      {
        kind: 'server.customer_access_sweep_failed',
        context: expect.objectContaining({ errorType: 'before_access_check_failed' }),
      },
    ]);
    await s.loop.stop();
  });

  it('lets the pass go on when the step throws: an expired access still ends, the step is logged and reported once', async () => {
    const s = setup(() => {
      throw new InventedStepOutage(STEP_FAILURE_TEXT);
    });
    const ticket = s.store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: 'erfundener Stand' },
      START,
    );
    const pending = s.store.reserveTicket(ticket, START);
    expect(pending === null ? null : s.store.commit(pending)).toEqual({ ok: true });
    s.advance(STAFF_ACCESS_IDLE_MS);
    s.loop.start();
    await s.ticks.fire();
    expect(s.ends).toEqual([
      { access: expect.objectContaining({ tenantId: RESTAURANT }), reason: 'expired' },
    ]);
    const lines = s.lines.filter((line) =>
      line.includes('"event":"staff_access.sweep_before_pass_failed"'),
    );
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? 'null')).toMatchObject({
      level: 50,
      error_class: 'InventedStepOutage',
    });
    expect(s.lines.join('\n')).not.toContain('"event":"staff_access.sweep_failed"');
    expect(s.reports).toEqual([
      {
        kind: 'server.customer_access_sweep_failed',
        context: expect.objectContaining({ errorType: 'before_access_check_failed' }),
      },
    ]);
    expect(s.lines.join('\n') + JSON.stringify(s.reports)).not.toContain(STEP_FAILURE_TEXT);
    await s.loop.stop();
  });

  it('reports a failing step and a failing pass in the same window each on its own', async () => {
    const base = createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });
    const store: StaffAccessStore = {
      ...base,
      sweep: () => {
        throw new InventedStepOutage(STEP_FAILURE_TEXT);
      },
    };
    const s = setup(() => {
      throw new InventedStepOutage(STEP_FAILURE_TEXT);
    }, store);
    s.loop.start();
    await s.ticks.fire();
    s.advance(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS - 1);
    await s.ticks.fire();
    expect(s.reports).toEqual([
      {
        kind: 'server.customer_access_sweep_failed',
        context: expect.objectContaining({ errorType: 'before_access_check_failed' }),
      },
      {
        kind: 'server.customer_access_sweep_failed',
        context: expect.objectContaining({ errorType: 'pass_failed' }),
      },
    ]);
    s.advance(1);
    await s.ticks.fire();
    expect(s.reports).toHaveLength(4);
    expect(s.lines.join('\n') + JSON.stringify(s.reports)).not.toContain(STEP_FAILURE_TEXT);
    await s.loop.stop();
  });
});
