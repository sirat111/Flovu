import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { pairedAccessAudit } from '../../src/restaurant-access-log.js';
import type {
  StaffAccessAuditEntry,
  StaffAccessAuditWrite,
} from '../../src/staff-access/access-audit.js';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  ACCOUNT,
  closeOpenedApps,
  endingHarness,
  enter,
  OTHER_ACCOUNT,
  RESTAURANT_A,
  RESTAURANT_B,
  SOURCE,
  useAccess,
  type EndingHarness,
} from './ending-support.js';

// Der Grund eines Endes geht bis ins Betreiber-Protokoll (ADR 0075 Punkt 4): Jede Stelle, die einen Zugriff beendet,
// reicht ihren Grund mit dem Eintrag `ended` an das Schreiben weiter; ein Beginn traegt nie einen. Scheitert der
// Beginn im Protokoll des Restaurants, steht das ausgleichende Ende mit `start_not_recorded` im Betreiber-Protokoll.
// Ob die Spalte wirklich geschrieben wird, zeigt `apps/api/test/operator/customer-access-end-reason.db.test.ts`.
//
// Ganze App ohne Datenbank; Schreiben und Kontopruefung sind am Rand ersetzt (siehe `ending-support.ts`).

afterEach(closeOpenedApps);

const endedWith = (reason: string, tenantId: string, accountId: string = ACCOUNT) => ({
  event: 'ended',
  accountId,
  tenantId,
  reason,
});

const startedIn = (tenantId: string, accountId: string = ACCOUNT) => ({
  event: 'started',
  accountId,
  tenantId,
});

function leave(h: EndingHarness, session: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/end',
    remoteAddress: SOURCE,
    headers: {
      host: 'app.flovu.test',
      'sec-fetch-site': 'same-origin',
      origin: 'https://app.flovu.test',
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}`,
    },
  });
}

describe('the reason of an end in the entry for the operator log', () => {
  it('is displaced when a new ticket replaces the session', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A);
    await enter(h, RESTAURANT_B);
    expect(h.audit.written).toEqual([
      startedIn(RESTAURANT_A),
      endedWith('displaced', RESTAURANT_A),
      startedIn(RESTAURANT_B),
    ]);
  });

  it('is left when the access is ended in the restaurant app', async () => {
    const h = endingHarness();
    const access = await enter(h);
    expect((await leave(h, access.session)).statusCode).toBe(204);
    expect(h.audit.written).toEqual([startedIn(RESTAURANT_A), endedWith('left', RESTAURANT_A)]);
  });

  it('is account_invalid when the account check of a request fails', async () => {
    const h = endingHarness();
    const access = await enter(h);
    h.account.usable = false;
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expect(h.audit.written).toEqual([
      startedIn(RESTAURANT_A),
      endedWith('account_invalid', RESTAURANT_A),
    ]);
  });

  it('is expired when the sweep finds the session run idle', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(h.audit.written).toEqual([startedIn(RESTAURANT_A), endedWith('expired', RESTAURANT_A)]);
  });

  it('is shutdown when the app closes, for each open access', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.close();
    expect(h.audit.written.filter((entry) => entry.event === 'ended')).toEqual(
      expect.arrayContaining([
        endedWith('shutdown', RESTAURANT_A, ACCOUNT),
        endedWith('shutdown', RESTAURANT_B, OTHER_ACCOUNT),
      ]),
    );
    expect(h.audit.written.filter((entry) => entry.event === 'ended')).toHaveLength(2);
  });
});

const ACCESS = { accountId: ACCOUNT, tenantId: RESTAURANT_A } as const;

interface Call {
  readonly log: 'operator' | 'restaurant';
  readonly entry: StaffAccessAuditEntry;
}

function writer(log: Call['log'], calls: Call[], failOnStart = false): StaffAccessAuditWrite {
  return async (entry) => {
    calls.push({ log, entry });
    if (failOnStart && entry.event === 'started') throw new Error('erfundener Fehler im Event-Log');
  };
}

describe('pairedAccessAudit and the reason of an end', () => {
  it('ends a start that the restaurant log refused with start_not_recorded', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(writer('operator', calls), writer('restaurant', calls, true));
    await expect(audit({ event: 'started', ...ACCESS })).rejects.toThrow();
    expect(calls).toEqual([
      { log: 'operator', entry: { event: 'started', ...ACCESS } },
      { log: 'restaurant', entry: { event: 'started', ...ACCESS } },
      { log: 'operator', entry: { event: 'ended', ...ACCESS, reason: 'start_not_recorded' } },
    ]);
  });
});
