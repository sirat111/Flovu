import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperatorAccount, resetOperatorPassword } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { manualTicker, type ManualTicker } from '../helpers/manual-ticker.js';

// Beginn und Ende des Zugriffs auf den Betrieb eines Restaurants stehen wirklich im Betreiber-Protokoll (ADR 0075
// Punkt 4, Nachtrag 2026-12-14 Punkt 5), gegen echtes PostgreSQL. Geschrieben wird über den echten Weg der
// Einhängestelle: Betreiber-Code mit `withOperator` (Rolle `fluvo_operator`), nie `withTenant`. Kein Ersatz für das
// Schreiben, außer im letzten Block, der ein scheiterndes Ende zeigt. Konten, Anmeldung und Kontoprüfung sind echt.
//
// Die Zeit eines Eintrags setzt die Datenbank (`occurred_at default now()`); die Rolle darf die Spalte nicht schreiben,
// damit niemand einen Eintrag zurückdatiert. Geprüft wird deshalb, dass sie zwischen den Uhren der Datenbank vor und
// nach dem Schritt liegt, nicht die hereingereichte Uhr der App.
//
// Zwei erfundene Restaurants A und B; erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const OPERATOR_COOKIE = '__Host-flovu_operator';
const SOURCE = '198.51.100.51';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 03';
const OTHER_TEST_PASSWORD = 'anderes erfundenes Passwort 04';
const START = new Date('2026-12-09T10:00:00.000Z');
const STEP_MS = 30 * 1000;

interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly ticks: ManualTicker;
  readonly logLines: string[];
}

interface AccessRow {
  readonly action: string;
  readonly customer_tenant_id: string;
}

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
const opened: FastifyInstance[] = [];

function harness(
  audit?: (entry: {
    event: 'started' | 'ended';
    accountId: string;
    tenantId: string;
  }) => Promise<void>,
): Harness {
  const clock = movableClock(START);
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const ticks = manualTicker();
  const logLines: string[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'warn', stream: { write: (line: string) => void logLines.push(line) } },
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      customerAccess: {
        restaurantOrigin: `https://${RESTAURANT_HOST}`,
        store,
        sweep: { ticker: ticks.ticker },
        ...(audit === undefined ? {} : { audit }),
      },
    },
  });
  opened.push(app);
  return { app, clock, store, ticks, logLines };
}

async function createAccount(clock: MovableClock): Promise<Account> {
  const login = `op.${randomUUID().slice(0, 8)}`;
  const secret = randomBytes(20);
  const result = await createOperatorAccount(
    {
      login,
      password: TEST_PASSWORD,
      secret,
      code: totpCodeAt(secret, totpStepAt(clock.deps.now())),
    },
    { ...clock.deps, totpKey: TOTP_KEY },
  );
  if (!result.ok) throw new Error(`test account not created: ${result.reason}`);
  clock.advance(STEP_MS * 2);
  return { accountId: result.accountId, login, secret };
}

async function credentialsMarkOf(accountId: string): Promise<string> {
  const result = await withOperator((tx) =>
    tx.execute<{ mark: string }>(
      sql`select credentials_changed_at::text as mark from operator_accounts where id = ${accountId}`,
    ),
  );
  const mark = result.rows[0]?.mark;
  if (mark === undefined) throw new Error('test setup: account row missing');
  return mark;
}

async function issueTicket(h: Harness, account: Account, tenantId: string): Promise<string> {
  return h.store.issueTicket(
    {
      accountId: account.accountId,
      tenantId,
      credentialsMark: await credentialsMarkOf(account.accountId),
    },
    h.clock.deps.now(),
  );
}

function redeem(h: Harness, ticket: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/redeem',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: ORIGIN,
      'sec-fetch-site': 'same-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: `ticket=${encodeURIComponent(ticket)}`,
  });
}

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

function accessCookieOf(res: LightMyRequestResponse): string {
  const cookie = setCookies(res).find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error(`no access cookie set (status ${res.statusCode})`);
  return cookie.split(';', 1)[0] ?? '';
}

async function enter(h: Harness, account: Account, tenantId: string): Promise<string> {
  const res = await redeem(h, await issueTicket(h, account, tenantId));
  expect(res.statusCode).toBe(303);
  return accessCookieOf(res);
}

function readSession(h: Harness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/session',
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie },
  });
}

function signInRequest(
  h: Harness,
  account: Account,
  cookie?: string,
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(cookie === undefined ? {} : { cookie }),
    },
    payload: JSON.stringify({
      login: account.login,
      password: TEST_PASSWORD,
      code: totpCodeAt(account.secret, totpStepAt(h.clock.deps.now())),
    }),
  });
}

async function signIn(h: Harness, account: Account): Promise<string> {
  const res = await signInRequest(h, account);
  expect(res.statusCode).toBe(204);
  const cookie = setCookies(res).find((c) => c.startsWith(`${OPERATOR_COOKIE}=`));
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return cookie.split(';', 1)[0] ?? '';
}

function signOut(h: Harness, operatorCookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session/end',
    remoteAddress: SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      cookie: operatorCookie,
    },
  });
}

// Beginn und Ende eines Kontos in der Reihenfolge des Protokolls, gelesen als Betreiber-Rolle.
async function accessEntriesOf(accountId: string): Promise<AccessRow[]> {
  const result = await withOperator((tx) =>
    tx.execute<AccessRow>(
      sql`select action, customer_tenant_id::text as customer_tenant_id from operator_audit_log
           where account_id = ${accountId}
             and action in ('operator.customer_access_started', 'operator.customer_access_ended')
           order by seq`,
    ),
  );
  return result.rows;
}

const startedIn = (tenantId: string): AccessRow => ({
  action: 'operator.customer_access_started',
  customer_tenant_id: tenantId,
});
const endedIn = (tenantId: string): AccessRow => ({
  action: 'operator.customer_access_ended',
  customer_tenant_id: tenantId,
});

async function databaseNow(): Promise<string> {
  const result = await withOperator((tx) =>
    tx.execute<{ at: string }>(sql`select clock_timestamp()::text as at`),
  );
  const at = result.rows[0]?.at;
  if (at === undefined) throw new Error('no database time');
  return at;
}

// Zeilen je Restaurant-Tabelle (jede Tabelle mit `tenant_id`, `order_events` eingeschlossen), gelesen unter dem
// Restaurant-Kontext. Der Tabellenname kommt aus dem Katalog und wird in der Datenbank mit `%I` eingesetzt.
async function restaurantRows(tenantId: string): Promise<Record<string, number>> {
  return runAsTenant(migrator, tenantId, async () => {
    const result = await migrator.query<{ table_name: string; n: string }>(
      `select c.table_name,
              (xpath('/row/n/text()',
                     query_to_xml(format('select count(*) as n from public.%I', c.table_name),
                                  false, true, '')))[1]::text as n
         from information_schema.columns c
         join information_schema.tables t
           on t.table_schema = c.table_schema and t.table_name = c.table_name
        where c.table_schema = 'public' and c.column_name = 'tenant_id'
          and t.table_type = 'BASE TABLE'
        order by c.table_name`,
    );
    return Object.fromEntries(result.rows.map((row) => [row.table_name, Number(row.n)]));
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Protokoll A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Protokoll B (erfunden)' })).id;
});

afterAll(async () => {
  for (const app of opened) await app.close();
  await closeQuietly(migrator);
});

describe('the start of an operator access in operator_audit_log', () => {
  it('stands there once with account and restaurant, for two accounts in two restaurants', async () => {
    const h = harness();
    const first = await createAccount(h.clock);
    const second = await createAccount(h.clock);
    await enter(h, first, tenantA);
    await enter(h, second, tenantB);
    expect(await accessEntriesOf(first.accountId)).toEqual([startedIn(tenantA)]);
    expect(await accessEntriesOf(second.accountId)).toEqual([startedIn(tenantB)]);
  });

  // Nur Handlung, Konto, Weg und Restaurant; keine Adresse des Anfragenden, kein Ticket, kein Sitzungswert. Die Zeit
  // setzt die Datenbank.
  it('holds nothing but action, account, way, restaurant and the time of the database', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const ticket = await issueTicket(h, account, tenantA);
    const before = await databaseNow();
    const res = await redeem(h, ticket);
    expect(res.statusCode).toBe(303);
    const after = await databaseNow();
    const cookie = accessCookieOf(res);
    const result = await withOperator((tx) =>
      tx.execute<{ fields: Record<string, unknown>; in_window: boolean; text: string }>(
        sql`select to_jsonb(l) - 'seq' - 'occurred_at' as fields,
                   l.occurred_at between ${before}::timestamptz and ${after}::timestamptz as in_window,
                   to_jsonb(l)::text as text
              from operator_audit_log l
             where l.account_id = ${account.accountId}
               and l.action = 'operator.customer_access_started'`,
      ),
    );
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0];
    expect(row?.fields).toEqual({
      action: 'operator.customer_access_started',
      account_id: account.accountId,
      via: 'web',
      customer_tenant_id: tenantA,
      changed_fields: null,
      // Den Grund nennt nur ein Ende (Migration 0072).
      end_reason: null,
    });
    expect(row?.in_window).toBe(true);
    for (const secret of [ticket, cookie.slice(STAFF_ACCESS_COOKIE_NAME.length + 1), SOURCE]) {
      expect(row?.text).not.toContain(secret);
    }
  });
});

describe('the end of an operator access in operator_audit_log', () => {
  it('follows the end of A before the start of B when the same account enters B', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    await enter(h, account, tenantA);
    await enter(h, account, tenantB);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
      startedIn(tenantB),
    ]);
  });

  it('stands there once on operator sign-out', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    await enter(h, account, tenantA);
    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
  });

  it('does not stand there on sign-out when only a ticket was open', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const open = await issueTicket(h, account, tenantA);
    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    expect((await redeem(h, open)).statusCode).toBe(401);
    expect(await accessEntriesOf(account.accountId)).toEqual([]);
    // Gegenprobe im selben Ablauf: Ein eingelöstes Ticket hätte einen Beginn geschrieben.
    await enter(h, account, tenantB);
    expect(await accessEntriesOf(account.accountId)).toEqual([startedIn(tenantB)]);
  });

  it('stands there once on a new operator sign-in over the session brought along', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    await enter(h, account, tenantA);
    h.clock.advance(STEP_MS * 2);
    expect((await signInRequest(h, account, operatorCookie)).statusCode).toBe(204);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
  });

  // Zwei Wege treffen dieselbe Sitzung: Der Wächter der Betreiber-Sitzung beendet sie, danach schlägt auch die
  // Kontoprüfung der Zugriffs-Sitzung fehl. Es bleibt bei einem Ende.
  it('stands there once when the operator guard drops the session, even if the access is used afterwards', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const cookie = await enter(h, account, tenantA);
    expect(
      await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      ),
    ).toEqual({ ok: true });
    const dropped = await h.app.inject({
      method: 'GET',
      url: '/api/operator/session',
      remoteAddress: SOURCE,
      headers: { host: OPERATOR_HOST, cookie: operatorCookie },
    });
    expect(dropped.statusCode).toBe(401);
    expect((await readSession(h, cookie)).statusCode).toBe(401);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
  });

  it('stands there once when the account is locked and the access is used', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const cookie = await enter(h, account, tenantB);
    await withOperator((tx) =>
      tx.execute(
        sql`update operator_accounts set locked_at = now() where id = ${account.accountId}`,
      ),
    );
    expect((await readSession(h, cookie)).statusCode).toBe(401);
    expect((await readSession(h, cookie)).statusCode).toBe(401);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantB),
      endedIn(tenantB),
    ]);
  });

  it('stands there once when the sweep finds the session run idle', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    await enter(h, account, tenantA);
    await h.app.ready();
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
  });
});

// Beginn und Ende stehen außer im Betreiber-Protokoll im Event-Log des jeweiligen Restaurants (`operator.entered/left`,
// ADR 0075 Punkt 4), je Ereignis mit seiner Zeile im Ausgang (ADR 0056). Sonst entsteht in keiner Tabelle der
// Restaurants etwas.
describe('restaurant tables during an operator access', () => {
  // Die Ereignisse eines Restaurants, die seit `known` dazugekommen sind, in der Reihenfolge des Schreibens.
  async function newEvents(tenantId: string, known: ReadonlySet<string> = new Set()) {
    return runAsTenant(migrator, tenantId, async () => {
      const result = await migrator.query<{ id: string; type: string; actor: string }>(
        'select id::text as id, type, actor from order_events order by occurred_at, id',
      );
      return result.rows.filter((row) => !known.has(row.id));
    });
  }
  const idsOf = async (tenantId: string) => new Set((await newEvents(tenantId)).map((e) => e.id));
  const access = (type: 'entered' | 'left', by: Account) => ({
    type: `operator.${type}`,
    actor: `operator:${by.accountId}`,
  });
  // Die Zeilenzahlen von vorher, gewachsen nur um die Ereignisse und ihre Zeilen im Ausgang.
  const withEvents = (before: Record<string, number>, added: number): Record<string, number> => ({
    ...before,
    order_events: (before['order_events'] ?? 0) + added,
    event_dispatch: (before['event_dispatch'] ?? 0) + added,
  });

  it('gain only the operator.entered/left entries of their own restaurant from entering, switching, reading, signing out and the sweep', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const other = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const beforeA = await restaurantRows(tenantA);
    const beforeB = await restaurantRows(tenantB);
    const knownA = await idsOf(tenantA);
    const knownB = await idsOf(tenantB);
    expect(Object.keys(beforeA)).toContain('order_events');
    expect(Object.keys(beforeA)).toContain('event_dispatch');

    const inA = await enter(h, account, tenantA);
    expect((await readSession(h, inA)).statusCode).toBe(200);
    const inB = await enter(h, account, tenantB);
    expect((await readSession(h, inB)).statusCode).toBe(200);
    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    await enter(h, other, tenantA);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();

    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
      startedIn(tenantB),
      endedIn(tenantB),
    ]);
    expect(await accessEntriesOf(other.accountId)).toEqual([startedIn(tenantA), endedIn(tenantA)]);
    const writtenA = await newEvents(tenantA, knownA);
    const writtenB = await newEvents(tenantB, knownB);
    expect(writtenA.map(({ type, actor }) => ({ type, actor }))).toEqual([
      access('entered', account),
      access('left', account),
      access('entered', other),
      access('left', other),
    ]);
    expect(writtenB.map(({ type, actor }) => ({ type, actor }))).toEqual([
      access('entered', account),
      access('left', account),
    ]);
    expect(await restaurantRows(tenantA)).toEqual(withEvents(beforeA, writtenA.length));
    expect(await restaurantRows(tenantB)).toEqual(withEvents(beforeB, writtenB.length));
  });
});

// Sicherheit vor Protokoll: Lässt sich das Ende nicht schreiben, ist der Zugriff trotzdem beendet, das Abmelden gelingt
// und steht selbst im Protokoll, und der Fehler fällt im Log laut auf. Nur hier ist das Schreiben ersetzt.
describe('an end entry that cannot be written on operator sign-out', () => {
  it('still signs out with 204, ends the access and logs the failure', async () => {
    const realWrites: { event: string; tenantId: string }[] = [];
    const h = harness(async (entry) => {
      if (entry.event === 'ended') throw new Error('erfundene Stoerung im Protokoll 0302');
      realWrites.push({ event: entry.event, tenantId: entry.tenantId });
    });
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const cookie = await enter(h, account, tenantA);
    expect(realWrites).toEqual([{ event: 'started', tenantId: tenantA }]);

    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    expect((await readSession(h, cookie)).statusCode).toBe(401);
    const signedOut = await withOperator((tx) =>
      tx.execute<{ n: string }>(
        sql`select count(*)::text as n from operator_audit_log
             where account_id = ${account.accountId} and action = 'operator.signed_out'`,
      ),
    );
    expect(signedOut.rows[0]?.n).toBe('1');
    const failures = h.logLines.filter((line) => line.includes('"staff_access.audit_failed"'));
    expect(failures).toHaveLength(1);
    expect(JSON.parse(failures[0] ?? '')).toMatchObject({ level: 50, audit_event: 'ended' });
    expect(h.logLines.join('\n')).not.toContain('erfundene Stoerung im Protokoll 0302');
  });
});
