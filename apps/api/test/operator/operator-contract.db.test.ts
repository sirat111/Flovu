import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { type OperatorContractError, OperatorContractErrorSchema } from '@fluvo/schemas';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import {
  COOKIE_NAME,
  type Harness,
  newCustomer,
  OPERATOR_HOST,
  RESTAURANT_HOST,
  send,
  signedInHarness,
} from './billing-details-support.js';
import {
  appendBody,
  appendContract,
  contractAudit,
  MODULES,
  readContract,
  storedVersions,
  type Terms,
  terms,
} from './contract-support.js';

// Vertrag je Kunde: `GET` und `POST /api/operator/customers/:tenantId/contract` (ADR 0069, Nachtrag 2026-12-22). Jede
// Fassung wird angefügt, nie geändert. Angefügt wird mit der Kennung des geladenen Kunden und der zuletzt gesehenen
// Nummer; beides schützt davor, beim falschen Kunden oder auf veraltetem Stand eine Fassung anzulegen, die niemand
// löschen kann. Gegen echtes PostgreSQL, je mit zwei Kunden. Alle Beträge und Namen sind erfunden.

const NOT_FOUND = { error: 'not_found' };
// Die Ablehnungsgründe aus dem Schema, das auch der Server benutzt: Jede Antwort muss es bestehen.
const refusal = (error: OperatorContractError['error']): OperatorContractError =>
  OperatorContractErrorSchema.parse({ error });
const BAD_REQUEST = refusal('bad_request');
const CONFLICT = refusal('version_conflict');
const MISMATCH = refusal('customer_mismatch');
const LATER_VERSIONS = refusal('later_versions');
// Die Uhr der Wege steht am 2026-12-16 um 11 Uhr deutscher Zeit.
const TODAY = '2026-12-16';

describe('operator contract ways', () => {
  let migrator: DbClient;
  let h: Harness;

  beforeAll(async () => {
    migrator = await connectMigrator();
    h = await signedInHarness(undefined, { contract: true });
  });

  afterAll(async () => {
    await h?.app.close();
    await closeQuietly(migrator);
  });

  const auditCount = async () => (await contractAudit(h.accountId)).length;
  const auditAfter = async (lines: number) => (await contractAudit(h.accountId)).slice(lines);

  // Fügt Fassungen nacheinander an, jede auf dem Stand der vorigen.
  async function customerWith(...versions: Terms[]): Promise<string> {
    const customer = await newCustomer(migrator);
    let expected: number | null = null;
    for (const value of versions) {
      const res = await appendContract(h, customer, expected, value);
      expect(res.statusCode).toBe(201);
      expected = res.json<{ version_no: number }>().version_no;
    }
    return customer;
  }

  describe('reading', () => {
    it('says explicitly that a known customer has no contract', async () => {
      const customer = await newCustomer(migrator);
      const res = await readContract(h, customer);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        tenant_id: customer,
        today: TODAY,
        contract_start: null,
        latest_version_no: null,
        versions: [],
      });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    // 2 ist rückdatiert, 3 berichtigt 1 am selben Tag, 4 liegt in der Zukunft.
    it('shows all versions with their state, the latest number and the start of the contract', async () => {
      const v1 = terms({ valid_from: '2026-12-01', status: 'active' });
      const v2 = terms({ valid_from: '2026-11-01', status: 'setup' });
      const v3 = terms({ valid_from: '2026-12-01', status: 'paused', minimum_cents: null });
      const v4 = terms({ valid_from: '2027-01-01', status: 'active', setup_fee_cents: 0 });
      const customer = await customerWith(v1, v2, v3, v4);
      const res = await readContract(h, customer);
      expect(res.statusCode).toBe(200);
      const version = (no: number, value: Terms, state: string) => ({
        version_no: no,
        created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
        terms: value,
        state,
      });
      expect(res.json()).toEqual({
        tenant_id: customer,
        today: TODAY,
        // 1 ist ersetzt, 3 pausiert, 2 in Einrichtung: Der Vertrag beginnt mit 4.
        contract_start: '2027-01-01',
        latest_version_no: 4,
        versions: [
          version(4, v4, 'upcoming'),
          version(3, v3, 'current'),
          version(1, v1, 'superseded'),
          version(2, v2, 'past'),
        ],
      });
    });

    // Kommt ein gekündigter Kunde zurück, zählt der neue Vertrag ab dem Tag, an dem er gilt; hier der Tag der Uhr.
    it('starts the contract anew on the day a cancelled customer comes back', async () => {
      const customer = await customerWith(
        terms({ valid_from: '2026-11-03', status: 'active' }),
        terms({ valid_from: '2026-12-01', status: 'cancelled' }),
        terms({ valid_from: TODAY, status: 'active' }),
      );
      expect(reading(await readContract(h, customer)).contract_start).toBe(TODAY);
    });

    it('keeps not booked apart from booked for free', async () => {
      const value = terms({
        minimum_cents: null,
        modules: { ...MODULES, driver: null, website: { price_cents: 0 }, phone_ai: null },
      });
      const customer = await customerWith(value);
      const [stored] = reading(await readContract(h, customer)).versions;
      expect(stored?.terms).toEqual(value);
    });

    it('shows the versions of exactly this customer', async () => {
      const a = await customerWith(terms({ setup_fee_cents: 1212 }));
      const b = await customerWith(
        terms({ setup_fee_cents: 3434 }),
        terms({ setup_fee_cents: 5656, valid_from: '2026-12-10' }),
      );
      const readA = reading(await readContract(h, a));
      const readB = reading(await readContract(h, b));
      expect(readA.tenant_id).toBe(a);
      expect(readA.versions.map((v) => v.terms['setup_fee_cents'])).toEqual([1212]);
      expect(readA.latest_version_no).toBe(1);
      expect(readB.tenant_id).toBe(b);
      expect(readB.versions.map((v) => v.terms['setup_fee_cents'])).toEqual([5656, 3434]);
    });

    // Die Herkunftsprüfung gilt nicht für GET; ein GET mit Nebenwirkung wäre von einer fremden Seite auslösbar.
    it('writes nothing', async () => {
      const saved = await customerWith(terms());
      const empty = await newCustomer(migrator);
      const state = async () => ({
        saved: await storedVersions(saved),
        empty: await storedVersions(empty),
        lines: await auditCount(),
      });
      const before = await state();
      for (const id of [saved, empty, randomUUID()]) await readContract(h, id);
      expect(await state()).toEqual(before);
    });

    // Die Seite eines Kunden fragt den Vertrag nur an, wenn der Server ihn anbietet; mit und ohne Fassung.
    it('offers the contract on the page of every customer', async () => {
      for (const customer of [await newCustomer(migrator), await customerWith(terms())]) {
        const res = await readCustomer(h, customer);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({
          customer: expect.objectContaining({ tenant_id: customer }),
          has_contract: true,
        });
      }
    });

    // Der Tag kommt von der hereingereichten Uhr und gilt in Deutschland, nicht in UTC.
    it('takes today from the clock, in German time', async () => {
      const late = await signedInHarness(undefined, {
        contract: true,
        start: new Date('2026-12-31T22:30:00.000Z'),
      });
      try {
        const customer = await newCustomer(migrator);
        const first = await appendContract(
          late,
          customer,
          null,
          terms({ valid_from: '2027-01-01' }),
        );
        expect(first.statusCode).toBe(201);
        const beforeMidnight = reading(await readContract(late, customer));
        expect(beforeMidnight.today).toBe('2026-12-31');
        expect(beforeMidnight.versions.map((v) => v.state)).toEqual(['upcoming']);
        // Nach der Anmeldung steht die Uhr auf 22:31 UTC; 23:00 UTC ist Mitternacht in Berlin. 29 Minuten bleiben unter
        // der Leerlaufgrenze der Sitzung.
        late.clock.advance(29 * 60 * 1000);
        const afterMidnight = reading(await readContract(late, customer));
        expect(afterMidnight.today).toBe('2027-01-01');
        expect(afterMidnight.versions.map((v) => v.state)).toEqual(['current']);
      } finally {
        await late.app.close();
      }
    });
  });

  describe('appending', () => {
    it('creates the first version of A, names A in the audit log and leaves B alone', async () => {
      const b = await customerWith(terms());
      const a = await newCustomer(migrator);
      const before = { rowsB: await storedVersions(b), lines: await auditCount() };
      const res = await appendContract(h, a, null, terms());
      expect(res.statusCode).toBe(201);
      // Die Antwort nennt keinen Inhalt.
      expect(res.json()).toEqual({ tenant_id: a, version_no: 1 });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await storedVersions(a)).toHaveLength(1);
      expect(await storedVersions(b)).toEqual(before.rowsB);
      const lines = await auditAfter(before.lines);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ customer_tenant_id: a, via: 'web', changed_fields: null });
    });

    it('appends the next version on the latest number and keeps the earlier one', async () => {
      const customer = await customerWith(terms());
      const before = await storedVersions(customer);
      const res = await appendContract(h, customer, 1, terms({ status: 'paused' }));
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ tenant_id: customer, version_no: 2 });
      const after = await storedVersions(customer);
      expect(after).toHaveLength(2);
      expect(after[0]).toEqual(before[0]);
    });

    // Anders als bei der Preisliste: Ein laufender Vertrag lässt sich nachtragen.
    it('accepts a day in the past', async () => {
      const customer = await newCustomer(migrator);
      const res = await appendContract(h, customer, null, terms({ valid_from: '2021-03-01' }));
      expect(res.statusCode).toBe(201);
    });

    // Preisänderung ab März geplant, Kündigung zum Januar: Im März wäre der Kunde sonst wieder aktiv.
    it('cancels a planned later version together with the contract when asked to', async () => {
      const customer = await customerWith(
        terms(),
        terms({ valid_from: '2027-03-01', setup_fee_cents: 0 }),
      );
      const other = await customerWith(terms({ valid_from: '2027-03-01' }));
      const before = {
        rows: await storedVersions(customer),
        other: await storedVersions(other),
        lines: await auditCount(),
      };
      const cancelled = terms({ valid_from: '2027-01-01', status: 'cancelled' });
      const res = await appendContract(h, customer, 2, cancelled, {
        payload: JSON.stringify({ ...appendBody(customer, 2, cancelled), cancel_later: true }),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ tenant_id: customer, version_no: 4 });
      const { versions } = reading(await readContract(h, customer));
      expect(versions.map((v) => [v.version_no, v.terms['status'], v.state])).toEqual([
        [4, 'cancelled', 'upcoming'],
        [2, 'active', 'superseded'],
        [3, 'cancelled', 'upcoming'],
        [1, 'active', 'current'],
      ]);
      expect((await storedVersions(customer)).slice(0, 2)).toEqual(before.rows);
      expect(await storedVersions(other)).toEqual(before.other);
      const lines = await auditAfter(before.lines);
      expect(lines.map((line) => line.customer_tenant_id)).toEqual([customer, customer]);
    });

    it('can be repeated after a reload', async () => {
      const customer = await customerWith(terms());
      for (const status of ['paused', 'active']) {
        const { latest_version_no: latest } = reading(await readContract(h, customer));
        const answer = await appendContract(h, customer, latest, terms({ status }));
        expect(answer.statusCode).toBe(201);
      }
      expect(reading(await readContract(h, customer)).latest_version_no).toBe(3);
    });
  });

  // Nichts davon schreibt, weder Fassung noch Protokoll.
  describe('refusing', () => {
    async function expectNothingWritten<T>(
      customers: readonly string[],
      fn: () => Promise<T>,
    ): Promise<T> {
      const state = async () => ({
        rows: await Promise.all(customers.map(storedVersions)),
        lines: await auditCount(),
      });
      const before = await state();
      const result = await fn();
      expect(await state()).toEqual(before);
      return result;
    }

    // Doppelklick oder zweites Fenster: Auf veraltetem Stand entstünde eine Dublette, die niemand löschen kann.
    it('answers 409 to an outdated number, also with the same content', async () => {
      const customer = await customerWith(terms(), terms({ status: 'paused' }));
      await expectNothingWritten([customer], async () => {
        for (const [expected, value] of [
          [1, terms({ status: 'cancelled' })],
          [1, terms({ status: 'paused' })],
          [null, terms()],
          [3, terms()],
        ] as const) {
          const res = await appendContract(h, customer, expected, value);
          expect(res.statusCode).toBe(409);
          expect(res.json()).toEqual(CONFLICT);
        }
      });
    });

    it('answers 409 to a cancellation while a later version would bring the contract back', async () => {
      const customer = await customerWith(terms(), terms({ valid_from: '2027-03-01' }));
      await expectNothingWritten([customer], async () => {
        const res = await appendContract(
          h,
          customer,
          2,
          terms({ valid_from: '2027-01-01', status: 'cancelled' }),
        );
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual(LATER_VERSIONS);
      });
    });

    it('answers 409 when a number is expected but there is no version yet', async () => {
      const customer = await newCustomer(migrator);
      await expectNothingWritten([customer], async () => {
        const res = await appendContract(h, customer, 1, terms());
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual(CONFLICT);
      });
    });

    it('lets one of two simultaneous appends on the same number win and answers 409 to the other', async () => {
      const customer = await newCustomer(migrator);
      const before = await auditCount();
      const answers = await Promise.all([
        appendContract(h, customer, null, terms({ status: 'setup' })),
        appendContract(h, customer, null, terms({ status: 'active' })),
      ]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 409]);
      expect(answers.find((res) => res.statusCode === 409)?.json()).toEqual(CONFLICT);
      expect(await storedVersions(customer)).toHaveLength(1);
      expect(await auditCount()).toBe(before + 1);
    });

    // Zwei offene Fenster: Der Vertrag von B landete sonst unter der Adresse von A.
    it('answers 409 when the body names another customer than the address', async () => {
      const a = await customerWith(terms());
      const b = await customerWith(terms());
      await expectNothingWritten([a, b], async () => {
        const cancelled = terms({ status: 'cancelled' });
        for (const body of [
          appendBody(b, 1, terms()),
          { ...appendBody(b, 1, cancelled), cancel_later: true },
        ]) {
          const res = await appendContract(h, a, 1, terms(), { payload: JSON.stringify(body) });
          expect(res.statusCode).toBe(409);
          expect(res.json()).toEqual(MISMATCH);
        }
      });
    });

    it('answers 409 to another customer in the body before it looks for the one in the address', async () => {
      const known = await newCustomer(migrator);
      const unknown = randomUUID();
      await expectNothingWritten([known, unknown], async () => {
        const res = await appendContract(h, unknown, null, terms(), {
          payload: JSON.stringify(appendBody(known, null, terms())),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual(MISMATCH);
      });
    });

    it('answers 404 to an unknown customer like to an unknown way', async () => {
      const unknown = randomUUID();
      await expectNothingWritten([unknown], async () => {
        const way = await send(h, unknown, { path: 'gibt-es-nicht' });
        for (const res of [
          await readContract(h, unknown),
          await appendContract(h, unknown, null, terms()),
          await appendContract(h, unknown, 7, terms()),
        ]) {
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual(NOT_FOUND);
          expect(res.body).toBe(way.body);
        }
      });
    });

    it('answers 404 to a broken or missing id, also to the id of a known customer in upper case', async () => {
      const known = await customerWith(terms());
      await expectNothingWritten([known], async () => {
        for (const id of ['pizzeria-erfunden', '1', `${known}x`, known.toUpperCase(), '']) {
          for (const res of [
            await readContract(h, id),
            await appendContract(h, id, 1, terms(), {
              payload: JSON.stringify(appendBody(known, 1, terms())),
            }),
          ]) {
            expect(res.statusCode).toBe(404);
            expect(res.json()).toEqual(NOT_FOUND);
          }
        }
      });
    });

    const withTerms = (customer: string, change: Terms) =>
      appendBody(customer, null, terms(change));
    const withModule = (customer: string, module: string, value: unknown) =>
      withTerms(customer, { modules: { ...MODULES, [module]: value } });
    it.each<[string, (customer: string) => unknown]>([
      ['an empty object', () => ({})],
      ['a list', (customer) => [appendBody(customer, null, terms())]],
      ['null', () => null],
      ['no customer', () => ({ expected_version_no: null, terms: terms() })],
      ['no expected number', (customer) => ({ tenant_id: customer, terms: terms() })],
      [
        'a number as text',
        (customer) => ({ ...appendBody(customer, null, terms()), expected_version_no: '1' }),
      ],
      [
        'a number beyond the column',
        (customer) => ({
          ...appendBody(customer, null, terms()),
          expected_version_no: 2_147_483_648,
        }),
      ],
      [
        'an extra entry',
        (customer) => ({ ...appendBody(customer, null, terms()), account_id: randomUUID() }),
      ],
      [
        'cancelling later versions without cancelling',
        (customer) => ({ ...appendBody(customer, null, terms()), cancel_later: true }),
      ],
      ['no base', (customer) => withModule(customer, 'base', null)],
      [
        'an unknown module',
        (customer) => withModule(customer, 'erfundenes_modul', { price_cents: 1 }),
      ],
      [
        'a missing module',
        (customer) => withTerms(customer, { modules: { base: { price_cents: 1 } } }),
      ],
      [
        'kitchen stations without the kitchen manager',
        (customer) => withModule(customer, 'kitchen', null),
      ],
      [
        'kitchen stations without a count',
        (customer) => withModule(customer, 'kitchen_station', { price_cents: 3333 }),
      ],
      [
        'a minimum without phone AI or WhatsApp',
        (customer) =>
          withTerms(customer, { modules: { ...MODULES, phone_ai: null, whatsapp: null } }),
      ],
      ['a minimum of 0', (customer) => withTerms(customer, { minimum_cents: 0 })],
      [
        'a price with a fraction of a cent',
        (customer) => withTerms(customer, { setup_fee_cents: 77.5 }),
      ],
      [
        'a rate above 100 percent',
        (customer) => withTerms(customer, { commission_rate_bp: 10_001 }),
      ],
      ['an unknown status', (customer) => withTerms(customer, { status: 'draft' })],
      ['a day before 2020', (customer) => withTerms(customer, { valid_from: '2019-12-31' })],
      ['a day after 2099', (customer) => withTerms(customer, { valid_from: '2100-01-01' })],
      ['a German date', (customer) => withTerms(customer, { valid_from: '01.12.2026' })],
    ])('answers 400 with a fixed body to %s', async (_label, payloadFor) => {
      const customer = await newCustomer(migrator);
      const reports = h.reports.length;
      await expectNothingWritten([customer], async () => {
        const res = await appendContract(h, customer, null, terms(), {
          payload: JSON.stringify(payloadFor(customer)),
        });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(BAD_REQUEST);
      });
      expect(h.reports.slice(reports)).toEqual([]);
    });

    // Die Reihenfolge der Prüfungen, wo zwei Gründe zugleich zutreffen.
    it('answers 400 to an invalid body before it compares the customers', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await expectNothingWritten([a, b], async () => {
        const res = await appendContract(h, a, null, terms(), {
          payload: JSON.stringify(appendBody(b, null, terms({ status: 'draft' }))),
        });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(BAD_REQUEST);
      });
    });

    // Eine gültige Fassung ist klein; die Grenze liegt weit darunter, wo der Server ohne Lesen ablehnt.
    it('answers 413 to a request far larger than any version', async () => {
      const customer = await newCustomer(migrator);
      await expectNothingWritten([customer], async () => {
        const res = await appendContract(h, customer, null, terms(), {
          payload: JSON.stringify({
            ...appendBody(customer, null, terms()),
            padding: 'x'.repeat(64 * 1024),
          }),
        });
        expect(res.statusCode).toBe(413);
      });
    });

    it.each([
      ['no origin', null],
      ['a foreign origin', 'https://fremd.example.invalid'],
      ['the origin of the restaurants', `https://${RESTAURANT_HOST}`],
    ])('answers 403 to an append with %s', async (_label, origin) => {
      const customer = await newCustomer(migrator);
      await expectNothingWritten([customer], async () => {
        const res = await appendContract(h, customer, null, terms(), { origin });
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({ error: 'forbidden_origin' });
      });
    });

    it('answers 401 without a session, with an unknown one and with the one of a restaurant', async () => {
      const customer = await customerWith(terms());
      const restaurant = await seedSignedInSession(migrator, { role: 'owner' });
      const unknown = `${COOKIE_NAME}=${randomBytes(32).toString('base64url')}`;
      await expectNothingWritten([customer], async () => {
        for (const cookie of [null, unknown, restaurant.cookie]) {
          for (const res of [
            await readContract(h, customer, { cookie }),
            await appendContract(h, customer, 1, terms(), { cookie }),
            // Ohne Sitzung erfährt niemand, ob es den Kunden gibt oder ob die Eingabe gültig wäre.
            await readContract(h, randomUUID(), { cookie }),
            await appendContract(h, customer, 1, terms(), { cookie, payload: '{}' }),
          ]) {
            expect(res.statusCode).toBe(401);
            expect(res.json()).toEqual({ error: 'unauthorized' });
          }
        }
      });
    });

    it('answers 404 under the host name of the restaurants', async () => {
      const customer = await customerWith(terms());
      const origin = `https://${RESTAURANT_HOST}`;
      for (const res of [
        await readContract(h, customer, { host: RESTAURANT_HOST }),
        await appendContract(h, customer, 1, terms(), { host: RESTAURANT_HOST, origin }),
      ]) {
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain('erfunden');
      }
    });

    // Fassungen werden nur angefügt: kein Ändern, kein Löschen.
    it.each(['PUT', 'PATCH', 'DELETE'] as const)('offers no %s', async (method) => {
      const customer = await customerWith(terms());
      const payload = JSON.stringify(appendBody(customer, 1, terms({ status: 'paused' })));
      await expectNothingWritten([customer], async () => {
        const res = await send(h, customer, { method, path: 'contract', payload });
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
      const customer = await customerWith(terms());
      const before = await storedVersions(customer);
      const lines = await auditCount();
      const payload = JSON.stringify(appendBody(customer, 1, terms({ status: 'paused' })));
      // Die Rechnungsdaten an: Ein Schalter öffnet nur seine eigenen Wege.
      const off = await signedInHarness(
        true,
        switchedOn === undefined ? {} : { contract: switchedOn },
      );
      try {
        for (const cookie of [off.cookie, null]) {
          for (const options of [
            { cookie },
            { cookie, method: 'POST', payload },
            { cookie, method: 'POST', payload: '{}' },
          ] as const) {
            const way = await send(off, customer, { ...options, path: 'contract' });
            const unknown = await send(off, customer, { ...options, path: 'gibt-es-nicht' });
            expect(way.statusCode).toBe(unknown.statusCode);
            expect(way.body).toBe(unknown.body);
          }
        }
        expect((await readContract(off, customer)).statusCode).toBe(404);
        expect((await send(off, customer)).statusCode).toBe(200);
        expect(await storedVersions(customer)).toEqual(before);
        expect(await auditCount()).toBe(lines);
      } finally {
        await off.app.close();
      }
    });

    // Aus ist die Antwort über einen Kunden dieselbe wie vor dem Vertrag.
    it('the page of a customer does not offer the contract', async () => {
      const customer = await customerWith(terms());
      const off = await signedInHarness(
        undefined,
        switchedOn === undefined ? {} : { contract: switchedOn },
      );
      try {
        const res = await readCustomer(off, customer);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ customer: expect.objectContaining({ tenant_id: customer }) });
        expect(res.json()).not.toHaveProperty('has_contract');
      } finally {
        await off.app.close();
      }
    });
  });
});

// `GET /api/operator/customers/:tenantId`, die Antwort, mit der die Kundenseite lädt.
function readCustomer(harness: Harness, tenantId: string) {
  return harness.app.inject({
    method: 'GET',
    url: `/api/operator/customers/${tenantId}`,
    headers: { host: OPERATOR_HOST, cookie: harness.cookie },
  });
}

interface ReadVersion {
  readonly version_no: number;
  readonly state: string;
  readonly terms: Record<string, unknown>;
}
interface Reading {
  readonly tenant_id: string;
  readonly today: string;
  readonly contract_start: string | null;
  readonly latest_version_no: number | null;
  readonly versions: readonly ReadVersion[];
}

// Die Antwort auf das Lesen, nach geprüftem Status.
function reading(answer: { statusCode: number; json: <T>() => T }): Reading {
  expect(answer.statusCode).toBe(200);
  return answer.json<Reading>();
}
