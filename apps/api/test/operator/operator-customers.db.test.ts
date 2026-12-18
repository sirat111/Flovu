import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { clearTenantDirectoryName, createTenant } from '@fluvo/db/maintenance';
import { sql, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  type OperatorCustomer,
  OperatorCustomerResponseSchema,
  OperatorCustomersResponseSchema,
} from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';

// Kundenliste des Betreiber-Bereichs: `GET /api/operator/customers` und `GET /api/operator/customers/:tenantId`
// (ADR 0069, Nachtrag 2026-12-10). Beide lesen nur das Verzeichnis der Restaurants, als `fluvo_operator` über alle
// Restaurants, und verlangen eine Betreiber-Sitzung (ADR 0071 Punkt 2). Der Name eines Restaurants gilt bis zur
// Klärung von Q98 als Personendatum: Er steht in der Antwort an den angemeldeten Betreiber, sonst nirgends. Gegen
// echtes PostgreSQL; die Datenbank teilen sich alle Tests, deshalb zählt hier nur, was dieser Test selbst angelegt
// hat. Namen und Kennungen sind erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const COOKIE_NAME = '__Host-flovu_operator';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 03';
const START = new Date('2026-12-10T10:00:00.000Z');
const CREATED = new Date('2026-12-01T09:00:00.000Z');
const STEP_MS = 30 * 1000;
const NOT_FOUND = { error: 'not_found' };

// Eindeutig je Lauf, damit „dieser Name steht nicht in der Antwort“ nichts Zufälliges trifft.
const RUN = randomUUID().slice(0, 8);
const NAME_ALPHA = `Kundenliste ${RUN} alpha (erfunden)`;
const NAME_AE = `Kundenliste ${RUN} Älter (erfunden)`;
const NAME_BETA = `Kundenliste ${RUN} Beta (erfunden)`;
const NAME_CLEARED = `Kundenliste ${RUN} Geleert (erfunden)`;

const NAME_CHECK = 'tenant_directory_name_ck';
const MIGRATION = fileURLToPath(
  new URL('../../../../packages/db/migrations/0060_tenant_directory.sql', import.meta.url),
);

function nameCheckStatement(): string {
  const statement = readFileSync(MIGRATION, 'utf8')
    .split('--> statement-breakpoint')
    .find((candidate) => candidate.includes(`ADD CONSTRAINT "${NAME_CHECK}"`));
  if (statement === undefined) throw new Error('migration 0060 carries no name check');
  return statement;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly logLines: string[];
  readonly accountId: string;
  readonly cookie: string;
}

async function signedInHarness(): Promise<Harness> {
  const clock = movableClock(START);
  const logLines: string[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY },
  });
  const login = `op.${randomUUID().slice(0, 8)}`;
  const secret = randomBytes(20);
  const created = await createOperatorAccount(
    {
      login,
      password: TEST_PASSWORD,
      secret,
      code: totpCodeAt(secret, totpStepAt(clock.deps.now())),
    },
    { ...clock.deps, totpKey: TOTP_KEY },
  );
  if (!created.ok) throw new Error(`test account not created: ${created.reason}`);
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht.
  clock.advance(STEP_MS * 2);
  const res = await app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: '198.51.100.7',
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({
      login,
      password: TEST_PASSWORD,
      code: totpCodeAt(secret, totpStepAt(clock.deps.now())),
    }),
  });
  if (res.statusCode !== 204) throw new Error(`test sign-in failed: ${res.statusCode}`);
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  const cookie = cookies.find((c) => c.startsWith(`${COOKIE_NAME}=`))?.split(';', 1)[0];
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return { app, clock, logLines, accountId: created.accountId, cookie };
}

function get(
  h: Harness,
  path: string,
  options: { cookie?: string | null; host?: string } = {},
): Promise<LightMyRequestResponse> {
  const cookie = options.cookie === undefined ? h.cookie : options.cookie;
  return h.app.inject({
    method: 'GET',
    url: `/api/operator/customers${path}`,
    headers: { host: options.host ?? OPERATOR_HOST, ...(cookie === null ? {} : { cookie }) },
  });
}

async function listed(h: Harness): Promise<OperatorCustomer[]> {
  const res = await get(h, '');
  expect(res.statusCode).toBe(200);
  return OperatorCustomersResponseSchema.parse(res.json()).customers;
}

describe('operator customer ways', () => {
  let migrator: DbClient;
  let h: Harness;
  let alpha: string;
  let ae: string;
  let beta: string;
  let cleared: string;
  let blank: string;
  let own: string[];

  async function createOrFail(name: string): Promise<string> {
    const result = await createTenant(
      migrator,
      randomUUID(),
      {
        name,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '05:00',
        transfer_phone: '+49 30 23125 909',
      },
      { now: () => CREATED, newId: () => randomUUID() },
    );
    if (!result.ok) throw new Error(`createTenant failed: ${result.error}`);
    return result.tenantId;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    // Bewusst nicht in der Reihenfolge der Namen angelegt.
    beta = await createOrFail(NAME_BETA);
    ae = await createOrFail(NAME_AE);
    alpha = await createOrFail(NAME_ALPHA);
    cleared = await createOrFail(NAME_CLEARED);
    expect(await clearTenantDirectoryName(migrator, cleared)).toEqual({ ok: true });
    // Eine Bestandszeile mit leerem Namen, wie sie der Nachtrag der Migration hinterlassen kann: ohne den CHECK
    // geschrieben, der danach so wiederkommt, wie die Migration ihn anlegt.
    blank = randomUUID();
    await runAsTenant(migrator, blank, async () => {
      await migrator.query(`alter table tenant_directory drop constraint ${NAME_CHECK}`);
      await migrator.query(
        `insert into tenant_directory (tenant_id, name, created_at) values ($1, '', $2)`,
        [blank, CREATED],
      );
      await migrator.query(nameCheckStatement());
    });
    own = [alpha, ae, beta, cleared, blank];
    h = await signedInHarness();
  });

  afterAll(async () => {
    await h?.app.close();
    await closeQuietly(migrator);
  });

  const mine = (customers: readonly OperatorCustomer[]): OperatorCustomer[] =>
    customers.filter((c) => own.includes(c.tenant_id));

  describe('without a session', () => {
    it.each([
      ['no cookie', null],
      ['an unknown cookie', `${COOKIE_NAME}=${randomBytes(32).toString('base64url')}`],
    ])('answer 401 with %s and show nothing', async (_label, cookie) => {
      for (const path of ['', `/${alpha}`, `/${randomUUID()}`, '/pizzeria-erfunden']) {
        const res = await get(h, path, { cookie });
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'unauthorized' });
      }
    });

    it('answer like an unknown way under the restaurant host name, even with a session', async () => {
      for (const path of ['', `/${alpha}`]) {
        const res = await get(h, path, { host: RESTAURANT_HOST });
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain(RUN);
      }
    });

    it('answer 401 to the session of a restaurant under the operator host name', async () => {
      const restaurant = await seedSignedInSession(migrator, { role: 'owner' });
      for (const path of ['', `/${alpha}`]) {
        const res = await get(h, path, { cookie: restaurant.cookie });
        expect(res.statusCode).toBe(401);
        expect(res.body).not.toContain(RUN);
      }
    });
  });

  describe('the list', () => {
    it('shows every restaurant with id, name and creation time, across restaurants', async () => {
      const customers = mine(await listed(h));
      expect(customers).toContainEqual({
        entry: 'complete',
        tenant_id: alpha,
        name: NAME_ALPHA,
        created_at: CREATED.toISOString(),
      });
      expect(customers).toContainEqual({
        entry: 'complete',
        tenant_id: beta,
        name: NAME_BETA,
        created_at: CREATED.toISOString(),
      });
    });

    // Nach Name in deutscher Reihenfolge (Groß- und Kleinschreibung und Umlaute trennen nicht), geleerte Namen danach,
    // unvollständige Einträge am Ende.
    it('is sorted by name, then cleared names, then incomplete entries', async () => {
      expect(mine(await listed(h)).map((c) => c.tenant_id)).toEqual([
        alpha,
        ae,
        beta,
        cleared,
        blank,
      ]);
    });

    it('puts every incomplete entry behind every complete one', async () => {
      const kinds = (await listed(h)).map((c) => c.entry);
      expect(kinds.lastIndexOf('complete')).toBeLessThan(kinds.indexOf('incomplete'));
    });

    it('shows a cleared name as a complete entry without a name', async () => {
      expect(mine(await listed(h)).find((c) => c.tenant_id === cleared)).toEqual({
        entry: 'complete',
        tenant_id: cleared,
        name: null,
        created_at: CREATED.toISOString(),
      });
    });

    it('shows an entry the directory does not deliver cleanly by its id only', async () => {
      expect(mine(await listed(h)).find((c) => c.tenant_id === blank)).toEqual({
        entry: 'incomplete',
        tenant_id: blank,
      });
    });

    it('carries nothing but the customers and is never stored by the browser', async () => {
      const res = await get(h, '');
      expect(Object.keys(res.json())).toEqual(['customers']);
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });

  describe('the single customer', () => {
    it('shows exactly the restaurant of the id', async () => {
      const res = await get(h, `/${alpha}`);
      expect(res.statusCode).toBe(200);
      expect(OperatorCustomerResponseSchema.parse(res.json())).toEqual({
        customer: {
          entry: 'complete',
          tenant_id: alpha,
          name: NAME_ALPHA,
          created_at: CREATED.toISOString(),
        },
      });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('never shows the name or the id of another restaurant', async () => {
      const a = await get(h, `/${alpha}`);
      expect(a.body).not.toContain(NAME_BETA);
      expect(a.body).not.toContain(beta);
      const b = await get(h, `/${beta}`);
      expect(b.body).toContain(NAME_BETA);
      expect(b.body).not.toContain(NAME_ALPHA);
      expect(b.body).not.toContain(alpha);
    });

    it('shows a cleared name and an incomplete entry', async () => {
      const clearedRes = await get(h, `/${cleared}`);
      expect(clearedRes.statusCode).toBe(200);
      expect(clearedRes.json()).toEqual({
        customer: {
          entry: 'complete',
          tenant_id: cleared,
          name: null,
          created_at: CREATED.toISOString(),
        },
      });
      const blankRes = await get(h, `/${blank}`);
      expect(blankRes.statusCode).toBe(200);
      expect(blankRes.json()).toEqual({ customer: { entry: 'incomplete', tenant_id: blank } });
    });

    it.each([
      ['an unknown id', randomUUID()],
      ['an id that is no uuid', 'pizzeria-erfunden'],
      ['a name instead of an id', encodeURIComponent(NAME_ALPHA)],
      ['an id with something appended', `${randomUUID()}x`],
      ['an id in upper case', randomUUID().toUpperCase()],
      ['a number', '1'],
    ])('answers 404 for %s, without a name and without the input', async (_label, id) => {
      const res = await get(h, `/${id}`);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
      expect(res.body).not.toContain(RUN);
    });

    it('answers 404 for the id of a known restaurant in upper case', async () => {
      const res = await get(h, `/${alpha.toUpperCase()}`);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    });
  });

  describe('reading', () => {
    async function auditLines(): Promise<number> {
      const result = await withOperator((tx) =>
        tx.execute<{ lines: number }>(
          sql`select count(*)::int as lines from operator_audit_log where account_id = ${h.accountId}`,
        ),
      );
      return result.rows[0]?.lines ?? -1;
    }

    // Die eigenen Zeilen samt Zeilenversion: Jede Änderung an einer Zeile gäbe ihr eine neue.
    async function directoryRows(): Promise<unknown[]> {
      const result = await withOperator((tx) =>
        tx.execute<{ tenant_id: string }>(
          sql`select tenant_id, name, created_at, xmin::text as row_version from tenant_directory
               order by tenant_id`,
        ),
      );
      return result.rows.filter((row) => own.includes(row.tenant_id));
    }

    // Die Herkunftsprüfung gilt nicht für GET; ein GET mit Nebenwirkung wäre von einer fremden Seite auslösbar.
    it('writes nothing: no audit line and no change in the directory', async () => {
      const auditBefore = await auditLines();
      const rowsBefore = await directoryRows();
      expect(rowsBefore).toHaveLength(own.length);
      await get(h, '');
      await get(h, `/${alpha}`);
      await get(h, `/${blank}`);
      await get(h, `/${randomUUID()}`);
      await get(h, '/pizzeria-erfunden');
      expect(await auditLines()).toBe(auditBefore);
      expect(await directoryRows()).toEqual(rowsBefore);
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
      'offers no %s on the customer ways',
      async (method) => {
        for (const path of ['', `/${alpha}`]) {
          const res = await h.app.inject({
            method,
            url: `/api/operator/customers${path}`,
            headers: {
              host: OPERATOR_HOST,
              origin: ORIGIN,
              'content-type': 'application/json',
              cookie: h.cookie,
            },
            payload: '{}',
          });
          expect(res.statusCode).toBe(404);
        }
      },
    );
  });

  describe('logs', () => {
    it('never carry the name of a restaurant', async () => {
      const before = h.logLines.length;
      await get(h, '');
      await get(h, `/${alpha}`);
      await get(h, `/${beta}`);
      await get(h, `/${blank}`);
      await get(h, `/${randomUUID()}`);
      await get(h, '', { cookie: null });
      // Auch ein Name, den jemand von Hand in die Adresse tippt, kommt in keine Logzeile.
      await get(h, `/${encodeURIComponent(NAME_ALPHA)}`);
      await get(h, `/${RUN}`);
      const lines = h.logLines.slice(before);
      expect(lines.length).toBeGreaterThan(0);
      const text = lines.join('\n');
      for (const name of [NAME_ALPHA, NAME_AE, NAME_BETA, NAME_CLEARED, RUN, 'erfunden)']) {
        expect(text).not.toContain(name);
      }
    });
  });
});
