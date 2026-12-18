import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  auditFailureReport,
  closeOpenedApps,
  deferred,
  ended,
  endedEntries,
  endingHarness,
  enter,
  expectNoSecretsIn,
  loggedEnd,
  linesWith,
  loggedEnds,
  oneTurn,
  OTHER_ACCOUNT,
  RESTAURANT_A,
  RESTAURANT_B,
  started,
  startReport,
  useAccess,
} from './ending-support.js';

// Jede Stelle der App, die einen Zugriff auf den Betrieb eines Restaurants beendet, nennt ihren Grund (ADR 0075 Punkt 2
// und 4): Verdrängen beim Einlösen `displaced`, Kontoprüfung je Anfrage `account_invalid`, Aufräum-Takt `expired`. Der
// Grund steht in genau einer Logzeile `staff_access.ended` je Ende, mit Restaurant und nie mit Konto, Ticket oder
// Sitzungswert; im Betreiber-Protokoll bleibt es bei genau einem Eintrag `ended` je Ende. Das Ende der
// Betreiber-Sitzung (`operator_session_ended`) braucht eine echte Anmeldung und steht deshalb in
// `apps/api/test/operator/customer-access-end-reasons.db.test.ts`.
//
// Ganze App ohne Datenbank; Schreiben und Kontoprüfung sind am Rand ersetzt (siehe `ending-support.ts`).

afterEach(closeOpenedApps);

describe('the reason of each end in the log', () => {
  it('is displaced when a new ticket of the same account replaces the session', async () => {
    const h = endingHarness();
    const first = await enter(h, RESTAURANT_A);
    const second = await enter(h, RESTAURANT_B);
    expect(loggedEnds(h)).toEqual([loggedEnd('displaced', RESTAURANT_A)]);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'displaced')]);
    expectNoSecretsIn(h, [first.ticket, first.session, second.ticket, second.session]);
  });

  it('is account_invalid when the account check of a request fails', async () => {
    const h = endingHarness();
    const access = await enter(h);
    h.account.usable = false;
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expect(loggedEnds(h)).toEqual([loggedEnd('account_invalid', RESTAURANT_A)]);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid')]);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('is expired when the sweep finds the session run idle', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    await h.ticks.fire();
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  // Eine Anfrage auf eine abgelaufene Sitzung beendet nichts; das Ende kommt einmal aus dem Takt, mit seinem Grund.
  it('is expired, once, when a request found the session expired before the sweep', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    expect((await useAccess(h, access.session)).statusCode).toBe(401);
    expect(loggedEnds(h)).toEqual([]);
    await h.ticks.fire();
    expect(loggedEnds(h)).toEqual([loggedEnd('expired', RESTAURANT_A)]);
  });

  it('stands in exactly one line per end, in the order of the ends, across all three places', async () => {
    const h = endingHarness();
    await h.app.ready();
    await enter(h, RESTAURANT_A);
    const displacing = await enter(h, RESTAURANT_B);
    const other = await enter(h, RESTAURANT_A, OTHER_ACCOUNT);
    h.account.usable = false;
    expect((await useAccess(h, displacing.session)).statusCode).toBe(401);
    h.account.usable = true;
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(loggedEnds(h)).toEqual([
      loggedEnd('displaced', RESTAURANT_A),
      loggedEnd('account_invalid', RESTAURANT_B),
      loggedEnd('expired', RESTAURANT_A),
    ]);
    expect(endedEntries(h)).toEqual([
      ended(RESTAURANT_A, 'displaced'),
      ended(RESTAURANT_B, 'account_invalid'),
      ended(RESTAURANT_A, 'expired', OTHER_ACCOUNT),
    ]);
    expectNoSecretsIn(h, [displacing.ticket, displacing.session, other.ticket, other.session]);
  });

  it('is not written for a start or for a ticket that is only issued', async () => {
    const h = endingHarness();
    await h.app.ready();
    await enter(h, RESTAURANT_A);
    h.store.issueTicket(
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: 'erfundener Stand' },
      h.clock.deps.now(),
    );
    await h.ticks.fire();
    expect(loggedEnds(h)).toEqual([]);
    expect(h.audit.written).toEqual([started(RESTAURANT_A)]);
  });
});

// Sicherheit vor Protokoll: Lässt sich das Ende nicht ins Betreiber-Protokoll schreiben, steht der Grund trotzdem im
// Log, denn er wird vor dem Schreiben geloggt.
describe('the reason of an end whose operator log entry fails', () => {
  it('is still logged, next to the failure of the entry', async () => {
    const h = endingHarness();
    const access = await enter(h, RESTAURANT_A);
    h.audit.failWhen((entry) => entry.event === 'ended');
    await enter(h, RESTAURANT_B);
    expect(loggedEnds(h)).toEqual([loggedEnd('displaced', RESTAURANT_A)]);
    expect(endedEntries(h)).toEqual([]);
    expect(h.logLines.filter((line) => line.includes('"staff_access.audit_failed"'))).toHaveLength(
      1,
    );
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });
});

// Der Takt nimmt alle abgelaufenen Sitzungen auf einmal aus dem Speicher. Jede steht deshalb sofort mit ihrem Grund im
// Log, auch wenn das Schreiben ins Protokoll noch hängt: Bricht das Herunterfahren das Warten ab, fehlt sonst jede Spur.
describe('the ends of one sweep pass', () => {
  it('are all logged at once, while the first write still hangs', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.ready();
    const release = deferred<void>();
    h.audit.holdWhen((entry) => entry.event === 'ended', release.promise);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    const pass = h.ticks.fire();
    await oneTurn();
    expect(loggedEnds(h)).toEqual(
      expect.arrayContaining([
        loggedEnd('expired', RESTAURANT_A),
        loggedEnd('expired', RESTAURANT_B),
      ]),
    );
    expect(loggedEnds(h)).toHaveLength(2);
    release.resolve();
    await pass;
    expect(endedEntries(h)).toHaveLength(2);
  });
});

// Scheitert das Schreiben eines Endes auf den Wegen ohne Anfrage (Ablauf, Kontoprüfung im Takt, Herunterfahren), fällt
// es so laut auf wie auf den anderen: Logzeile und Meldung, beide mit dem Restaurant und ohne Konto.
describe('an end entry that cannot be written without a request', () => {
  function expectLoudFailure(h: ReturnType<typeof endingHarness>, tenantId: string): void {
    const lines = linesWith(h, 'staff_access.audit_failed');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 50,
      audit_event: 'ended',
      tenant_id: tenantId,
    });
    // Ausser der Meldung des Beginns (ADR 0075 Punkt 6) nur die des gescheiterten Endes.
    expect(h.reports).toEqual([startReport(tenantId), auditFailureReport(tenantId)]);
  }

  it('on expiry in the sweep', async () => {
    const h = endingHarness();
    const access = await enter(h);
    await h.app.ready();
    h.audit.failWhen((entry) => entry.event === 'ended');
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expectLoudFailure(h, RESTAURANT_A);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('on the account check in the sweep', async () => {
    const h = endingHarness();
    const access = await enter(h, RESTAURANT_B);
    await h.app.ready();
    h.audit.failWhen((entry) => entry.event === 'ended');
    h.account.usable = false;
    await h.ticks.fire();
    expectLoudFailure(h, RESTAURANT_B);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('on shutdown', async () => {
    const h = endingHarness();
    const access = await enter(h);
    h.audit.failWhen((entry) => entry.event === 'ended');
    await h.app.close();
    expectLoudFailure(h, RESTAURANT_A);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });
});
