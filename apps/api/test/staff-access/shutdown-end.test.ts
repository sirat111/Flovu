import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  type AuditEntry,
  closeOpenedApps,
  deferred,
  ended,
  endedEntries,
  endingHarness,
  enter,
  expectNoSecretsIn,
  linesWith,
  loggedEnd,
  loggedEnds,
  oneTurn,
  OTHER_ACCOUNT,
  RESTAURANT_A,
  RESTAURANT_B,
  redeem,
  issue,
  reportsOf,
  startReport,
} from './ending-support.js';

// Herunterfahren mit laufendem Zugriff auf den Betrieb eines Restaurants (ADR 0075 Punkt 2 und 4): Ticket und
// Zugriffs-Sitzung liegen nur im Arbeitsspeicher und sind nach dem Ende des Prozesses weg. Damit trotzdem jedes Ende im
// Betreiber-Protokoll steht, endet beim `close` der App jede Sitzung mit dem Grund `shutdown`: Der Aufräum-Takt plant
// keinen Durchlauf mehr, ein laufender schreibt seine Enden noch, und der Speicher gibt jede Sitzung genau einmal
// heraus (`endAll`), auch eine abgelaufene, die noch nicht aufgeräumt war. Das geschieht vor jedem anderen Schritt des
// Herunterfahrens (`preClose`). Takt und Schreiben zusammen halten `close` höchstens
// `customerAccess.sweep.closeTimeoutMs` auf (Vorgabe 2000 ms); dann Logzeile `staff_access.shutdown_end_timed_out`
// (Stufe warn) mit Zahl und Restaurants der offenen Enden und eine Meldung.
//
// Ganze App ohne Datenbank; Schreiben und Kontoprüfung sind am Rand ersetzt (siehe `ending-support.ts`). Die Frist wird
// mit gefälschten Zeitgebern vorgestellt, nie abgewartet.

const DEFAULT_CLOSE_TIMEOUT_MS = 2_000;

afterEach(async () => {
  // Ein `close`, das an gefälschten Zeitgebern hängt, läuft hier zu Ende, statt das Aufräumen zu blockieren.
  if (vi.isFakeTimers()) await vi.runAllTimersAsync();
  vi.useRealTimers();
  await closeOpenedApps();
});

const isEnd = (entry: AuditEntry): boolean => entry.event === 'ended';
const TIMED_OUT = 'customer_access_shutdown_timed_out';
const never = (): Promise<void> => new Promise<void>(() => undefined);

describe('closing the app with running accesses', () => {
  it('ends every running access once, with reason shutdown', async () => {
    const h = endingHarness();
    const first = await enter(h, RESTAURANT_A);
    const second = await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.close();
    expect(endedEntries(h)).toEqual(
      expect.arrayContaining([
        ended(RESTAURANT_A, 'shutdown'),
        ended(RESTAURANT_B, 'shutdown', OTHER_ACCOUNT),
      ]),
    );
    expect(endedEntries(h)).toHaveLength(2);
    expect(loggedEnds(h)).toEqual(
      expect.arrayContaining([
        loggedEnd('shutdown', RESTAURANT_A),
        loggedEnd('shutdown', RESTAURANT_B),
      ]),
    );
    expect(loggedEnds(h)).toHaveLength(2);
    expect(h.store.storedKeys()).toEqual([]);
    expectNoSecretsIn(h, [first.ticket, first.session, second.ticket, second.session]);
  });

  it('ends nothing for an open ticket and drops it', async () => {
    const h = endingHarness();
    await h.app.ready();
    h.store.issueTicket(
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: 'erfundener Stand' },
      h.clock.deps.now(),
    );
    await enter(h, RESTAURANT_A);
    await h.app.close();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'shutdown')]);
    expect(h.store.storedKeys()).toEqual([]);
  });

  it('ends a session that ran idle but was not swept yet, once, with reason shutdown', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.app.close();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'shutdown')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('shutdown', RESTAURANT_A)]);
  });

  it('writes no second end for a session the sweep already reported', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await h.app.close();
    expect(endedEntries(h)).toEqual([
      ended(RESTAURANT_A, 'expired'),
      ended(RESTAURANT_B, 'shutdown', OTHER_ACCOUNT),
    ]);
    expect(loggedEnds(h)).toEqual([
      loggedEnd('expired', RESTAURANT_A),
      loggedEnd('shutdown', RESTAURANT_B),
    ]);
  });

  // Ein Durchlauf, der beim `close` gerade ein Ende schreibt, schreibt es zu Ende, bevor `close` fertig ist; die übrigen
  // Sitzungen warten nicht auf ihn, sondern enden sofort als `shutdown`. Seine Sitzung endet nicht ein zweites Mal.
  it('waits for the end a sweep pass is writing, while the rest end at once with reason shutdown', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS - 1);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.clock.advance(1);
    const reached = deferred<void>();
    const release = deferred<void>();
    h.audit.holdWhen((entry) => {
      if (!isEnd(entry) || entry.tenantId !== RESTAURANT_A) return false;
      reached.resolve();
      return true;
    }, release.promise);
    const pass = h.ticks.fire();
    await Promise.race([reached.promise, pass]);
    let closed = false;
    const closing = h.app.close().then(() => {
      closed = true;
    });
    await oneTurn();
    expect(closed).toBe(false);
    expect(loggedEnds(h)).toEqual([
      loggedEnd('expired', RESTAURANT_A),
      loggedEnd('shutdown', RESTAURANT_B),
    ]);
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_B, 'shutdown', OTHER_ACCOUNT)]);
    release.resolve();
    await pass;
    await closing;
    expect(endedEntries(h)).toEqual([
      ended(RESTAURANT_B, 'shutdown', OTHER_ACCOUNT),
      ended(RESTAURANT_A, 'expired'),
    ]);
    expect(loggedEnds(h)).toHaveLength(2);
    expect(h.ticks.scheduled()).toEqual([]);
  });

  it('writes the other ends when one cannot be written, and still closes', async () => {
    const h = endingHarness();
    const first = await enter(h, RESTAURANT_A);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.audit.failWhen((entry) => isEnd(entry) && entry.tenantId === RESTAURANT_A);
    await h.app.close();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_B, 'shutdown', OTHER_ACCOUNT)]);
    expect(loggedEnds(h)).toHaveLength(2);
    expect(linesWith(h, 'staff_access.audit_failed')).toHaveLength(1);
    expectNoSecretsIn(h, [first.ticket, first.session]);
  });
});

describe('closing the app while an end is being written', () => {
  it('waits for a slow write that finishes', async () => {
    const h = endingHarness();
    await enter(h);
    const release = deferred<void>();
    h.audit.holdWhen(isEnd, release.promise);
    let closed = false;
    const closing = h.app.close().then(() => {
      closed = true;
    });
    await oneTurn();
    expect(closed).toBe(false);
    release.resolve();
    await closing;
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'shutdown')]);
    expect(linesWith(h, 'staff_access.shutdown_end_timed_out')).toEqual([]);
  });

  it('does not hold close beyond the default deadline of 2000 ms, and says so in the log', async () => {
    const h = endingHarness();
    const access = await enter(h);
    h.audit.holdWhen(isEnd, new Promise<void>(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let closed = false;
    const closing = h.app.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(DEFAULT_CLOSE_TIMEOUT_MS - 1);
    expect(closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await closing;
    expect(closed).toBe(true);
    expect(h.audit.attempted).toEqual(expect.arrayContaining([ended(RESTAURANT_A, 'shutdown')]));
    const timedOut = linesWith(h, 'staff_access.shutdown_end_timed_out');
    expect(timedOut).toHaveLength(1);
    expect(JSON.parse(timedOut[0] ?? '')).toMatchObject({ level: 40 });
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });

  it('keeps to the deadline set in customerAccess.sweep.closeTimeoutMs', async () => {
    const closeTimeoutMs = 300;
    const h = endingHarness({ closeTimeoutMs });
    await enter(h);
    h.audit.holdWhen(isEnd, new Promise<void>(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let closed = false;
    const closing = h.app.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(closeTimeoutMs - 1);
    expect(closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await closing;
    expect(closed).toBe(true);
    expect(linesWith(h, 'staff_access.shutdown_end_timed_out')).toHaveLength(1);
  });
});

// Die Enden stehen vor jedem anderen Schritt des Herunterfahrens im Protokoll: Hält ein anderer Abschluss-Schritt der App
// (eine Schleife, der Meldeweg) lange an, greift sonst die Grenze des ganzen Herunterfahrens, bevor ein Ende
// geschrieben ist. Hier hält ein eigener Abschluss-Schritt an; dass die Enden auch vor dem Warten auf laufende Anfragen
// stehen, folgt aus Fastify (`preClose` läuft vor dem Schließen des Servers) und ist hier nicht nachgestellt, weil
// `inject` keine echte Verbindung öffnet.
describe('the order of shutdown', () => {
  it('writes the ends before any other close step of the app runs', async () => {
    const h = endingHarness();
    const reached = deferred<void>();
    const release = deferred<void>();
    h.app.addHook('onClose', async () => {
      reached.resolve();
      await release.promise;
    });
    await enter(h, RESTAURANT_A);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    const closing = h.app.close();
    await reached.promise;
    try {
      expect(endedEntries(h)).toEqual(
        expect.arrayContaining([
          ended(RESTAURANT_A, 'shutdown'),
          ended(RESTAURANT_B, 'shutdown', OTHER_ACCOUNT),
        ]),
      );
      expect(endedEntries(h)).toHaveLength(2);
    } finally {
      release.resolve();
      await closing;
    }
  });
});

// Ein Budget für alles: Halt des Takts und Schreiben der Enden zusammen höchstens `closeTimeoutMs`, damit das
// Herunterfahren der übrigen Schleifen nicht um ein zweites Budget später beginnt.
describe('the shutdown deadline', () => {
  it('covers a hanging sweep pass and the hanging shutdown ends together', async () => {
    const closeTimeoutMs = 300;
    const h = endingHarness({ closeTimeoutMs });
    await enter(h, RESTAURANT_A);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS - 1);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.clock.advance(1);
    h.audit.holdWhen(isEnd, never());
    // Der Durchlauf hängt am Ende von A und kommt nie zurück.
    void h.ticks.fire();
    await oneTurn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let closed = false;
    const closing = h.app.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(closeTimeoutMs - 1);
    expect(closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(closed).toBe(true);
    await closing;
  });

  it('names how many ends are still open and their restaurants, never an account', async () => {
    const closeTimeoutMs = 300;
    const h = endingHarness({ closeTimeoutMs });
    const first = await enter(h, RESTAURANT_A);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS - 1);
    const second = await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.clock.advance(1);
    h.audit.holdWhen(isEnd, never());
    void h.ticks.fire();
    await oneTurn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const closing = h.app.close();
    await vi.runAllTimersAsync();
    await closing;
    const timedOut = linesWith(h, 'staff_access.shutdown_end_timed_out');
    expect(timedOut).toHaveLength(1);
    const fields: unknown = JSON.parse(timedOut[0] ?? '');
    expect(fields).toMatchObject({
      level: 40,
      pending_end_count: 2,
      close_timeout_ms: closeTimeoutMs,
    });
    const tenantIds: unknown = Reflect.get(Object(fields), 'tenant_ids');
    expect(Array.isArray(tenantIds) ? [...tenantIds].sort() : tenantIds).toEqual(
      [RESTAURANT_A, RESTAURANT_B].sort(),
    );
    expectNoSecretsIn(h, [first.ticket, first.session, second.ticket, second.session]);
  });

  it('reports a timed-out shutdown once, without restaurant or account', async () => {
    const h = endingHarness();
    await enter(h, RESTAURANT_A);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.audit.holdWhen(isEnd, never());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const closing = h.app.close();
    await vi.advanceTimersByTimeAsync(DEFAULT_CLOSE_TIMEOUT_MS);
    await closing;
    expect(reportsOf(h, TIMED_OUT)).toEqual([
      expect.objectContaining({ source: 'server', kind: 'server.operator_audit_failed' }),
    ]);
    expect(reportsOf(h, TIMED_OUT)[0]?.tenant_id).toBeUndefined();
    expectNoSecretsIn(h, []);
  });

  it('reports nothing when every end is written in time', async () => {
    const h = endingHarness();
    await enter(h);
    await h.app.close();
    expect(reportsOf(h, TIMED_OUT)).toEqual([]);
    expect(linesWith(h, 'staff_access.shutdown_end_timed_out')).toEqual([]);
  });
});

// Offen kann beim Ablauf der Frist auch nur das Ende sein, das ein Durchlauf des Takts gerade schreibt; es zählt mit.
describe('a shutdown whose only open end belongs to the sweep', () => {
  it('names exactly that end and its restaurant, and reports once', async () => {
    const closeTimeoutMs = 300;
    const h = endingHarness({ closeTimeoutMs });
    await enter(h, RESTAURANT_A);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    h.audit.holdWhen(isEnd, never());
    void h.ticks.fire();
    await oneTurn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const closing = h.app.close();
    await vi.runAllTimersAsync();
    await closing;
    const timedOut = linesWith(h, 'staff_access.shutdown_end_timed_out');
    expect(timedOut).toHaveLength(1);
    expect(JSON.parse(timedOut[0] ?? '')).toMatchObject({
      level: 40,
      pending_end_count: 1,
      tenant_ids: [RESTAURANT_A],
    });
    expect(reportsOf(h, TIMED_OUT)).toHaveLength(1);
  });
});

// Läuft die Frist nur ab, weil der Takt an einer Kontoprüfung hängt, fehlt kein Ende: eigene Warnung, die genau das
// sagt, und keine Meldung.
describe('a shutdown that only waits for a hanging account check', () => {
  it('warns that the sweep did not stop in time, names no missing end and reports nothing', async () => {
    const closeTimeoutMs = 300;
    const h = endingHarness({
      closeTimeoutMs,
      checkSession: () => new Promise<boolean>(() => undefined),
    });
    const access = await enter(h);
    await h.app.ready();
    void h.ticks.fire();
    await oneTurn();
    expect(h.checks).toHaveLength(1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let closed = false;
    const closing = h.app.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(closeTimeoutMs);
    expect(closed).toBe(true);
    await closing;
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'shutdown')]);
    expect(linesWith(h, 'staff_access.shutdown_end_timed_out')).toEqual([]);
    const stuck = linesWith(h, 'staff_access.shutdown_sweep_stop_timed_out');
    expect(stuck).toHaveLength(1);
    expect(JSON.parse(stuck[0] ?? '')).toMatchObject({
      level: 40,
      close_timeout_ms: closeTimeoutMs,
    });
    expect(reportsOf(h, TIMED_OUT)).toEqual([]);
    // Nur die Meldung des Beginns (ADR 0075 Punkt 6), keine Stoerung.
    expect(h.reports).toEqual([startReport(RESTAURANT_A)]);
    expectNoSecretsIn(h, [access.ticket, access.session]);
  });
});

// Nach dem Herunterfahren nimmt der Speicher keinen Zugriff mehr an: Ein Ticket, das danach noch eingelöst wird, ergibt
// keine Sitzung, auch eines, das erst danach ausgestellt wurde. Sonst entstünde ein Zugriff, dessen Ende nie im
// Protokoll stünde.
describe('redeeming after the store was shut down', () => {
  it('gives no access for a ticket issued before or after', async () => {
    const h = endingHarness();
    await h.app.ready();
    const before = issue(h, RESTAURANT_A);
    h.store.endAll();
    const after = issue(h, RESTAURANT_B, OTHER_ACCOUNT);
    expect((await redeem(h, before)).statusCode).toBe(401);
    expect((await redeem(h, after)).statusCode).toBe(401);
    expect(h.audit.attempted).toEqual([]);
  });
});
