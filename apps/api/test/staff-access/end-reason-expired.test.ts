import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_IDLE_MS,
} from '../../src/staff-access/session-store.js';
import {
  closeOpenedApps,
  ended,
  endedEntries,
  endingHarness,
  enter,
  expectNoSecretsIn,
  loggedEnd,
  loggedEnds,
  RESTAURANT_A,
  RESTAURANT_B,
  SOURCE,
  useAccess,
  type EndingHarness,
} from './ending-support.js';

// Der Grund eines Endes, wenn die Sitzung beim Herausnehmen schon abgelaufen war (ADR 0075 Punkt 2 und 4): immer
// `expired`, gleich ob „Zugriff beenden“ (auch das Aufräumen der App nach einer 401), ein neues Ticket, die Kontoprüfung
// je Anfrage oder im Takt sie herausnimmt. Eine laufende Sitzung behält den Grund ihres Wegs; „Zugriff beenden“ heißt
// dann `left`. Je Ende genau ein Eintrag.
//
// Ganze App ohne Datenbank; Schreiben und Kontoprüfung sind am Rand ersetzt (siehe `ending-support.ts`).

afterEach(closeOpenedApps);

const RESTAURANT_HOST = 'app.flovu.test';

function endAccess(h: EndingHarness, session: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/end',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: `https://${RESTAURANT_HOST}`,
      'sec-fetch-site': 'same-origin',
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}`,
    },
  });
}

describe('ending the access by hand', () => {
  it('writes left for a running session', async () => {
    const h = endingHarness();
    const access = await enter(h);
    expect((await endAccess(h, access.session)).statusCode).toBe(204);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'left')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('left', RESTAURANT_A)]);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  // Die App räumt nach einer 401 über denselben Weg auf; der Takt war noch nicht da.
  it('writes expired for a session that ran idle and was refused with 401 before', async () => {
    const h = endingHarness();
    const access = await enter(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expect((await endAccess(h, access.session)).statusCode).toBe(204);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
  });

  it('writes expired for a session past its absolute limit', async () => {
    const h = endingHarness();
    const access = await enter(h);
    const step = 10 * 60 * 1000;
    for (let elapsed = step; elapsed < STAFF_ACCESS_ABSOLUTE_MS; elapsed += step) {
      h.clock.advance(step);
      expect((await useAccess(h, access.session)).statusCode).toBe(403);
    }
    h.clock.advance(step);
    expect((await endAccess(h, access.session)).statusCode).toBe(204);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
  });
});

describe('other ways that take an expired session', () => {
  it('write expired when a new ticket displaces a session that ran idle', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await enter(h, RESTAURANT_B);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
  });

  it('write expired when the session runs idle while the sweep checks its account', async () => {
    let h: EndingHarness | undefined;
    h = endingHarness({
      checkSession: async () => {
        h?.clock.advance(STAFF_ACCESS_IDLE_MS);
        return false;
      },
    });
    await enter(h);
    await h.app.ready();
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
  });

  it('write expired when the session runs idle while a request checks its account', async () => {
    let h: EndingHarness | undefined;
    let refuse = false;
    h = endingHarness({
      checkSession: async () => {
        if (!refuse) return true;
        h?.clock.advance(STAFF_ACCESS_IDLE_MS);
        return false;
      },
    });
    const access = await enter(h);
    refuse = true;
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
  });

  it('keep shutdown for a session that ran idle unswept: shutdown has no clock', async () => {
    const h = endingHarness();
    await enter(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.app.close();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'shutdown')]);
  });
});
