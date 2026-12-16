import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { OPERATOR_BILLING_DETAIL_MAX_LENGTHS } from '@fluvo/schemas';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import {
  billingAudit,
  body,
  COOKIE_NAME,
  type Details,
  FULL_DETAILS,
  type Harness,
  newCustomer,
  onlyCompany,
  put,
  RESTAURANT_HOST,
  send,
  signedInHarness,
  storedRow,
} from './billing-details-support.js';

// Rechnungsdaten je Kunde: `GET` und `PUT /api/operator/customers/:tenantId/billing-details` (ADR 0069, Nachtrag
// 2026-12-16). Gespeichert wird mit der Kennung des geladenen Kunden und dem erwarteten Stand; beides schützt davor,
// Daten beim falschen Kunden oder über eine fremde Änderung zu schreiben. Gegen echtes PostgreSQL, je mit zwei Kunden.
// Alle Angaben sind erfunden.

const NOT_FOUND = { error: 'not_found' };
const BAD_REQUEST = { error: 'bad_request' };
const CONFLICT = { error: 'version_conflict' };
const MISMATCH = { error: 'customer_mismatch' };

describe('operator billing details ways', () => {
  let migrator: DbClient;
  let h: Harness;

  beforeAll(async () => {
    migrator = await connectMigrator();
    h = await signedInHarness(true);
  });

  afterAll(async () => {
    await h?.app.close();
    await closeQuietly(migrator);
  });

  async function versionOf(tenantId: string): Promise<number> {
    const version = (await storedRow(tenantId))?.['version'];
    if (typeof version !== 'number') throw new Error('test setup: no billing details stored');
    return version;
  }

  async function customerWith(details: Details): Promise<string> {
    const customer = await newCustomer(migrator);
    const res = await put(h, customer, null, details);
    expect(res.statusCode).toBe(200);
    return customer;
  }

  const auditAfter = async (lines: number) => (await billingAudit(h.accountId)).slice(lines);
  const auditCount = async () => (await billingAudit(h.accountId)).length;

  describe('reading', () => {
    it('says explicitly that a known customer has no data', async () => {
      const customer = await newCustomer(migrator);
      const res = await send(h, customer);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ state: 'empty', tenant_id: customer });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('shows version and details of exactly this customer', async () => {
      const a = await customerWith({ ...FULL_DETAILS, company_name: 'Muster Gastro A (erfunden)' });
      const b = await customerWith(onlyCompany('Muster Gastro B (erfunden)'));
      const resA = await send(h, a);
      expect(resA.statusCode).toBe(200);
      expect(resA.json()).toEqual({
        state: 'saved',
        tenant_id: a,
        version: await versionOf(a),
        details: { ...FULL_DETAILS, company_name: 'Muster Gastro A (erfunden)' },
      });
      expect(resA.headers['cache-control']).toBe('no-store');
      const resB = await send(h, b);
      expect(resB.json()).toEqual({
        state: 'saved',
        tenant_id: b,
        version: await versionOf(b),
        details: onlyCompany('Muster Gastro B (erfunden)'),
      });
    });

    // Die Herkunftsprüfung gilt nicht für GET; ein GET mit Nebenwirkung wäre von einer fremden Seite auslösbar.
    it('writes nothing', async () => {
      const saved = await customerWith(FULL_DETAILS);
      const empty = await newCustomer(migrator);
      const before = { row: await storedRow(saved), lines: await auditCount() };
      for (const id of [saved, empty, randomUUID()]) await send(h, id);
      expect({ row: await storedRow(saved), lines: await auditCount() }).toEqual(before);
      expect(await storedRow(empty)).toBeUndefined();
    });
  });

  describe('saving', () => {
    it('creates the data of A, names the filled fields in the audit log and leaves B alone', async () => {
      const b = await customerWith(FULL_DETAILS);
      const a = await newCustomer(migrator);
      const before = { rowB: await storedRow(b), lines: await auditCount() };
      const details = {
        ...onlyCompany('Muster Gastro A (erfunden)'),
        city: 'Musterstadt (erfunden)',
      };
      const res = await put(h, a, null, details);
      expect(res.statusCode).toBe(200);
      // Die Antwort nennt keinen Inhalt.
      expect(res.json()).toEqual({ tenant_id: a, version: await versionOf(a) });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await storedRow(a)).toMatchObject(details);
      expect(await storedRow(b)).toEqual(before.rowB);
      const lines = await auditAfter(before.lines);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ customer_tenant_id: a, via: 'web' });
      expect([...(lines[0]?.changed_fields ?? [])].sort()).toEqual(['city', 'company_name']);
    });

    it('changes the data of A, names the changed fields and leaves B alone', async () => {
      const a = await customerWith(FULL_DETAILS);
      const b = await customerWith(FULL_DETAILS);
      const before = {
        version: await versionOf(a),
        rowB: await storedRow(b),
        lines: await auditCount(),
      };
      const details = { ...FULL_DETAILS, street: 'Neuer Weg 2', contact_phone: null };
      const res = await put(h, a, before.version, details);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ tenant_id: a, version: await versionOf(a) });
      expect(await versionOf(a)).toBeGreaterThan(before.version);
      expect(await storedRow(a)).toMatchObject(details);
      expect(await storedRow(b)).toEqual(before.rowB);
      const lines = await auditAfter(before.lines);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ customer_tenant_id: a, via: 'web' });
      expect([...(lines[0]?.changed_fields ?? [])].sort()).toEqual(['contact_phone', 'street']);
    });

    it('succeeds without a difference, keeps the version and writes no audit line', async () => {
      const customer = await customerWith(FULL_DETAILS);
      const before = { row: await storedRow(customer), lines: await auditCount() };
      const version = await versionOf(customer);
      const res = await put(h, customer, version, FULL_DETAILS);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ tenant_id: customer, version });
      expect({ row: await storedRow(customer), lines: await auditCount() }).toEqual(before);
    });

    // Die Grenze für die Größe der Anfrage darf keine gültige Eingabe treffen, auch nicht in der längsten Schreibweise
    // von JSON (jedes Zeichen als `\\uXXXX`).
    it('accepts every field at its full length, also fully escaped', async () => {
      const customer = await newCustomer(migrator);
      const details: Details = {
        ...Object.fromEntries(
          Object.entries(OPERATOR_BILLING_DETAIL_MAX_LENGTHS).map(([field, max]) => [
            field,
            'ü'.repeat(max),
          ]),
        ),
        country: 'DE',
      };
      const payload = JSON.stringify(body(customer, null, details)).replaceAll('ü', '\\u00fc');
      const res = await put(h, customer, null, details, { payload });
      expect(res.statusCode).toBe(200);
      expect(await storedRow(customer)).toMatchObject(details);
    });

    it('can be repeated after a reload', async () => {
      const customer = await customerWith(FULL_DETAILS);
      for (const city of ['Nordstadt (erfunden)', 'Suedstadt (erfunden)']) {
        const { version } = (await send(h, customer)).json<{ version: number }>();
        const res = await put(h, customer, version, { ...FULL_DETAILS, city });
        expect(res.statusCode).toBe(200);
        expect((await storedRow(customer))?.['city']).toBe(city);
      }
    });
  });

  // Nichts davon schreibt, weder Daten noch Protokoll.
  describe('refusing', () => {
    async function expectNothingWritten<T>(
      customers: readonly string[],
      fn: () => Promise<T>,
    ): Promise<T> {
      const state = async () => ({
        rows: await Promise.all(customers.map(storedRow)),
        lines: await auditCount(),
      });
      const before = await state();
      const result = await fn();
      expect(await state()).toEqual(before);
      return result;
    }

    it('answers 409 to an outdated version', async () => {
      const customer = await customerWith(FULL_DETAILS);
      const loaded = await versionOf(customer);
      const city = 'Neustadt (erfunden)';
      expect((await put(h, customer, loaded, { ...FULL_DETAILS, city })).statusCode).toBe(200);
      await expectNothingWritten([customer], async () => {
        const res = await put(h, customer, loaded, {
          ...FULL_DETAILS,
          city: 'Altstadt (erfunden)',
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual(CONFLICT);
      });
    });

    it('answers 409 when the first creation is expected but data exists, and the other way round', async () => {
      const saved = await customerWith(FULL_DETAILS);
      const empty = await newCustomer(migrator);
      await expectNothingWritten([saved, empty], async () => {
        for (const res of [
          await put(h, saved, null, FULL_DETAILS),
          await put(h, empty, 1, FULL_DETAILS),
        ]) {
          expect(res.statusCode).toBe(409);
          expect(res.json()).toEqual(CONFLICT);
        }
      });
    });

    it('lets one of two simultaneous first creations win and answers 409 to the other', async () => {
      const customer = await newCustomer(migrator);
      const before = await auditCount();
      const answers = await Promise.all([
        put(h, customer, null, onlyCompany('Muster Gastro Eins (erfunden)')),
        put(h, customer, null, onlyCompany('Muster Gastro Zwei (erfunden)')),
      ]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      expect(answers.find((res) => res.statusCode === 409)?.json()).toEqual(CONFLICT);
      expect(await auditCount()).toBe(before + 1);
    });

    // Zwei offene Fenster: Das Formular von B landete sonst unter der Adresse von A.
    it('answers 409 when the body names another customer than the address', async () => {
      const a = await customerWith(FULL_DETAILS);
      const b = await customerWith(FULL_DETAILS);
      const version = await versionOf(a);
      const details = { ...FULL_DETAILS, city: 'Fremdstadt (erfunden)' };
      await expectNothingWritten([a, b], async () => {
        const res = await put(h, a, version, details, {
          payload: JSON.stringify(body(b, version, details)),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual(MISMATCH);
      });
    });

    it('answers 404 to an unknown customer like to an unknown way', async () => {
      const unknown = randomUUID();
      await expectNothingWritten([unknown], async () => {
        const way = await send(h, unknown, { path: 'gibt-es-nicht' });
        for (const res of [await send(h, unknown), await put(h, unknown, null, FULL_DETAILS)]) {
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual(NOT_FOUND);
          expect(res.body).toBe(way.body);
        }
      });
    });

    it('answers 404 to a broken id, also to the id of a known customer in upper case', async () => {
      const known = await customerWith(FULL_DETAILS);
      const version = await versionOf(known);
      await expectNothingWritten([known], async () => {
        for (const id of ['pizzeria-erfunden', '1', `${known}x`, known.toUpperCase()]) {
          for (const res of [
            await send(h, id),
            await put(h, id, version, FULL_DETAILS, {
              payload: JSON.stringify(body(known, version, FULL_DETAILS)),
            }),
          ]) {
            expect(res.statusCode).toBe(404);
            expect(res.json()).toEqual(NOT_FOUND);
          }
        }
      });
    });

    const withDetails = (customer: string, change: Record<string, unknown>) => ({
      ...body(customer, null, FULL_DETAILS),
      details: { ...FULL_DETAILS, ...change },
    });
    it.each<[string, (customer: string) => unknown]>([
      ['an empty object', () => ({})],
      ['a list', (customer) => [body(customer, null, FULL_DETAILS)]],
      ['null', () => null],
      ['no customer', () => ({ expected_version: null, details: FULL_DETAILS })],
      ['no expected version', (customer) => ({ tenant_id: customer, details: FULL_DETAILS })],
      [
        'a version as text',
        (customer) => ({ ...body(customer, null, FULL_DETAILS), expected_version: '1' }),
      ],
      [
        'an extra entry',
        (customer) => ({ ...body(customer, null, FULL_DETAILS), account_id: randomUUID() }),
      ],
      ['an extra field', (customer) => withDetails(customer, { iban: 'x' })],
      ['no company name', (customer) => withDetails(customer, { company_name: null })],
      ['an empty text instead of null', (customer) => withDetails(customer, { city: '' })],
      [
        'missing fields',
        (customer) => ({
          ...body(customer, null, FULL_DETAILS),
          details: { company_name: 'Muster (erfunden)' },
        }),
      ],
      ['a control character', (customer) => withDetails(customer, { city: 'a\u0001b' })],
      [
        'a text beyond every length',
        (customer) => withDetails(customer, { city: 'x'.repeat(5000) }),
      ],
      [
        'a country that is no code',
        (customer) => withDetails(customer, { country: 'Deutschland' }),
      ],
    ])('answers 400 with a fixed body to %s', async (_label, payloadFor) => {
      const customer = await newCustomer(migrator);
      await expectNothingWritten([customer], async () => {
        const res = await put(h, customer, null, FULL_DETAILS, {
          payload: JSON.stringify(payloadFor(customer)),
        });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(BAD_REQUEST);
      });
    });

    // Die Reihenfolge der Prüfungen, wo zwei Gründe zugleich zutreffen.
    it('answers 400 to an invalid body before it compares the customers', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await expectNothingWritten([a, b], async () => {
        const res = await put(h, a, null, FULL_DETAILS, {
          payload: JSON.stringify(body(b, null, { ...FULL_DETAILS, company_name: null })),
        });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(BAD_REQUEST);
      });
    });

    it('answers 409 to another customer in the body before it looks for the one in the address', async () => {
      const known = await newCustomer(migrator);
      const unknown = randomUUID();
      await expectNothingWritten([known, unknown], async () => {
        const res = await put(h, unknown, null, FULL_DETAILS, {
          payload: JSON.stringify(body(known, null, FULL_DETAILS)),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual(MISMATCH);
      });
    });

    it('answers 404 to an unknown customer before it compares the version', async () => {
      const unknown = randomUUID();
      await expectNothingWritten([unknown], async () => {
        const res = await put(h, unknown, 7, FULL_DETAILS);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual(NOT_FOUND);
      });
    });

    // Größer als die Spalte fassen kann: eine Antwort an den Betreiber, kein Fehler des Servers.
    it.each([2_147_483_648, Number.MAX_SAFE_INTEGER])(
      'answers 400 to the huge version %d, without a server error',
      async (version) => {
        const customer = await customerWith(FULL_DETAILS);
        const reports = h.reports.length;
        await expectNothingWritten([customer], async () => {
          const res = await put(h, customer, version, FULL_DETAILS);
          expect(res.statusCode).toBe(400);
          expect(res.json()).toEqual(BAD_REQUEST);
        });
        expect(h.reports.slice(reports)).toEqual([]);
      },
    );

    it.each([
      ['no origin', null],
      ['a foreign origin', 'https://fremd.example.invalid'],
      ['the origin of the restaurants', `https://${RESTAURANT_HOST}`],
    ])('answers 403 to a save with %s', async (_label, origin) => {
      const customer = await newCustomer(migrator);
      await expectNothingWritten([customer], async () => {
        const res = await put(h, customer, null, FULL_DETAILS, { origin });
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({ error: 'forbidden_origin' });
      });
    });

    it('answers 401 without a session, with an unknown one and with the one of a restaurant', async () => {
      const customer = await customerWith(FULL_DETAILS);
      const restaurant = await seedSignedInSession(migrator, { role: 'owner' });
      const unknown = `${COOKIE_NAME}=${randomBytes(32).toString('base64url')}`;
      await expectNothingWritten([customer], async () => {
        for (const cookie of [null, unknown, restaurant.cookie]) {
          for (const res of [
            await send(h, customer, { cookie }),
            await put(h, customer, null, FULL_DETAILS, { cookie }),
            // Ohne Sitzung erfährt niemand, ob es den Kunden gibt oder ob die Eingabe gültig wäre.
            await send(h, randomUUID(), { cookie }),
            await put(h, customer, null, FULL_DETAILS, { cookie, payload: '{}' }),
          ]) {
            expect(res.statusCode).toBe(401);
            expect(res.json()).toEqual({ error: 'unauthorized' });
          }
        }
      });
    });

    it('answers 404 under the host name of the restaurants', async () => {
      const customer = await customerWith(FULL_DETAILS);
      const origin = `https://${RESTAURANT_HOST}`;
      for (const res of [
        await send(h, customer, { host: RESTAURANT_HOST }),
        await put(h, customer, null, FULL_DETAILS, { host: RESTAURANT_HOST, origin }),
      ]) {
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain('erfunden');
      }
    });

    it.each(['POST', 'PATCH', 'DELETE'] as const)('offers no %s', async (method) => {
      const customer = await customerWith(FULL_DETAILS);
      const payload = JSON.stringify(body(customer, await versionOf(customer), FULL_DETAILS));
      await expectNothingWritten([customer], async () => {
        const res = await send(h, customer, { method, payload });
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual(NOT_FOUND);
      });
    });
  });

  // Aus heißt: Die Wege gibt es nicht. Verglichen mit einem Weg, den es wirklich nicht gibt.
  describe.each([
    ['off', false],
    ['not given', undefined],
  ])('with the switch %s', (_label, switchedOn) => {
    it('both ways answer like an unknown way, with and without a session', async () => {
      const customer = await customerWith(FULL_DETAILS);
      const before = await storedRow(customer);
      const payload = JSON.stringify(body(customer, await versionOf(customer), FULL_DETAILS));
      const off = await signedInHarness(switchedOn);
      try {
        for (const cookie of [off.cookie, null]) {
          for (const options of [
            { cookie },
            { cookie, method: 'PUT', payload },
            { cookie, method: 'PUT', payload: '{}' },
          ] as const) {
            const way = await send(off, customer, options);
            const unknown = await send(off, customer, { ...options, path: 'gibt-es-nicht' });
            expect(way.statusCode).toBe(unknown.statusCode);
            expect(way.body).toBe(unknown.body);
          }
        }
        expect((await send(off, customer)).statusCode).toBe(404);
        expect(await storedRow(customer)).toEqual(before);
      } finally {
        await off.app.close();
      }
    });
  });
});
