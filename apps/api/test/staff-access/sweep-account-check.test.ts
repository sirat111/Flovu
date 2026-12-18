import { afterEach, describe, expect, it } from 'vitest';
import {
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { STAFF_ACCESS_CHECK_REPORT_WINDOW_MS } from '../../src/staff-access/sweep-loop.js';
import {
  ACCOUNT,
  type AccountCheck,
  baseStore,
  closeOpenedApps,
  deferred,
  ended,
  endedEntries,
  endingHarness,
  enter,
  expectNoSecretsIn,
  FAILURE_TEXT,
  linesWith,
  loggedEnd,
  loggedEnds,
  MARK,
  OTHER_ACCOUNT,
  RESTAURANT_A,
  RESTAURANT_B,
  oneTurn,
  reportsOf,
  useAccess,
} from './ending-support.js';

// Kontoprüfung im Aufräum-Takt (ADR 0075 Punkt 2, Notweg nach ADR 0071): Ein abgeschaltetes oder gesperrtes Konto oder
// ein neu gesetzter Zugang beendet den Zugriff spätestens nach einem Takt, auch wenn keine Anfrage mehr kommt. Der Takt
// prüft nach dem Aufräumen jede laufende, nicht abgelaufene Sitzung mit derselben Prüfung wie je Anfrage.
// - Prüfung `false`: Zugriff endet, genau ein Ende mit Grund `account_invalid`.
// - Prüfung `true`: Zugriff bleibt; die Prüfung ist keine Nutzung und verlängert den Leerlauf nicht.
// - Prüfung wirft: Zugriff bleibt, je Durchlauf eine Logzeile `staff_access.sweep_account_check_failed` (Stufe error)
//   mit `error_class` und der Zahl gescheiterter Prüfungen, je Zeitfenster eine Meldung
//   `server.customer_access_sweep_failed` mit festem Typ `account_check_failed`; die übrigen
//   Sitzungen werden trotzdem geprüft, der Takt läuft weiter.
// - Endet derselbe Zugriff gleichzeitig auf einem anderen Weg, steht nur ein Ende im Protokoll; eine neue Sitzung
//   desselben Kontos endet nicht mit.
//
// Ganze App ohne Datenbank; die Kontoprüfung ist am Rand ersetzt (siehe `ending-support.ts`). Die echte Prüfung gegen
// die Datenbank zeigt `apps/api/test/operator/customer-access-account-sweep.db.test.ts`.

const THIRD_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a3';

afterEach(closeOpenedApps);

describe('a sweep with an account that no longer holds', () => {
  it('ends the access with one end for account_invalid, and the next request gets 401', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.account.usable = false;
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('account_invalid', RESTAURANT_A)]);
    expect(h.store.resolve(access.session, h.clock.deps.now())).toBeNull();
    h.account.usable = true;
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('checks with the account and the mark of the ticket the access came from', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    await h.ticks.fire();
    expect(h.checks).toEqual([{ accountId: ACCOUNT, credentialsMark: MARK }]);
  });

  it('writes no second end on later passes or requests', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.account.usable = false;
    await h.ticks.fire();
    await h.ticks.fire();
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('account_invalid', RESTAURANT_A)]);
  });

  it('ends only the access of the account that no longer holds', async () => {
    const h = endingHarness({ checkSession: async (accountId) => accountId !== ACCOUNT });
    await enter(h, RESTAURANT_A, ACCOUNT);
    const other = await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.ready();
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid', ACCOUNT)]);
    expect((await useAccess(h, other.session)).statusCode).toBe(403);
  });

  it('keeps the sweep scheduled after ending an access', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    h.account.usable = false;
    await h.ticks.fire();
    expect(h.ticks.scheduled()).toHaveLength(1);
  });
});

describe('a sweep with an account that still holds', () => {
  it('keeps the access usable and writes no end', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    await h.ticks.fire();
    expect(h.checks).toHaveLength(1);
    expect(endedEntries(h)).toEqual([]);
    expect((await useAccess(h, access.session)).statusCode).toBe(403);
  });

  // Ein Takt ist keine Nutzung: Ohne Anfrage endet der Zugriff nach 15 Minuten Leerlauf, als Ablauf.
  it('does not extend the idle time of an access without requests', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    const minute = 60 * 1000;
    for (let elapsed = minute; elapsed < STAFF_ACCESS_IDLE_MS; elapsed += minute) {
      h.clock.advance(minute);
      await h.ticks.fire();
    }
    expect(h.checks.length).toBeGreaterThan(0);
    expect(endedEntries(h)).toEqual([]);
    h.clock.advance(minute);
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    await h.ticks.fire();
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
  });

  // Die abgelaufene Sitzung endet als Ablauf, nicht als ungültiges Konto; ein offenes Ticket ist noch kein Zugriff.
  it('checks only running sessions, not an expired one nor an open ticket', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A, ACCOUNT);
    await h.app.ready();
    const minute = 60 * 1000;
    h.clock.advance(STAFF_ACCESS_IDLE_MS - 5 * minute);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.clock.advance(5 * minute);
    h.store.issueTicket(
      { accountId: THIRD_ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      h.clock.deps.now(),
    );
    h.account.usable = false;
    await h.ticks.fire();
    expect(h.checks).toEqual([{ accountId: OTHER_ACCOUNT, credentialsMark: MARK }]);
    expect(loggedEnds(h)).toEqual([
      loggedEnd('expired', RESTAURANT_A),
      loggedEnd('account_invalid', RESTAURANT_B),
    ]);
  });
});

// Eine Störung der Kontoprüfung ist kein Urteil über das Konto: nichts endet, die Störung fällt laut auf.
describe('a sweep whose account check throws', () => {
  it('ends nothing, logs the failure without account or error text and keeps running', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.account.broken = true;
    await h.ticks.fire();
    expect(h.checks).toHaveLength(1);
    expect(endedEntries(h)).toEqual([]);
    expect(loggedEnds(h)).toEqual([]);
    const failures = linesWith(h, 'staff_access.sweep_account_check_failed');
    expect(failures).toHaveLength(1);
    expect(JSON.parse(failures[0] ?? '')).toMatchObject({ level: 50, error_class: 'Error' });
    expect(h.ticks.scheduled()).toHaveLength(1);
    h.account.broken = false;
    expect((await useAccess(h, access.session)).statusCode).toBe(403);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('still checks and ends the other sessions in the same pass', async () => {
    const check: AccountCheck = async (accountId) => {
      if (accountId === ACCOUNT) throw new Error(FAILURE_TEXT);
      return false;
    };
    const h = endingHarness({ checkSession: check });
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.ready();
    await h.ticks.fire();
    expect(h.checks.map((call) => call.accountId).sort()).toEqual([ACCOUNT, OTHER_ACCOUNT].sort());
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_B, 'account_invalid', OTHER_ACCOUNT)]);
    expect(loggedEnds(h)).toEqual([loggedEnd('account_invalid', RESTAURANT_B)]);
    expect(linesWith(h, 'staff_access.sweep_account_check_failed')).toHaveLength(1);
    expectNoSecretsIn(h, []);
  });

  it('ends the access on a later pass once the check answers again', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    h.account.broken = true;
    await h.ticks.fire();
    h.account.broken = false;
    h.account.usable = false;
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid')]);
  });
});

// Zwei Wege treffen dieselbe Sitzung, während die Prüfung im Takt noch läuft.
describe('a sweep check that overlaps with another end', () => {
  // Die erste Prüfung (im Takt) hängt, bis der Test sie freigibt; jede weitere antwortet sofort mit `later`.
  function heldFirstCheck(later: boolean) {
    const answer = deferred<boolean>();
    const firstCalled = deferred<void>();
    let calls = 0;
    const check: AccountCheck = async () => {
      calls += 1;
      if (calls > 1) return later;
      firstCalled.resolve();
      return answer.promise;
    };
    return { check, answer, firstCalled };
  }

  it('writes one end when a request ended the access while the sweep was checking it', async () => {
    const held = heldFirstCheck(false);
    const h = endingHarness({ checkSession: held.check });
    const access = await enter(h);
    await h.app.ready();
    const pass = h.ticks.fire();
    await Promise.race([held.firstCalled.promise, pass]);
    expect(h.checks).toHaveLength(1);
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    held.answer.resolve(false);
    await pass;
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('account_invalid', RESTAURANT_A)]);
  });

  it('does not end the new session when a new ticket displaced the checked one in the meantime', async () => {
    const held = heldFirstCheck(true);
    const h = endingHarness({ checkSession: held.check });
    await enter(h, RESTAURANT_A);
    await h.app.ready();
    const pass = h.ticks.fire();
    await Promise.race([held.firstCalled.promise, pass]);
    expect(h.checks).toHaveLength(1);
    const fresh = await enter(h, RESTAURANT_B);
    held.answer.resolve(false);
    await pass;
    expect((await useAccess(h, fresh.session)).statusCode).toBe(403);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'displaced')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('displaced', RESTAURANT_A)]);
  });
});

// Eine dauerhafte Störung der Kontoprüfung soll auffallen, ohne Log und Meldeweg zu fluten: eine Logzeile je
// Durchlauf mit der Zahl, eine Meldung je Zeitfenster.
describe('a lasting failure of the account check in the sweep', () => {
  const CHECK_FAILED = 'account_check_failed';

  it('writes one error line per pass with the number of failed checks', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.ready();
    h.account.broken = true;
    await h.ticks.fire();
    expect(h.checks).toHaveLength(2);
    const failures = linesWith(h, 'staff_access.sweep_account_check_failed');
    expect(failures).toHaveLength(1);
    expect(JSON.parse(failures[0] ?? '')).toMatchObject({
      level: 50,
      error_class: 'Error',
      failed_check_count: 2,
    });
    expect(endedEntries(h)).toEqual([]);
    expectNoSecretsIn(h, []);
  });

  it('reports once per window with a fixed type, without account or restaurant', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.account.broken = true;
    await h.ticks.fire();
    await h.ticks.fire();
    expect(reportsOf(h, CHECK_FAILED)).toEqual([
      expect.objectContaining({ source: 'server', kind: 'server.customer_access_sweep_failed' }),
    ]);
    expect(reportsOf(h, CHECK_FAILED)[0]?.tenant_id).toBeUndefined();
    expect(linesWith(h, 'staff_access.sweep_account_check_failed')).toHaveLength(2);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('reports again in the next window', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    h.account.broken = true;
    await h.ticks.fire();
    // Der Zugriff darf dabei nicht ablaufen: Das Fenster ist kürzer als der Leerlauf.
    expect(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS).toBeLessThan(STAFF_ACCESS_IDLE_MS);
    h.clock.advance(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS - 1);
    await h.ticks.fire();
    expect(reportsOf(h, CHECK_FAILED)).toHaveLength(1);
    h.clock.advance(1);
    await h.ticks.fire();
    expect(reportsOf(h, CHECK_FAILED)).toHaveLength(2);
  });

  it('reports nothing while the check answers', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    await h.ticks.fire();
    h.account.usable = false;
    await h.ticks.fire();
    expect(reportsOf(h, CHECK_FAILED)).toEqual([]);
  });
});

// Nach dem Halt des Takts beim Herunterfahren beginnt keine Kontoprüfung mehr: Der Speicher ist dann leer, jede weitere
// Abfrage bewirkte nichts und kostete nur Zeit aus der Frist des Herunterfahrens.
describe('a sweep pass that is checking accounts when the app closes', () => {
  it('starts no further account check after the sweep was stopped', async () => {
    const answer = deferred<boolean>();
    const firstCalled = deferred<void>();
    let calls = 0;
    const h = endingHarness({
      checkSession: async () => {
        calls += 1;
        if (calls > 1) return true;
        firstCalled.resolve();
        return answer.promise;
      },
    });
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.ready();
    const pass = h.ticks.fire();
    await Promise.race([firstCalled.promise, pass]);
    expect(h.checks).toHaveLength(1);
    const closing = h.app.close();
    await oneTurn();
    answer.resolve(true);
    await closing;
    await pass;
    expect(h.checks).toHaveLength(1);
    expect(loggedEnds(h)).toEqual(
      expect.arrayContaining([
        loggedEnd('shutdown', RESTAURANT_A),
        loggedEnd('shutdown', RESTAURANT_B),
      ]),
    );
    expect(loggedEnds(h)).toHaveLength(2);
  });
});

// Ein ganzer Durchlauf, der scheitert, fällt wie eine gestörte Kontoprüfung auf: Logzeile je Durchlauf, Meldung je
// Zeitfenster unter `server.customer_access_sweep_failed` mit festem Typ `pass_failed`, ohne Text aus dem Fehler.
describe('a sweep pass that throws', () => {
  const PASS_FAILED = 'pass_failed';

  function throwingStore() {
    const base = baseStore();
    const store: StaffAccessStore = {
      ...base,
      sweep: () => {
        throw new Error(FAILURE_TEXT);
      },
    };
    return store;
  }

  it('logs and reports the failure, without text from the error', async () => {
    const h = endingHarness({ store: throwingStore() });
    await h.app.ready();
    await h.ticks.fire();
    const lines = linesWith(h, 'staff_access.sweep_failed');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ level: 50, error_class: 'Error' });
    expect(reportsOf(h, PASS_FAILED)).toEqual([
      expect.objectContaining({ source: 'server', kind: 'server.customer_access_sweep_failed' }),
    ]);
    expect(h.ticks.scheduled()).toHaveLength(1);
    expectNoSecretsIn(h, []);
  });

  it('reports once per window, and again in the next one', async () => {
    const h = endingHarness({ store: throwingStore() });
    await h.app.ready();
    await h.ticks.fire();
    h.clock.advance(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS - 1);
    await h.ticks.fire();
    expect(linesWith(h, 'staff_access.sweep_failed')).toHaveLength(2);
    expect(reportsOf(h, PASS_FAILED)).toHaveLength(1);
    h.clock.advance(1);
    await h.ticks.fire();
    expect(reportsOf(h, PASS_FAILED)).toHaveLength(2);
  });
});
