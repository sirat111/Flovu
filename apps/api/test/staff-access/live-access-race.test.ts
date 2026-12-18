import { afterEach, describe, expect, it } from 'vitest';
import {
  type AccountCheck,
  closeOpenedApps,
  deferred,
  ended,
  endedEntries,
  endingHarness,
  enter,
  loggedEnd,
  loggedEnds,
  RESTAURANT_A,
  RESTAURANT_B,
  useAccess,
} from './ending-support.js';

// Eine Anfrage wartet auf die Kontoprüfung ihrer Zugriffs-Sitzung; währenddessen beendet ein anderer Weg die Sitzung
// und schreibt ihr Ende ins Protokoll (ADR 0075 Punkt 2 und 4). Kommt die Prüfung danach mit „gilt“ zurück, darf die
// Anfrage nicht mehr als Zugriff handeln: Sie gilt dann wie eine unbekannte Sitzung (401), ohne zweites Ende. Eine
// Anfrage, die schon im Handler ist, wenn der Zugriff endet, läuft zu Ende; das ist eine benannte Lücke.
//
// Ganze App ohne Datenbank; die Kontoprüfung ist am Rand ersetzt (siehe `ending-support.ts`).

afterEach(closeOpenedApps);

// Die erste Kontoprüfung hängt, bis der Test sie freigibt; jede weitere antwortet sofort mit „gilt“.
function heldFirstCheck() {
  const answer = deferred<boolean>();
  const firstCalled = deferred<void>();
  let calls = 0;
  const check: AccountCheck = async () => {
    calls += 1;
    if (calls > 1) return true;
    firstCalled.resolve();
    return answer.promise;
  };
  return { check, answer, firstCalled };
}

describe('a request whose account check outlasts the end of its access', () => {
  it('gets no access when the app shut down meanwhile', async () => {
    const held = heldFirstCheck();
    const h = endingHarness({ checkSession: held.check });
    const access = await enter(h);
    const request = useAccess(h, access.session);
    await Promise.race([held.firstCalled.promise, request]);
    expect(h.checks).toHaveLength(1);
    await h.app.close();
    held.answer.resolve(true);
    expect((await request).statusCode).toBe(401);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'shutdown')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('shutdown', RESTAURANT_A)]);
  });

  it('gets no access when a new ticket of the account displaced the session meanwhile', async () => {
    const held = heldFirstCheck();
    const h = endingHarness({ checkSession: held.check });
    const old = await enter(h, RESTAURANT_A);
    const request = useAccess(h, old.session);
    await Promise.race([held.firstCalled.promise, request]);
    expect(h.checks).toHaveLength(1);
    const fresh = await enter(h, RESTAURANT_B);
    held.answer.resolve(true);
    expect((await request).statusCode).toBe(401);
    expect((await useAccess(h, fresh.session)).statusCode).toBe(403);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'displaced')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('displaced', RESTAURANT_A)]);
  });

  it('still gets access when nothing ended the session meanwhile', async () => {
    const held = heldFirstCheck();
    const h = endingHarness({ checkSession: held.check });
    const access = await enter(h);
    const request = useAccess(h, access.session);
    await Promise.race([held.firstCalled.promise, request]);
    held.answer.resolve(true);
    expect((await request).statusCode).toBe(403);
    expect(endedEntries(h)).toEqual([]);
  });
});
