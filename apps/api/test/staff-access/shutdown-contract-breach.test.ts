import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import type { StaffAccess } from '../../src/staff-access/session-store.js';
import { shutDownStaffAccess } from '../../src/staff-access/shutdown-end.js';

// Das Herunterfahren hält auch dann, wenn ein Ende trotz seines Vertrags („wirft nie“) ablehnt: kein offener
// Zeitgeber, kein Wurf aus `preClose`, und die Warnung über offene Enden kommt trotzdem. Die Teile sind am Rand ersetzt;
// die Frist wird mit gefälschten Zeitgebern vorgestellt.
//
// Erfundene Kennungen mit dem Präfix 7e57e57e.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const FAILURE_TEXT = 'erfundener Vertragsbruch beim Beenden 0419';
const TIMEOUT_MS = 300;

const accessIn = (tenantId: string): StaffAccess => ({
  accountId: ACCOUNT,
  tenantId,
  startedAt: new Date('2026-12-16T09:00:00.000Z'),
});

let logger: FastifyInstance | undefined;

afterEach(async () => {
  vi.useRealTimers();
  await logger?.close();
  logger = undefined;
});

function capturedLog(): { readonly instance: FastifyInstance; readonly lines: string[] } {
  const lines: string[] = [];
  const instance = fastify({
    logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
  });
  logger = instance;
  return { instance, lines };
}

interface Setup {
  readonly log: FastifyInstance;
  readonly lines: string[];
  readonly reports: unknown[];
  readonly run: () => Promise<void>;
}

// `end` lehnt für A ab, für B hängt es; offen bleibt nur B.
function breachingShutdown(behaviour: 'reject_and_hang' | 'reject_only'): Setup {
  const log = capturedLog();
  const reports: unknown[] = [];
  const open = new Set<string>();
  const end = (access: EndedStaffAccess): Promise<void> => {
    if (access.tenantId === RESTAURANT_A || behaviour === 'reject_only') {
      return Promise.reject(new Error(FAILURE_TEXT));
    }
    open.add(access.tenantId);
    return new Promise<void>(() => undefined);
  };
  return {
    log: log.instance,
    lines: log.lines,
    reports,
    run: () =>
      shutDownStaffAccess({
        loop: { stop: () => Promise.resolve() },
        store: { endAll: () => [accessIn(RESTAURANT_A), accessIn(RESTAURANT_B)] },
        ending: { end, pendingTenants: () => [...open] },
        log: log.instance.log,
        report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
        timeoutMs: TIMEOUT_MS,
      }),
  };
}

describe('shutdown with an end that rejects against its contract', () => {
  it('does not throw, still waits for the hanging end and warns about it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const setup = breachingShutdown('reject_and_hang');
    let outcome: 'pending' | 'resolved' | 'rejected' = 'pending';
    const running = setup.run().then(
      () => {
        outcome = 'resolved';
      },
      () => {
        outcome = 'rejected';
      },
    );
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(outcome).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(outcome).toBe('resolved');
    const warnings = setup.lines.filter((line) =>
      line.includes('"event":"staff_access.shutdown_end_timed_out"'),
    );
    expect(warnings).toHaveLength(1);
    expect(JSON.parse(warnings[0] ?? '')).toMatchObject({
      pending_end_count: 1,
      tenant_ids: [RESTAURANT_B],
    });
    expect(setup.reports).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(setup.lines.join('\n')).not.toContain(FAILURE_TEXT);
  });

  it('leaves no timer behind when every end rejects at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const setup = breachingShutdown('reject_only');
    await expect(setup.run()).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
