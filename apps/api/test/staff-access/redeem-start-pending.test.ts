import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  ACCOUNT,
  closeOpenedApps,
  deferred,
  ended,
  endingHarness,
  expectNoSecretsIn,
  issue,
  loggedEnd,
  loggedEnds,
  oneTurn,
  redeem,
  RESTAURANT_A,
  RESTAURANT_B,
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
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal_error' });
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
    await h.app.close();
    expect(h.audit.written).toEqual([]);
    held.release();
    const res = await held.answer;
    expect(res.statusCode).toBe(500);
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
    expect(res.statusCode).toBe(500);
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
    await h.app.close();
    held.release();
    const res = await held.answer;
    expect(res.statusCode).toBe(500);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
    expect(loggedEnds(h)).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);
    expectNoSecretsIn(h, [held.ticket]);
  });
});
