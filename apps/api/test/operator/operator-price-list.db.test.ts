import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import {
  appendPriceListVersion,
  findPriceListVersionOn,
  latestPriceListVersionId,
  listPriceListVersions,
  type OperatorTx,
  sql,
  withOperator,
} from '@fluvo/db/operator';
import {
  CreatePriceListVersionResponseSchema,
  OperatorPriceListOnDateResponseSchema,
  type OperatorPriceListResponse,
  OperatorPriceListResponseSchema,
  type PriceListTerms,
  type PriceListVersion,
} from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { withPriceListStatus } from '../../src/operator/areas/price-list-rules.js';
import { movableClock } from '../helpers/clock.js';

// Preisliste des Betreiber-Bereichs: `GET /api/operator/price-list`, `GET …/effective?on=` und `POST …/price-list`
// (ADR 0069), hinter Rechnername, Herkunft und Sitzung (ADR 0071). Gegen echtes PostgreSQL.
//
// Fassungen lassen sich nicht löschen, und die Tabelle teilen sich alle Tests. Die Uhr steht deshalb in einem
// zufälligen, weit entfernten Jahr, und gezählt wird nur, was dieser Lauf selbst angelegt hat. Alle Beträge und Sätze
// sind erkennbar erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const COOKIE_NAME = '__Host-flovu_operator';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 07';
const STEP_MS = 30 * 1000;
const BAD_REQUEST = { error: 'bad_request' };

// Drei Jahre je Lauf: eines für die meisten Fälle, zwei für die Tagesgrenze.
const YEAR = 2100 + 3 * randomInt(900);
const TODAY = `${YEAR}-03-10`;
const YESTERDAY = `${YEAR}-03-09`;
const TOMORROW = `${YEAR}-03-11`;

function terms(validFrom: string, change: Partial<PriceListTerms> = {}): PriceListTerms {
  return {
    valid_from: validFrom,
    commission_rate_bp: 123,
    setup_fee_cents: 7777,
    module_prices_cents: {
      base: 1111,
      kitchen: 2222,
      kitchen_station: 0,
      driver: 3333,
      website: 4444,
      phone_ai: 5555,
      whatsapp: 6666,
    },
    ...change,
  };
}

interface Harness {
  readonly app: FastifyInstance;
  readonly logLines: string[];
  readonly accountId: string;
  readonly cookie: string;
}

// App mit angemeldetem Betreiber, deren Uhr nach der Anmeldung genau auf `at` steht.
async function signedInAt(at: string): Promise<Harness> {
  const clock = movableClock(new Date(new Date(at).getTime() - 2 * STEP_MS));
  const logLines: string[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY },
  });
  const login = `op.${randomUUID().slice(0, 8)}`;
  const secret = randomBytes(20);
  const code = () => totpCodeAt(secret, totpStepAt(clock.deps.now()));
  const created = await createOperatorAccount(
    { login, password: TEST_PASSWORD, secret, code: code() },
    { ...clock.deps, totpKey: TOTP_KEY },
  );
  if (!created.ok) throw new Error(`test account not created: ${created.reason}`);
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht.
  clock.advance(2 * STEP_MS);
  const res = await app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: '198.51.100.7',
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({ login, password: TEST_PASSWORD, code: code() }),
  });
  if (res.statusCode !== 204) throw new Error(`test sign-in failed: ${res.statusCode}`);
  const cookie = [res.headers['set-cookie']]
    .flat()
    .find((c) => c?.startsWith(`${COOKIE_NAME}=`))
    ?.split(';', 1)[0];
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return { app, logLines, accountId: created.accountId, cookie };
}

function get(
  h: Harness,
  path: string,
  options: { cookie?: string | null; host?: string } = {},
): Promise<LightMyRequestResponse> {
  const cookie = options.cookie === undefined ? h.cookie : options.cookie;
  return h.app.inject({
    method: 'GET',
    url: `/api/operator/price-list${path}`,
    headers: { host: options.host ?? OPERATOR_HOST, ...(cookie === null ? {} : { cookie }) },
  });
}

function post(
  h: Harness,
  payload: unknown,
  options: { cookie?: string | null; host?: string; origin?: string | null } = {},
): Promise<LightMyRequestResponse> {
  const cookie = options.cookie === undefined ? h.cookie : options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/price-list',
    headers: {
      host: options.host ?? OPERATOR_HOST,
      'content-type': 'application/json',
      ...(origin === null ? {} : { origin }),
      ...(cookie === null ? {} : { cookie }),
    },
    payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

async function latestId(h: Harness): Promise<string | null> {
  return (await listed(h)).latest_version_id;
}

// Eine neue Fassung auf dem gerade geltenden Stand; `terms` darf für die Ablehnungen auch Unsinn sein.
async function create(
  h: Harness,
  wanted: unknown,
  options: Parameters<typeof post>[2] = {},
): Promise<LightMyRequestResponse> {
  return post(h, { expected_version_id: await latestId(h), terms: wanted }, options);
}

async function created(h: Harness, wanted: PriceListTerms): Promise<PriceListVersion> {
  const res = await create(h, wanted);
  expect(res.statusCode).toBe(201);
  return CreatePriceListVersionResponseSchema.parse(res.json()).version;
}

async function listed(h: Harness): Promise<OperatorPriceListResponse> {
  const res = await get(h, '');
  expect(res.statusCode).toBe(200);
  return OperatorPriceListResponseSchema.parse(res.json());
}

// Alle Fassungen und das ganze Protokoll: Die Dateien dieser Gruppe laufen nacheinander.
async function rowCounts(): Promise<unknown> {
  const result = await withOperator((tx) =>
    tx.execute(
      sql`select (select count(*)::int from operator_price_list_versions) as versions,
                 (select count(*)::int from operator_audit_log) as audit`,
    ),
  );
  return result.rows[0];
}

class RolledBack extends Error {}

async function rolledBack(fn: (tx: OperatorTx) => Promise<void>): Promise<void> {
  try {
    await withOperator(async (tx) => {
      await fn(tx);
      throw new RolledBack();
    });
  } catch (error) {
    if (!(error instanceof RolledBack)) throw error;
  }
}

describe('operator price list ways', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await signedInAt(`${TODAY}T10:00:00.000Z`);
  });

  afterAll(async () => {
    await h?.app.close();
  });

  describe('are guarded', () => {
    it.each([
      ['no cookie', null],
      ['an unknown cookie', `${COOKIE_NAME}=${randomBytes(32).toString('base64url')}`],
    ])('by the session: 401 with %s, for valid and invalid input alike', async (_label, cookie) => {
      const before = await rowCounts();
      const answers = [
        await get(h, '', { cookie }),
        await get(h, `/effective?on=${TODAY}`, { cookie }),
        await get(h, '/effective?on=unsinn', { cookie }),
        await create(h, terms(TODAY), { cookie }),
        await post(h, { unsinn: true }, { cookie }),
      ];
      for (const res of answers) {
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'unauthorized' });
      }
      expect(await rowCounts()).toEqual(before);
    });

    it.each([
      ['a foreign origin', 'https://app.flovu.test'],
      ['no origin', null],
    ])('by the origin: 403 for a new version with %s, even with a session', async (_l, origin) => {
      const before = await rowCounts();
      const res = await create(h, terms(TODAY), { origin });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden_origin' });
      expect(await rowCounts()).toEqual(before);
    });

    it('by the host name: 404 under the restaurant name, even with a session', async () => {
      const before = await rowCounts();
      const host = RESTAURANT_HOST;
      for (const res of [
        await get(h, '', { host }),
        await get(h, `/effective?on=${TODAY}`, { host }),
        await create(h, terms(TODAY), { host }),
      ]) {
        expect(res.statusCode).toBe(404);
      }
      expect(await rowCounts()).toEqual(before);
    });

    it.each(['PUT', 'PATCH', 'DELETE'] as const)('and offer no %s', async (method) => {
      const version = await created(h, terms(TODAY));
      for (const path of ['', `/${version.id}`]) {
        const res = await h.app.inject({
          method,
          url: `/api/operator/price-list${path}`,
          headers: {
            host: OPERATOR_HOST,
            origin: ORIGIN,
            'content-type': 'application/json',
            cookie: h.cookie,
          },
          payload: JSON.stringify(terms(TODAY)),
        });
        expect(res.statusCode).toBe(404);
      }
    });
  });

  describe('a new version', () => {
    it('is answered with 201 and everything the operator entered', async () => {
      const wanted = terms(TOMORROW);
      const res = await create(h, wanted);
      expect(res.statusCode).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      const { version } = CreatePriceListVersionResponseSchema.parse(res.json());
      expect(version).toEqual({
        ...wanted,
        id: version.id,
        created_at: version.created_at,
        status: 'upcoming',
      });
    });

    it('that starts today is in force at once and shows first among those of today', async () => {
      const version = await created(h, terms(TODAY, { setup_fee_cents: 8888 }));
      expect(version.status).toBe('current');
      const list = await listed(h);
      expect(list.today).toBe(TODAY);
      expect(list.versions.filter((v) => v.status === 'current')).toEqual([version]);
    });

    it('with the same date replaces the earlier one, which stays in the list', async () => {
      const day = `${YEAR}-05-01`;
      const wrong = await created(h, terms(day));
      const right = await created(h, terms(day, { commission_rate_bp: 234 }));
      const { versions } = await listed(h);
      expect(versions.filter((v) => v.valid_from === day)).toEqual([
        right,
        { ...wrong, status: 'superseded' },
      ]);
    });

    it('leaves exactly one audit entry with the account of the session', async () => {
      const own = () =>
        withOperator((tx) =>
          tx.execute(
            sql`select action, via, customer_tenant_id from operator_audit_log
                 where account_id = ${h.accountId} and action = 'operator.price_list_versioned'`,
          ),
        );
      const before = (await own()).rows.length;
      await created(h, terms(TOMORROW));
      const after = (await own()).rows;
      expect(after).toHaveLength(before + 1);
      expect(after.at(-1)).toEqual({
        action: 'operator.price_list_versioned',
        via: 'web',
        customer_tenant_id: null,
      });
    });

    const prices = terms(TODAY).module_prices_cents;
    const { whatsapp: _whatsapp, ...withoutWhatsapp } = prices;
    const changed = (change: Record<string, unknown>) => ({ ...terms(TODAY), ...change });
    it.each([
      ['a missing module', changed({ module_prices_cents: withoutWhatsapp })],
      ['an unknown module', changed({ module_prices_cents: { ...prices, erfunden: 1111 } })],
      ['a fraction of a cent', changed({ module_prices_cents: { ...prices, base: 11.11 } })],
      ['a negative price', changed({ module_prices_cents: { ...prices, base: -1111 } })],
      ['a price as text', changed({ module_prices_cents: { ...prices, base: '1111' } })],
      ['a price above the limit', changed({ setup_fee_cents: 10_000_001 })],
      ['a rate above 100 percent', changed({ commission_rate_bp: 10_001 })],
      ['an additional field', changed({ account_id: randomUUID() })],
      ['an impossible date', changed({ valid_from: `${YEAR}-02-30` })],
      ['a date as number', changed({ valid_from: 20991231 })],
      ['an invalid date in the past', changed({ valid_from: '0000-01-01' })],
      ['a list', [terms(TODAY)]],
      ['null', null],
    ])('with %s is refused without the input and without a trace', async (_label, body) => {
      const before = await rowCounts();
      const res = await create(h, body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual(BAD_REQUEST);
      expect(await rowCounts()).toEqual(before);
    });

    // Ohne den gesehenen Stand weiß der Server nicht, ob die Eingabe eine fremde Änderung zurücknimmt.
    it.each<[string, (latest: string | null) => unknown]>([
      ['the terms alone', () => terms(TODAY)],
      ['no expected version', () => ({ terms: terms(TODAY) })],
      [
        'an expected version that is no id',
        () => ({ expected_version_id: '1', terms: terms(TODAY) }),
      ],
      [
        'an additional field',
        (latest) => ({
          expected_version_id: latest,
          terms: terms(TODAY),
          account_id: randomUUID(),
        }),
      ],
      ['a list', (latest) => [{ expected_version_id: latest, terms: terms(TODAY) }]],
      ['an empty body', () => ''],
      ['null', () => 'null'],
    ])('with %s as the body is refused without a trace', async (_label, body) => {
      const payload = body(await latestId(h));
      const before = await rowCounts();
      const res = await post(h, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual(BAD_REQUEST);
      expect(await rowCounts()).toEqual(before);
    });

    // Zwei Fenster, beide auf demselben Stand geöffnet.
    it('answers 409 to the second window, which would take back the change of the first', async () => {
      const seen = await latestId(h);
      const cheaper = terms(TOMORROW, { setup_fee_cents: 1010 });
      const first = await post(h, { expected_version_id: seen, terms: cheaper });
      expect(first.statusCode).toBe(201);
      const { version } = CreatePriceListVersionResponseSchema.parse(first.json());
      const before = await rowCounts();
      for (const expected of [seen, null, randomUUID()]) {
        const second = await post(h, { expected_version_id: expected, terms: terms(TOMORROW) });
        expect(second.statusCode).toBe(409);
        expect(second.json()).toEqual({ error: 'version_conflict' });
      }
      expect(await rowCounts()).toEqual(before);
      const list = await listed(h);
      expect(list.latest_version_id).toBe(version.id);
      expect(list.versions.find((v) => v.valid_from === TOMORROW)).toEqual(version);
    });

    it('in broken JSON is refused without the input', async () => {
      const before = await rowCounts();
      const res = await post(h, '{"setup_fee_cents": 7654321,');
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('7654321');
      expect(res.body).not.toContain('setup_fee');
      expect(await rowCounts()).toEqual(before);
    });

    it('cannot start yesterday', async () => {
      const before = await rowCounts();
      const res = await create(h, terms(YESTERDAY));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'valid_from_in_past' });
      expect(await rowCounts()).toEqual(before);
    });
  });

  describe('the version for a date', () => {
    it('changes exactly on the day the next one starts', async () => {
      const summer = await created(h, terms(`${YEAR}-06-01`));
      const autumn = await created(h, terms(`${YEAR}-09-01`));
      const on = async (date: string) => {
        const res = await get(h, `/effective?on=${date}`);
        expect(res.statusCode).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        return OperatorPriceListOnDateResponseSchema.parse(res.json());
      };
      const { status: _summer, ...summerStored } = summer;
      const { status: _autumn, ...autumnStored } = autumn;
      for (const [date, version] of [
        [`${YEAR}-06-01`, summerStored],
        [`${YEAR}-08-31`, summerStored],
        [`${YEAR}-09-01`, autumnStored],
        [`${YEAR}-09-02`, autumnStored],
      ] as const) {
        expect(await on(date)).toEqual({ on: date, version });
      }
    });

    // Vor dem ersten Tag, den die Tabelle zulässt, beginnt nie etwas.
    it('is null before the first version', async () => {
      const res = await get(h, '/effective?on=0001-01-01');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ on: '0001-01-01', version: null });
    });

    it.each([
      ['no date', ''],
      ['an empty date', '?on='],
      ['an impossible date', '?on=2026-02-30'],
      ['a year the database does not know', '?on=0000-01-01'],
      ['a German date', '?on=16.12.2026'],
      ['a date with a time', '?on=2026-12-16T00:00:00Z'],
      ['two dates', '?on=2026-12-16&on=2026-12-17'],
      ['the date under another name', '?date=2026-12-16'],
    ])('is refused for %s', async (_label, query) => {
      const res = await get(h, `/effective${query}`);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual(BAD_REQUEST);
    });
  });

  // Die Herkunftsprüfung gilt nicht für GET; ein GET mit Nebenwirkung wäre von einer fremden Seite auslösbar.
  it('reading writes nothing', async () => {
    await created(h, terms(TODAY));
    const before = await rowCounts();
    await get(h, '');
    await get(h, `/effective?on=${TODAY}`);
    await get(h, '/effective?on=0001-01-01');
    await get(h, '/effective?on=unsinn');
    expect(await rowCounts()).toEqual(before);
  });

  it('no amount and no rate reaches a log line', async () => {
    const before = h.logLines.length;
    const marked = terms(TODAY, { setup_fee_cents: 7654321, commission_rate_bp: 9753 });
    await created(h, marked);
    await create(h, { ...marked, setup_fee_cents: 76543210 });
    await create(h, { ...marked, valid_from: YESTERDAY });
    await get(h, '');
    await get(h, `/effective?on=${TODAY}`);
    const lines = h.logLines.slice(before);
    expect(lines.length).toBeGreaterThan(0);
    // Nur die Felder, die der Server selbst füllt, dürfen Zahlen tragen (Zeit, Dauer, Anfrage-Nummer); die
    // markierten Werte sind lang genug, um dort nicht zufällig aufzutauchen.
    const text = lines.join('\n');
    expect(text).not.toContain('7654321');
    expect(text).not.toContain('setup_fee');
    expect(text).not.toContain('commission_rate');
  });

  it('marks as current exactly the version the date query finds', async () => {
    await rolledBack(async (tx) => {
      for (const day of ['0050-03-01', '0050-01-01', '0050-01-01', '0050-06-01', '0050-03-01']) {
        const expectedVersionId = await latestPriceListVersionId(tx);
        const appended = { terms: terms(day), accountId: h.accountId, expectedVersionId };
        expect(await appendPriceListVersion(tx, appended)).toMatchObject({ ok: true });
      }
      const versions = await listPriceListVersions(tx);
      for (const day of [
        '0049-12-31',
        '0050-01-01',
        '0050-02-28',
        '0050-03-01',
        '0050-05-31',
        '0050-06-01',
        '0051-01-01',
      ]) {
        const current = withPriceListStatus(versions, day).filter((v) => v.status === 'current');
        const found = await findPriceListVersionOn(tx, day);
        expect(current).toEqual(found === null ? [] : [{ ...found, status: 'current' }]);
      }
    });
  });
});

// „Heute“ ist der Kalendertag in Deutschland zur hereingereichten Uhr, nicht der in UTC.
describe('the day changes at midnight in Berlin', () => {
  it.each([
    ['winter, 23:30 UTC', `${YEAR + 1}-01-10T23:30:00.000Z`, `${YEAR + 1}-01-11`],
    ['winter, 22:30 UTC', `${YEAR + 1}-02-10T22:30:00.000Z`, `${YEAR + 1}-02-10`],
    ['summer, 22:30 UTC', `${YEAR + 2}-07-10T22:30:00.000Z`, `${YEAR + 2}-07-11`],
  ])('%s', async (_label, at, today) => {
    const h = await signedInAt(at);
    try {
      expect((await listed(h)).today).toBe(today);
      const dayBefore = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
      const refused = await create(h, terms(dayBefore));
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error: 'valid_from_in_past' });
      expect((await created(h, terms(today))).status).toBe('current');
    } finally {
      await h.app.close();
    }
  });
});
