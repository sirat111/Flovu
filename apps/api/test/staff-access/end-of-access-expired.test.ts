import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import {
  createStaffAccessEnding,
  STAFF_ACCESS_END_REASONS,
  type StaffAccessEndReason,
} from '../../src/staff-access/end-of-access.js';

// Eine Sitzung, die beim Herausnehmen schon abgelaufen war, endet immer mit `expired` (ADR 0075 Punkt 2 und 4): Der
// Speicher markiert sie (`expired: true`), und die eine Stelle für jedes Ende setzt den Grund danach, gleich welchen
// Grund der Weg nennt, der sie herausnahm. Logzeile und Senke sehen denselben Grund.
//
// Erfundene Kennungen mit dem Präfix 7e57e57e.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function setup() {
  const lines: string[] = [];
  logger = fastify({
    logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
  });
  const sunk: { readonly access: EndedStaffAccess; readonly reason: StaffAccessEndReason }[] = [];
  const ending = createStaffAccessEnding({
    sinks: [
      async (access, reason) => {
        sunk.push({ access, reason });
      },
    ],
    log: logger.log,
    report: { server: () => undefined },
  });
  const loggedReasons = (): unknown[] =>
    lines
      .filter((line) => line.includes('"event":"staff_access.ended"'))
      .map((line) => Reflect.get(Object(JSON.parse(line)), 'reason'));
  return { ending, sunk, loggedReasons };
}

describe('the end of a session that had expired when it was taken', () => {
  it.each(STAFF_ACCESS_END_REASONS.filter((reason) => reason !== 'expired'))(
    'is expired even when the way that took it says %s',
    async (reason) => {
      const s = setup();
      const access = { accountId: ACCOUNT, tenantId: RESTAURANT_A, expired: true } as const;
      await s.ending.end(access, reason);
      expect(s.loggedReasons()).toEqual(['expired']);
      expect(s.sunk.map((call) => call.reason)).toEqual(['expired']);
    },
  );

  it('keeps the reason of the way for a session that still ran', async () => {
    const s = setup();
    await s.ending.end({ accountId: ACCOUNT, tenantId: RESTAURANT_A }, 'left');
    expect(s.loggedReasons()).toEqual(['left']);
    expect(s.sunk.map((call) => call.reason)).toEqual(['left']);
  });
});
