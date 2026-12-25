import { randomBytes, randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  disableOperatorAccount,
  resetOperatorPassword,
  unlockOperatorAccount,
} from '@fluvo/core/operator-account-admin';
import { sealTotpSecret } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import { clearTenantDirectoryName } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import {
  OperatorCustomerAccessResponseSchema,
  OperatorCustomerResponseSchema,
  type OperatorCustomerAccessResponse,
} from '@fluvo/schemas/operator-customers';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  accessCookieOf,
  accessPath,
  accountState,
  askAccess,
  auditOf,
  codeOf,
  harness as buildHarness,
  OPERATOR_COOKIE,
  OPERATOR_HOST,
  OPERATOR_ORIGIN,
  operatorGet,
  redeem,
  RESTAURANT_HOST,
  RESTAURANT_ORIGIN,
  restaurantGet,
  seedDirectoryRestaurant,
  setCookies,
  signedIn,
  signOut,
  SOURCE,
  STEP_MS,
  TOTP_KEY,
  wrongCodeOf,
  type AccessRequest,
  type Harness,
  type HarnessOptions,
  type Restaurant,
  type SignedIn,
} from './customer-access-support.js';

// `POST /api/operator/customers/:tenantId/access`: Aus einer angemeldeten Betreiber-Sitzung und einem frischen Code
// entsteht ein Einmal-Ticket für genau ein Restaurant (ADR 0075 Punkt 1, 5 und 6, Nachtrag 2026-12-14 Punkt 3 bis 5).
// Geprüft wird in fester Reihenfolge: Herkunft, Sitzung, Form der Anfrage, Restaurant im Verzeichnis, Code. Erst der
// letzte Schritt verbraucht einen Code. Gegen echtes PostgreSQL; das Ticket wird am echten Einlöse-Weg eingelöst.
// Zwei erfundene Restaurants A und B mit je einer Bestellung.

const NOT_FOUND = { error: 'not_found' };
const UNAUTHORIZED = { error: 'unauthorized' };
const WRONG_CODE = { error: 'wrong_code' };
// Die Meldung, die jeder Zugriff bei seinem Beginn schickt (ADR 0075 Punkt 6), ohne Konto.
const startReportFor = (tenantId: string) =>
  expect.objectContaining({ kind: 'server.operator_customer_access_started', tenant_id: tenantId });

let migrator: DbClient;
let restaurantA: Restaurant;
let restaurantB: Restaurant;
let opened: Harness[] = [];

function harness(options: HarnessOptions = {}): Harness {
  const h = buildHarness(options);
  opened.push(h);
  return h;
}

beforeAll(async () => {
  migrator = await connectMigrator();
  restaurantA = await seedDirectoryRestaurant(migrator, 'Test-Pizzeria Ticket A (erfunden)');
  restaurantB = await seedDirectoryRestaurant(migrator, 'Test-Pizzeria Ticket B (erfunden)');
});

afterEach(async () => {
  for (const h of opened) await h.app.close();
  opened = [];
});

afterAll(async () => {
  await closeQuietly(migrator);
});

function ticketOf(res: LightMyRequestResponse): OperatorCustomerAccessResponse {
  expect(res.statusCode).toBe(200);
  return OperatorCustomerAccessResponseSchema.parse(res.json());
}

// Mit dem richtigen Code des aktuellen Abschnitts.
async function ticketFor(
  h: Harness,
  { account, cookie }: SignedIn,
  tenantId: string,
): Promise<OperatorCustomerAccessResponse> {
  return ticketOf(await askAccess(h, cookie, tenantId, codeOf(h, account)));
}

async function orderIdsOf(h: Harness, cookie: string): Promise<string[]> {
  const list = await restaurantGet(h, '/api/orders?view=open', cookie);
  expect(list.statusCode).toBe(200);
  return list.json<{ orders: { id: string }[] }>().orders.map((order) => order.id);
}

describe('the right code', () => {
  it('issues one ticket for this account, this restaurant and this session', async () => {
    const h = harness();
    const { account, cookie } = await signedIn(h);
    const { mark } = await accountState(account.accountId);
    const res = await askAccess(h, cookie, restaurantA.tenantId, codeOf(h, account));
    const answer = ticketOf(res);
    expect(answer.redeem_url).toBe(`${RESTAURANT_ORIGIN}/api/staff-access/redeem`);
    expect(h.issued).toEqual([
      { accountId: account.accountId, tenantId: restaurantA.tenantId, credentialsMark: mark },
    ]);
    expect(h.store.storedKeys()).toHaveLength(1);
    expect(h.store.storedKeys()).not.toContain(answer.ticket);
    // Das Ticket reist nur im Body.
    expect(setCookies(res)).toEqual([]);
    expect(JSON.stringify(res.headers)).not.toContain(answer.ticket);
    // Noch kein Zugriff: Im Protokoll steht die Anfrage, der Beginn erst mit dem Einlösen.
    expect((await auditOf(account.accountId)).slice(-2)).toEqual([
      'operator.signed_in',
      `operator.customer_access_requested ${restaurantA.tenantId}`,
    ]);
  });

  // Ein Zugriff, den niemand benutzt, bliebe sonst ohne Spur beim Konto: je Anfrage eine Zeile, auch wenn das Ticket
  // verfällt oder ein neueres es ersetzt.
  it('records every request once, used or not, with account and restaurant', async () => {
    const h = harness();
    const session = await signedIn(h);
    const other = await signedIn(h);
    await ticketFor(h, session, restaurantA.tenantId);
    h.clock.advance(STEP_MS);
    await ticketFor(h, session, restaurantB.tenantId);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    const requested = [
      `operator.customer_access_requested ${restaurantA.tenantId}`,
      `operator.customer_access_requested ${restaurantB.tenantId}`,
    ];
    expect((await auditOf(session.account.accountId)).slice(-2)).toEqual(requested);
    expect((await auditOf(other.account.accountId)).at(-1)).toBe('operator.signed_in');
  });

  // Ohne Spur kein Ticket: Die Anfrage steht im Protokoll, bevor das Ticket entsteht.
  it('issues no ticket when the request cannot be recorded', async () => {
    const h = harness({
      customerAccess: {
        recordRequest: async () => {
          throw new Error('erfundene Stoerung des Protokolls');
        },
      },
    });
    const { account, cookie } = await signedIn(h);
    const res = await askAccess(h, cookie, restaurantA.tenantId, codeOf(h, account));
    expect(res.statusCode).toBe(500);
    expect(h.issued).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);
  });

  // Wer sich abmeldet, während die Anfrage eingetragen wird, bekommt kein Ticket mehr.
  it('issues no ticket when the session ends while the request is being recorded', async () => {
    let endSession: () => Promise<unknown> = async () => undefined;
    const h = harness({
      customerAccess: {
        recordRequest: async () => {
          await endSession();
        },
      },
    });
    const { account, cookie } = await signedIn(h);
    endSession = () => signOut(h, cookie);
    const res = await askAccess(h, cookie, restaurantA.tenantId, codeOf(h, account));
    expect(res.statusCode).toBe(401);
    expect(h.issued).toEqual([]);
  });

  // Regel 6: Das Ticket für A öffnet A und liest nichts von B, und umgekehrt.
  it('opens exactly the restaurant it was asked for and reads nothing of the other', async () => {
    const h = harness();
    const opened: { readonly own: Restaurant; readonly other: Restaurant; access: string }[] = [];
    for (const [own, other] of [
      [restaurantA, restaurantB],
      [restaurantB, restaurantA],
    ] as const) {
      const session = await signedIn(h);
      const redeemed = await redeem(h, await ticketFor(h, session, own.tenantId));
      expect(redeemed.statusCode).toBe(303);
      const access = accessCookieOf(redeemed);
      const state = await restaurantGet(h, '/api/session', access);
      expect(state.json()).toMatchObject({ access: 'operator', tenant_id: own.tenantId });
      const ids = await orderIdsOf(h, access);
      expect(ids).toContain(own.orderId);
      expect(ids).not.toContain(other.orderId);
      expect((await restaurantGet(h, `/api/orders/${own.orderId}`, access)).statusCode).toBe(200);
      expect((await restaurantGet(h, `/api/orders/${other.orderId}`, access)).statusCode).toBe(404);
      expect((await auditOf(session.account.accountId)).slice(-3)).toEqual([
        'operator.signed_in',
        `operator.customer_access_requested ${own.tenantId}`,
        `operator.customer_access_started ${own.tenantId}`,
      ]);
      opened.push({ own, other, access });
    }
    // Beide Zugriffe zugleich offen, von zwei Konten: Der spätere deutet den früheren nicht um.
    for (const { own, other, access } of opened) {
      const state = await restaurantGet(h, '/api/session', access);
      expect(state.json()).toMatchObject({ tenant_id: own.tenantId });
      expect((await restaurantGet(h, `/api/orders/${other.orderId}`, access)).statusCode).toBe(404);
    }
  });

  it('opens nothing that outlives new credentials of the account', async () => {
    const h = harness();
    const session = await signedIn(h);
    const access = accessCookieOf(
      await redeem(h, await ticketFor(h, session, restaurantA.tenantId)),
    );
    expect((await restaurantGet(h, '/api/session', access)).statusCode).toBe(200);
    const reset = await resetOperatorPassword(
      { login: session.account.login, password: 'anderes erfundenes Passwort 06' },
      { ...h.clock.deps, totpKey: TOTP_KEY },
    );
    expect(reset).toEqual({ ok: true });
    expect((await restaurantGet(h, '/api/session', access)).statusCode).toBe(401);
  });

  it('counts once: a second request with it gets no second ticket', async () => {
    const h = harness();
    const { account, cookie } = await signedIn(h);
    const code = codeOf(h, account);
    ticketOf(await askAccess(h, cookie, restaurantA.tenantId, code));
    for (const tenantId of [restaurantA.tenantId, restaurantB.tenantId]) {
      const again = await askAccess(h, cookie, tenantId, code);
      expect(again.statusCode).toBe(422);
      expect(again.json()).toEqual(WRONG_CODE);
    }
    expect(h.issued).toHaveLength(1);
  });
});

describe('a code that does not hold', () => {
  it.each<[string, (h: Harness, session: SignedIn) => string]>([
    ['a wrong one', (h, { account }) => wrongCodeOf(h, account)],
    ['an empty one', () => ''],
    ['something that is no code', () => 'erfunden'],
    ['the one of the sign-in', (_h, { usedCode }) => usedCode],
  ])('answers 422 to %s, counts it and issues no ticket', async (_label, codeFor) => {
    const h = harness();
    const session = await signedIn(h);
    const { account, cookie } = session;
    const res = await askAccess(h, cookie, restaurantA.tenantId, codeFor(h, session));
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual(WRONG_CODE);
    expect(h.store.storedKeys()).toEqual([]);
    expect(h.issued).toEqual([]);
    expect((await accountState(account.accountId)).failures).toBe(1);
    expect((await auditOf(account.accountId)).at(-1)).toBe('operator.sign_in_wrong_code');
    // Die Sitzung bleibt; mit dem richtigen Code geht es weiter.
    await ticketFor(h, session, restaurantA.tenantId);
  });

  it('locks the account at the fifth in a row and ends session and access at once', async () => {
    const h = harness();
    const session = await signedIn(h);
    const { account, cookie } = session;
    const access = accessCookieOf(
      await redeem(h, await ticketFor(h, session, restaurantA.tenantId)),
    );
    h.clock.advance(STEP_MS);
    // Ein zweites, noch offenes Ticket; auch das darf nichts mehr öffnen.
    const open = await ticketFor(h, session, restaurantB.tenantId);
    for (let i = 0; i < 4; i += 1) {
      const wrong = await askAccess(h, cookie, restaurantA.tenantId, wrongCodeOf(h, account));
      expect(wrong.statusCode).toBe(422);
    }
    expect((await restaurantGet(h, '/api/session', access)).statusCode).toBe(200);
    // Nur die Meldung des Beginns (ADR 0075 Punkt 6).
    expect(h.reports).toEqual([startReportFor(restaurantA.tenantId)]);

    const fifth = await askAccess(h, cookie, restaurantA.tenantId, wrongCodeOf(h, account));
    expect(fifth.statusCode).toBe(401);
    expect(fifth.json()).toEqual(UNAUTHORIZED);
    // Schon mit dieser Antwort ist alles beendet, nicht erst mit der nächsten Anfrage.
    expect(h.store.storedKeys()).toEqual([]);
    expect((await accountState(account.accountId)).locked).toBe(true);
    expect((await auditOf(account.accountId)).slice(-2).sort()).toEqual([
      `operator.customer_access_ended ${restaurantA.tenantId}`,
      'operator.locked',
    ]);
    expect((await redeem(h, open)).statusCode).toBe(401);
    expect((await restaurantGet(h, '/api/session', access)).statusCode).toBe(401);

    expect(h.reports).toEqual([
      startReportFor(restaurantA.tenantId),
      expect.objectContaining({ kind: 'server.operator_locked', error_type: 'hard_lock_entered' }),
    ]);
    const reported = JSON.stringify(h.reports);
    for (const secret of [account.accountId, account.login, SOURCE]) {
      expect(reported).not.toContain(secret);
    }

    // Die Sitzung ist wirklich beendet und nicht nur durch die Sperre verdeckt: Freigeben belebt sie nicht.
    const unlocked = await unlockOperatorAccount(
      { login: account.login },
      { ...h.clock.deps, totpKey: TOTP_KEY },
    );
    expect(unlocked).toEqual({ ok: true });
    expect((await operatorGet(h, '/session', cookie)).statusCode).toBe(401);
  });
});

describe('a session that does not hold', () => {
  it('gets 401 before anything else is looked at', async () => {
    const h = harness();
    const session = await signedIn(h);
    const unknown = `${OPERATOR_COOKIE}=${randomBytes(32).toString('base64url')}`;
    const code = codeOf(h, session.account);
    for (const cookie of [null, unknown]) {
      for (const [tenantId, rawBody] of [
        [restaurantA.tenantId, JSON.stringify({ code })],
        [restaurantA.tenantId, '{"erfunden":1}'],
        [randomUUID(), JSON.stringify({ code })],
        ['pizzeria-erfunden', JSON.stringify({ code })],
      ] as const) {
        const res = await askAccess(h, '', tenantId, '', { cookie, rawBody });
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual(UNAUTHORIZED);
      }
    }
    expect(h.store.storedKeys()).toEqual([]);
    // Der Code ist unverbraucht.
    ticketOf(await askAccess(h, session.cookie, restaurantA.tenantId, code));
  });

  // Das Konto wird abgeschaltet, nachdem die Sitzungsprüfung schon durch ist; hier ist sie dafür ersetzt.
  it('gets 401 and no ticket when the account ends between session check and code check', async () => {
    const h = harness({ operator: { checkSession: async () => true } });
    const session = await signedIn(h);
    const { account, cookie } = session;
    await ticketFor(h, session, restaurantB.tenantId);
    h.clock.advance(STEP_MS);
    expect(h.store.storedKeys()).toHaveLength(1);
    const disabled = await disableOperatorAccount(
      { login: account.login },
      { ...h.clock.deps, totpKey: TOTP_KEY },
    );
    expect(disabled).toEqual({ ok: true });
    const before = await auditOf(account.accountId);
    const res = await askAccess(h, cookie, restaurantA.tenantId, codeOf(h, account));
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
    expect(h.issued).toHaveLength(1);
    expect((await accountState(account.accountId)).failures).toBe(0);
    expect(await auditOf(account.accountId)).toEqual(before);
    // Sitzung und offenes Ticket sind schon mit dieser Antwort weg; die Sitzungsprüfung ist hier ja ersetzt.
    expect(h.store.storedKeys()).toEqual([]);
    expect((await operatorGet(h, '/session', cookie)).statusCode).toBe(401);
  });
});

describe('a request that names no customer or does not come from the app', () => {
  it.each([
    ['no code', '{}'],
    ['a code that is too long', JSON.stringify({ code: '1'.repeat(17) })],
    ['a code that is a number', '{"code":246810}'],
    ['a field too many', '{"code":"246810","tenant_id":"erfunden"}'],
    ['no body', ''],
    ['broken JSON', '{"code":'],
  ])('answers 400 to %s, even for an unknown restaurant', async (_label, rawBody) => {
    const h = harness();
    const session = await signedIn(h);
    for (const tenantId of [restaurantA.tenantId, randomUUID()]) {
      const res = await askAccess(h, session.cookie, tenantId, '', { rawBody });
      expect(res.statusCode).toBe(400);
    }
    expect(h.store.storedKeys()).toEqual([]);
    expect((await accountState(session.account.accountId)).failures).toBe(0);
    await ticketFor(h, session, restaurantA.tenantId);
  });

  it('answers 404 for a restaurant outside the directory and uses up no code', async () => {
    const h = harness();
    const session = await signedIn(h);
    const { account, cookie } = session;
    // Eines gibt es, aber es steht nicht im Verzeichnis.
    const unlisted = await seedTenant(migrator, { name: 'Test-Pizzeria Ungelistet (erfunden)' });
    for (const tenantId of [
      randomUUID(),
      unlisted.id,
      'pizzeria-erfunden',
      `${restaurantA.tenantId}x`,
    ]) {
      for (const code of [codeOf(h, account), wrongCodeOf(h, account)]) {
        const res = await askAccess(h, cookie, tenantId, code);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual(NOT_FOUND);
      }
    }
    expect(h.store.storedKeys()).toEqual([]);
    expect((await accountState(account.accountId)).failures).toBe(0);
    await ticketFor(h, session, restaurantA.tenantId);
  });

  // Geleert wird der Name nur, wenn das Restaurant gelöscht ist: Es bleibt in der Liste, aber es gibt nichts zu betreten.
  it('answers 404 for a deleted restaurant and does not offer the way', async () => {
    const h = harness();
    const session = await signedIn(h);
    const gone = await seedDirectoryRestaurant(migrator, 'Test-Pizzeria Gelöscht (erfunden)');
    expect(await clearTenantDirectoryName(migrator, gone.tenantId)).toEqual({ ok: true });
    const shown = await operatorGet(h, `/customers/${gone.tenantId}`, session.cookie);
    expect(shown.statusCode).toBe(200);
    expect(shown.json()).not.toHaveProperty('can_enter');
    const code = codeOf(h, session.account);
    const res = await askAccess(h, session.cookie, gone.tenantId, code);
    expect(res.statusCode).toBe(404);
    expect(h.store.storedKeys()).toEqual([]);
    await ticketFor(h, session, restaurantA.tenantId);
  });

  it.each<[string, AccessRequest]>([
    ['the restaurant origin', { origin: RESTAURANT_ORIGIN }],
    [
      'the restaurant origin of the same site',
      { origin: RESTAURANT_ORIGIN, secFetchSite: 'same-site' },
    ],
    ['a strange origin', { origin: 'https://fremd.test', secFetchSite: 'cross-site' }],
    ['the origin null', { origin: 'null' }],
    ['no origin', { origin: null }],
    ['a request from another page of the same site', { secFetchSite: 'same-site' }],
  ])('answers 403 to %s and uses up no code', async (_label, request) => {
    const h = harness();
    const session = await signedIn(h);
    const code = codeOf(h, session.account);
    const res = await askAccess(h, session.cookie, restaurantA.tenantId, code, request);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
    expect(h.store.storedKeys()).toEqual([]);
    await ticketFor(h, session, restaurantA.tenantId);
  });

  it('never issues a ticket for GET or HEAD, nor under the restaurant host name', async () => {
    const h = harness();
    const session = await signedIn(h);
    const code = codeOf(h, session.account);
    for (const method of ['GET', 'HEAD'] as const) {
      const path = `/customers/${restaurantA.tenantId}/access`;
      for (const url of [path, `${path}?code=${code}`]) {
        expect((await operatorGet(h, url, session.cookie, method)).statusCode).toBe(404);
      }
    }
    for (const origin of [OPERATOR_ORIGIN, RESTAURANT_ORIGIN]) {
      const res = await askAccess(h, session.cookie, restaurantA.tenantId, code, {
        host: RESTAURANT_HOST,
        origin,
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    }
    expect(h.store.storedKeys()).toEqual([]);
    await ticketFor(h, session, restaurantA.tenantId);
  });
});

describe('a key that does not open the secret of the account', () => {
  it('answers 503, reports it like the sign-in and counts nothing', async () => {
    const h = harness();
    const { account, cookie } = await signedIn(h);
    // Wie nach einem gewechselten Schlüssel: Das Geheimnis liegt unter einem anderen in der Datenbank.
    const otherKey = Buffer.alloc(32, 0x11);
    const sealed = sealTotpSecret(account.secret, account.accountId, otherKey, h.clock.deps);
    await withOperator((tx) =>
      tx.execute(
        sql`update operator_accounts set totp_secret_enc = ${sealed} where id = ${account.accountId}`,
      ),
    );
    const res = await askAccess(h, cookie, restaurantA.tenantId, codeOf(h, account));
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'unavailable' });
    expect(h.store.storedKeys()).toEqual([]);
    expect((await accountState(account.accountId)).failures).toBe(0);
    expect((await auditOf(account.accountId)).at(-1)).toBe('operator.sign_in_key_mismatch');
    expect(h.reports).toEqual([
      expect.objectContaining({ kind: 'server.unexpected', error_type: 'OperatorTotpKeyMismatch' }),
    ]);
    expect(h.logLines.filter((l) => l.includes('operator.totp_key_mismatch'))).toHaveLength(1);
    const written = JSON.stringify(h.reports) + h.logLines.join('');
    for (const secret of [account.accountId, account.login, SOURCE]) {
      expect(written).not.toContain(secret);
    }
  });
});

describe('the switch', () => {
  it('shows the way on the customer only while it is on', async () => {
    const on = harness();
    const off = harness({ access: false });
    const path = `/customers/${restaurantA.tenantId}`;
    const shown = await operatorGet(on, path, (await signedIn(on)).cookie);
    const hidden = await operatorGet(off, path, (await signedIn(off)).cookie);
    expect([shown.statusCode, hidden.statusCode]).toEqual([200, 200]);
    const { customer } = OperatorCustomerResponseSchema.parse(hidden.json());
    expect(customer.tenant_id).toBe(restaurantA.tenantId);
    expect(hidden.json()).toEqual({ customer });
    expect(shown.json()).toEqual({ customer, can_enter: true });
  });

  it('makes the way an unknown one while it is off', async () => {
    const on = harness();
    await ticketFor(on, await signedIn(on), restaurantA.tenantId);

    const off = harness({ access: false });
    const { account, cookie } = await signedIn(off);
    const res = await askAccess(off, cookie, restaurantA.tenantId, codeOf(off, account));
    const unknown = await off.app.inject({
      method: 'POST',
      url: `${accessPath(restaurantA.tenantId)}-erfunden`,
      remoteAddress: SOURCE,
      headers: {
        host: OPERATOR_HOST,
        origin: OPERATOR_ORIGIN,
        'content-type': 'application/json',
        cookie,
      },
      payload: '{"code":"246810"}',
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(NOT_FOUND);
    expect(`${unknown.statusCode} ${unknown.body}`).toBe(`${res.statusCode} ${res.body}`);
    expect((await accountState(account.accountId)).failures).toBe(0);
  });
});

// Regel 8: Weder Ticket noch Code, Name oder Konto stehen in einer Logzeile, auch nicht auf den gesprächigen Stufen.
describe('log lines of the way', () => {
  it.each(['info', 'debug'] as const)('carry no secret on level %s', async (logLevel) => {
    const h = harness({ logLevel });
    const session = await signedIn(h);
    const { account, cookie } = session;
    const codes = [codeOf(h, account)];
    const answer = await ticketFor(h, session, restaurantA.tenantId);
    expect((await redeem(h, answer)).statusCode).toBe(303);
    await operatorGet(h, `/customers/${restaurantA.tenantId}`, cookie);
    h.clock.advance(STEP_MS);
    codes.push(codeOf(h, account), wrongCodeOf(h, account));
    await askAccess(h, cookie, randomUUID(), codeOf(h, account));
    await askAccess(h, cookie, restaurantA.tenantId, '', { rawBody: '{"code":246810}' });
    for (let i = 0; i < 5; i += 1) {
      await askAccess(h, cookie, restaurantA.tenantId, wrongCodeOf(h, account));
    }
    expect((await accountState(account.accountId)).locked).toBe(true);

    const text = h.logLines.join('\n');
    // Der Weg selbst steht im Log, sonst bewiese das Fehlen der Werte nichts.
    expect(text).toContain('/access');
    for (const secret of [
      answer.ticket,
      restaurantA.name,
      account.accountId,
      account.login,
      cookie.slice(OPERATOR_COOKIE.length + 1),
    ]) {
      expect(text).not.toContain(secret);
    }
    // Sechs Ziffern stehen auch mitten in Zeitangaben; gemeint ist der Code als eigene Zahl.
    for (const code of codes) expect(text).not.toMatch(new RegExp(`(?<!\\d)${code}(?!\\d)`));
  });
});
