import { STAFF_ACCESS_PAGE_PATHS } from '@fluvo/schemas';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import type { StaffAccessStore } from '../../src/staff-access/session-store.js';
import {
  ACCOUNT,
  baseStore,
  closeOpenedApps,
  deferred,
  ended,
  endingHarness,
  expectNoSecretsIn,
  FAILURE_TEXT,
  issue,
  linesWith,
  loggedEnd,
  loggedEnds,
  oneTurn,
  OPERATOR_ORIGIN,
  redeem,
  REDEEM,
  RESTAURANT_A,
  RESTAURANT_B,
  RESTAURANT_HOST,
  SOURCE,
  started,
  type AuditEntry,
  type EndingHarness,
} from './ending-support.js';

// Einlösen erst nach geschriebenem Beginn (ADR 0075 Punkt 2 und 4): Solange der Beginn eines Zugriffs ins Protokoll
// geschrieben wird, ist die Sitzung nur vorgemerkt. Kein anderer Weg sieht oder beendet sie in dieser Zeit; so steht nie
// ein Ende vor seinem Beginn und nie ein Ende ohne Beginn. Endet in dieser Zeit die Betreiber-Sitzung oder fährt der
// Server herunter, schreibt der Einlöse-Weg nach dem Beginn genau ein Ende mit diesem Grund und setzt kein Cookie.
// Scheitert der Beginn, gibt es kein Ende. Das Ticket ist in jedem Fall verbraucht.
//
// Ganze App ohne Datenbank; das Schreiben des Beginns hält der Test an, bis er es freigibt (siehe `ending-support.ts`).

afterEach(closeOpenedApps);

const isStart = (entry: AuditEntry): boolean => entry.event === 'started';

// Wartet Runde um Runde der Ereignisschleife, bis der Einlöse-Weg den Beginn zu schreiben versucht; keine Wartezeit.
async function untilStartAttempted(h: EndingHarness, count = 1): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) {
    if (h.audit.attempted.filter(isStart).length >= count) return;
    await oneTurn();
  }
  throw new Error('test setup: the start was never attempted');
}

// Wartet Runde um Runde, bis das Herunterfahren die vorgemerkte Sitzung gestrichen hat (nichts mehr im Speicher).
async function untilStruck(h: EndingHarness): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) {
    if (h.store.storedKeys().length === 0) return;
    await oneTurn();
  }
  throw new Error('test setup: the reservation was never struck');
}

function accessCookieIn(res: LightMyRequestResponse): string | undefined {
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  return cookies.find((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
}

interface HeldStart {
  readonly h: EndingHarness;
  readonly ticket: string;
  readonly answer: Promise<LightMyRequestResponse>;
  release(): void;
}

// Löst ein Ticket für Restaurant A ein und hält das Schreiben seines Beginns an; ein Beginn in B geht durch.
async function redeemWithHeldStart(h: EndingHarness = endingHarness()): Promise<HeldStart> {
  const gate = deferred<void>();
  h.audit.holdWhen((entry) => isStart(entry) && entry.tenantId === RESTAURANT_A, gate.promise);
  const ticket = issue(h);
  const answer = redeem(h, ticket);
  await untilStartAttempted(h);
  return { h, ticket, answer, release: () => gate.resolve() };
}

describe('a session whose start is still being written', () => {
  it('is not seen by the sweep or its account check', async () => {
    const h = endingHarness();
    await h.app.ready();
    const held = await redeemWithHeldStart(h);
    h.account.usable = false;
    await h.ticks.fire();
    expect(h.checks).toEqual([]);
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
    expect(loggedEnds(h)).toEqual([]);
    held.release();
    expect((await held.answer).statusCode).toBe(303);
  });

  it('opens as usual once the start is written', async () => {
    const held = await redeemWithHeldStart();
    held.release();
    const res = await held.answer;
    expect(res.statusCode).toBe(303);
    expect(accessCookieIn(res)).toBeDefined();
    expect(held.h.audit.written).toEqual([started(RESTAURANT_A)]);
  });
});

describe('a session struck while its start is being written', () => {
  it('ends with operator_session_ended after its start when the operator session ends, without cookie', async () => {
    const held = await redeemWithHeldStart();
    const { h } = held;
    // So beendet die Einhängestelle den Zugriff mit der Betreiber-Sitzung; eine vorgemerkte Sitzung gibt der Speicher
    // dabei nicht heraus.
    expect(h.store.endForAccount(ACCOUNT, h.clock.deps.now())).toBeNull();
    held.release();
    const res = await held.answer;
    // Ein erwartbarer Wettlauf, keine Stoerung: dieselbe Abweisung wie fuer ein unbrauchbares Ticket.
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([
      started(RESTAURANT_A),
      ended(RESTAURANT_A, 'operator_session_ended'),
    ]);
    expect(loggedEnds(h)).toEqual([loggedEnd('operator_session_ended', RESTAURANT_A)]);
    expect(h.store.storedKeys()).toEqual([]);
    // Das Ticket ist verbraucht.
    expect((await redeem(h, held.ticket)).statusCode).toBe(401);
    expect(h.audit.written).toHaveLength(2);
    expectNoSecretsIn(h, [held.ticket]);
  });

  it('ends with shutdown after its start when the server shuts down, without cookie', async () => {
    const held = await redeemWithHeldStart();
    const { h } = held;
    // Das Herunterfahren wartet auf die laufende Einloesung; deshalb erst freigeben, dann auf das Ende warten.
    const closing = h.app.close();
    await untilStruck(h);
    expect(h.audit.written).toEqual([]);
    held.release();
    const res = await held.answer;
    await closing;
    expect(res.statusCode).toBe(401);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([started(RESTAURANT_A), ended(RESTAURANT_A, 'shutdown')]);
    expect(loggedEnds(h)).toEqual([loggedEnd('shutdown', RESTAURANT_A)]);
    expect(h.store.storedKeys()).toEqual([]);
    expectNoSecretsIn(h, [held.ticket]);
  });

  it('ends with displaced after its start when a newer ticket of the account was redeemed meanwhile', async () => {
    const held = await redeemWithHeldStart();
    const { h } = held;
    const newer = await redeem(h, issue(h, RESTAURANT_B));
    expect(newer.statusCode).toBe(303);
    held.release();
    const res = await held.answer;
    expect(res.statusCode).toBe(401);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([
      started(RESTAURANT_B),
      started(RESTAURANT_A),
      ended(RESTAURANT_A, 'displaced'),
    ]);
    expect(h.store.openSessions(h.clock.deps.now()).map((open) => open.access.tenantId)).toEqual([
      RESTAURANT_B,
    ]);
  });

  it('writes no end when the server shut down meanwhile and its start then fails', async () => {
    const held = await redeemWithHeldStart();
    const { h } = held;
    h.audit.failWhen(isStart);
    const closing = h.app.close();
    await untilStruck(h);
    held.release();
    const res = await held.answer;
    await closing;
    expect(res.statusCode).toBe(500);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
    expect(loggedEnds(h)).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);
    expectNoSecretsIn(h, [held.ticket]);
  });
});

// Ein Zugriff, der waehrend seines Beginns endet, ist ein erwartbarer Wettlauf (Abmelden, neueres Ticket,
// Herunterfahren), keine Stoerung: Der Browser bekommt die Abweisung wie fuer ein unbrauchbares Ticket, das Log eine
// Zeile auf Info-Stufe mit Grund und Restaurant, der Meldepunkt nichts.
describe('the answer to a redeem whose access ended while its start was written', () => {
  it('sends a navigation to the page for a refused ticket, logs one info line and reports nothing', async () => {
    const h = endingHarness();
    const gate = deferred<void>();
    h.audit.holdWhen(isStart, gate.promise);
    const ticket = issue(h);
    const answer = h.app.inject({
      method: 'POST',
      url: REDEEM,
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        origin: OPERATOR_ORIGIN,
        'sec-fetch-site': 'same-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: `ticket=${encodeURIComponent(ticket)}`,
    });
    await untilStartAttempted(h);
    expect(h.store.endForAccount(ACCOUNT, h.clock.deps.now())).toBeNull();
    gate.resolve();
    const res = await answer;

    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(STAFF_ACCESS_PAGE_PATHS.rejected);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([
      started(RESTAURANT_A),
      ended(RESTAURANT_A, 'operator_session_ended'),
    ]);
    const lines = linesWith(h, 'staff_access.redeem_ended_during_start');
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        level: 30,
        reason: 'operator_session_ended',
        tenant_id: RESTAURANT_A,
      }),
    ]);
    expect(linesWith(h, 'staff_access.redeem_failed')).toEqual([]);
    expect(h.reports).toEqual([]);
    expectNoSecretsIn(h, [ticket]);
  });
});

// Eine Einloesung, deren Beginn noch geschrieben wird, zaehlt beim Herunterfahren als offenes Ende: Das Herunterfahren
// wartet darauf, und laeuft seine Frist ab, nennt die Warnung sie, statt zu behaupten, es fehle kein Ende.
describe('shutdown with a redeem whose start is still being written', () => {
  it('waits until the redeem has written the end of its access', async () => {
    const held = await redeemWithHeldStart();
    const { h } = held;
    let closedWith: AuditEntry[] | undefined;
    const closing = h.app.close().then(() => {
      closedWith = [...h.audit.written];
    });
    await untilStruck(h);
    await oneTurn();
    expect(closedWith).toBeUndefined();
    held.release();
    await closing;
    expect(closedWith).toEqual([started(RESTAURANT_A), ended(RESTAURANT_A, 'shutdown')]);
    expect((await held.answer).statusCode).toBe(401);
  });

  it('names the running redeem as an open end when the deadline passes', async () => {
    const held = await redeemWithHeldStart(endingHarness({ closeTimeoutMs: 1 }));
    const { h } = held;
    await h.app.close();
    const warnings = linesWith(h, 'staff_access.shutdown_end_timed_out');
    expect(warnings.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({ pending_end_count: 1, tenant_ids: [RESTAURANT_A] }),
    ]);
    expect(linesWith(h, 'staff_access.shutdown_sweep_stop_timed_out')).toEqual([]);
    expect(h.reports).toEqual([
      expect.objectContaining({
        kind: 'server.operator_audit_failed',
        error_type: 'customer_access_shutdown_timed_out',
      }),
    ]);
    held.release();
    expect((await held.answer).statusCode).toBe(401);
    expect(h.audit.written).toEqual([started(RESTAURANT_A), ended(RESTAURANT_A, 'shutdown')]);
    expectNoSecretsIn(h, [held.ticket]);
  });
});

// Wirft das Anlegen der vorgemerkten Sitzung nach geschriebenem Beginn (ein Fehler im Code), entsteht kein Zugriff.
// Kein Grund eines Endes passt dazu (es gab keine Sitzung, und das Restaurant hat den Beginn angenommen); der Beginn
// bleibt deshalb ohne Ende stehen und wird als offen benannt, und der Fehler geht weiter an den Fehlerweg.
describe('a redeem whose session cannot be opened after its start is written', () => {
  class InventedCommitOutage extends Error {
    override readonly name = 'InventedCommitOutage';
  }

  function storeFailingAtCommit(): StaffAccessStore {
    const base = baseStore();
    return {
      ...base,
      commit: () => {
        throw new InventedCommitOutage(FAILURE_TEXT);
      },
    };
  }

  it('names the start left open, sets no cookie and answers with a server error', async () => {
    const h = endingHarness({ store: storeFailingAtCommit() });
    const ticket = issue(h);

    const res = await redeem(h, ticket);

    expect(res.statusCode).toBe(500);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([started(RESTAURANT_A)]);
    const gap = linesWith(h, 'staff_access.start_left_open');
    expect(gap.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        level: 50,
        tenant_id: RESTAURANT_A,
        cause_classes: ['InventedCommitOutage'],
      }),
    ]);
    expect(h.reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'server.operator_audit_failed',
          error_type: 'customer_access_start_left_open',
          tenant_id: RESTAURANT_A,
        }),
      ]),
    );
    expect(h.reports.filter((report) => report.error_type === 'customer_access_started')).toEqual(
      [],
    );
    expect(h.store.storedKeys()).toEqual([]);
    expectNoSecretsIn(h, [ticket]);
  });

  it('still names the start left open and passes on the first error when dropping the reservation throws too', async () => {
    class InventedAbandonOutage extends Error {
      override readonly name = 'InventedAbandonOutage';
    }
    const store: StaffAccessStore = {
      ...storeFailingAtCommit(),
      abandon: () => {
        throw new InventedAbandonOutage(FAILURE_TEXT);
      },
    };
    const h = endingHarness({ store });
    const ticket = issue(h);

    const res = await redeem(h, ticket);

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal_error' });
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([started(RESTAURANT_A)]);
    const gap = linesWith(h, 'staff_access.start_left_open');
    expect(gap.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        level: 50,
        tenant_id: RESTAURANT_A,
        cause_classes: ['InventedCommitOutage'],
      }),
    ]);
    expect(h.reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'server.operator_audit_failed',
          error_type: 'customer_access_start_left_open',
          tenant_id: RESTAURANT_A,
        }),
      ]),
    );
    const failed = linesWith(h, 'request_failed').map((line) => JSON.parse(line));
    expect(failed).toEqual([
      expect.objectContaining({ err: expect.objectContaining({ type: 'InventedCommitOutage' }) }),
    ]);
    expectNoSecretsIn(h, [ticket]);
  });
});
