import { randomBytes } from 'node:crypto';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import type { StaffAccessEndReason } from '../../src/staff-access/end-of-access.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
} from '../../src/staff-access/session-store.js';
import { createStaffAccessSweepLoop } from '../../src/staff-access/sweep-loop.js';
import { manualTicker } from '../helpers/manual-ticker.js';

// Der Aufraeum-Takt der Zugriffs-Sitzungen nimmt vor jedem Durchlauf einen hereingereichten Schritt mit der Uhr des
// Takts mit (`beforePass`): Die Einhaengestelle raeumt dort die abgelaufenen Betreiber-Sitzungen weg, deren Ende den
// Zugriff des Kontos beendet (ADR 0075 Punkt 2). Der Takt selbst kennt keinen Betreiber-Code. Was der Schritt aus dem
// Speicher nimmt, meldet der Durchlauf nicht ein zweites Mal als abgelaufen.
//
// Erfundene Kennungen mit dem Praefix 7e57e57e.

const START = new Date('2026-12-18T09:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000d1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000e1';

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function setup(beforePass: (now: Date) => void) {
  logger = fastify({ logger: false });
  let now = START;
  const store = createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });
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
    s = setup(() => {
      takenFirst.push(s?.store.endForAccount(ACCOUNT) ?? null);
    });
    const ticket = s.store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: 'erfundener Stand' },
      START,
    );
    expect(s.store.redeemTicket(ticket, START)).not.toBeNull();
    s.advance(STAFF_ACCESS_IDLE_MS);
    s.loop.start();
    await s.ticks.fire();
    expect(takenFirst).toEqual([expect.objectContaining({ tenantId: RESTAURANT })]);
    expect(s.ends).toEqual([]);
    await s.loop.stop();
  });

  it('keeps the loop going when the step throws, and reports the pass', async () => {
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
        context: expect.objectContaining({ errorType: 'pass_failed' }),
      },
    ]);
    await s.loop.stop();
  });
});
