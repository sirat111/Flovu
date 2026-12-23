import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import { createStaffAccessEnding } from '../../src/staff-access/end-of-access.js';
import { shutDownStaffAccess } from '../../src/staff-access/shutdown-end.js';
import { deferred, oneTurn } from './ending-support.js';

// Ein Ende, das ausserhalb einer Anfrage und ausserhalb des Takts geschrieben wird (das Ende der Betreiber-Sitzung,
// ADR 0075 Punkt 2), wartet niemand ab, der es angestossen hat. Das Herunterfahren wartet deshalb auf jedes laufende
// Ende der Stelle `ending`, nicht nur auf seine eigenen und die des Takts; sonst ginge ein solches Ende verloren, wenn
// danach die Datenbank schliesst. Die Frist bleibt dieselbe.
//
// Erfundene Kennungen mit dem Praefix 7e57e57e.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000d1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000e1';
const TIMEOUT_MS = 60_000;

const accessIn = (tenantId: string): EndedStaffAccess => ({
  accountId: ACCOUNT,
  tenantId,
});

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function heldEnding() {
  logger = fastify({ logger: false });
  const release = deferred<void>();
  const written: string[] = [];
  const ending = createStaffAccessEnding({
    sinks: [
      async (access) => {
        await release.promise;
        written.push(access.tenantId);
      },
    ],
    log: logger.log,
    report: { server: () => undefined },
  });
  return { ending, release, written, log: logger.log };
}

describe('waiting for running ends', () => {
  it('settles at once when no end is running', async () => {
    const { ending } = heldEnding();
    let settled = false;
    void ending.settled().then(() => {
      settled = true;
    });
    await oneTurn();
    expect(settled).toBe(true);
  });

  it('settles only after every end that was running is written', async () => {
    const { ending, release, written } = heldEnding();
    void ending.end(accessIn(RESTAURANT), 'operator_session_ended');
    let settled = false;
    void ending.settled().then(() => {
      settled = true;
    });
    await oneTurn();
    expect(settled).toBe(false);
    release.resolve();
    await ending.settled();
    expect(settled).toBe(true);
    expect(written).toEqual([RESTAURANT]);
  });
});

describe('shutdown with an end written outside of it', () => {
  it('waits until that end is written', async () => {
    const { ending, release, written, log } = heldEnding();
    void ending.end(accessIn(RESTAURANT), 'operator_session_ended');
    let done = false;
    const closing = shutDownStaffAccess({
      loop: { stop: () => Promise.resolve() },
      store: { endAll: () => [] },
      ending,
      log,
      report: { server: () => undefined },
      timeoutMs: TIMEOUT_MS,
    }).then(() => {
      done = true;
    });
    await oneTurn();
    expect(done).toBe(false);
    expect(written).toEqual([]);
    release.resolve();
    await closing;
    expect(written).toEqual([RESTAURANT]);
  });
});
