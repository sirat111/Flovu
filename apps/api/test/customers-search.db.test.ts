import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CustomerSearchResponseSchema, InvalidInputResponseSchema } from '@fluvo/schemas';
import { closeQuietly, connectMigrator, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { searchableFor } from './helpers/control-values.js';

// `POST /api/customers/search` (ADR 0066 Abschnitt 3a; ADR 0038): die Annahme findet einen gemerkten Kunden nur
// ueber die ganze Rufnummer — in jeder Schreibweise, die denselben Schluessel ergibt —, nie ueber eine Teilnummer. Die
// Rufnummer steht nur im Body; ein Query-Parameter wird nicht gelesen. Annahme und Inhaber duerfen suchen, ohne
// gueltige Sitzung niemand. Ein fremdes Restaurant sieht den Eintrag nie. Gedrosselt je Geraet und je Tenant, mit
// eigenem Budget neben der Suche der Seite „Heute“. Erfundene Daten, Uhr von Hand vorgestellt.

const START = new Date('2026-10-06T10:00:00.000Z');
const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 20;
const PHONE = '+49 30 23125 017';
const PHONE_KEY = '493023125017';

function search(
  app: ReturnType<typeof buildApp>,
  session: SessionFixture,
  payload: Record<string, unknown>,
) {
  return app.inject({
    method: 'POST',
    url: '/api/customers/search',
    headers: { cookie: session.cookie },
    payload,
  });
}

describe('POST /api/customers/search', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function signedIn(
    role: 'annahme' | 'owner',
    tenant?: SessionFixture['tenant'],
  ): Promise<SessionFixture> {
    return seedSignedInSession(migrator, {
      role,
      now: START,
      ...(tenant === undefined ? {} : { tenant }),
    });
  }

  async function seedCustomer(tenantId: string, name: string): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into customers
           (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
            city_district, floor, consent_logged_at, last_order_at)
         values ($1, $2, $3, $4, $5, 'Merkweg (erfunden)', '17Z', '99Z17', null, null, $6, $6)`,
        [id, tenantId, PHONE, PHONE_KEY, name, START],
      );
    });
    return id;
  }

  it('finds the remembered customer by the whole number in every spelling, for annahme and owner', async () => {
    const annahme = await signedIn('annahme');
    const owner = await signedIn('owner', annahme.tenant);
    const id = await seedCustomer(annahme.tenantId, 'Testkunde Route (erfunden)');
    const app = buildApp({ deps: movableClock(START).deps });
    try {
      const expected = {
        customer: {
          id,
          name: 'Testkunde Route (erfunden)',
          phone_display: PHONE,
          street: 'Merkweg (erfunden)',
          house_number: '17Z',
          postal_code: '99Z17',
          city_district: null,
          floor: null,
        },
      };
      for (const session of [annahme, owner]) {
        for (const phone of ['030 23125 017', '+49 30 23125 017', '0049 30 23125 017']) {
          const res = await search(app, session, { phone });
          expect(res.statusCode, phone).toBe(200);
          expect(CustomerSearchResponseSchema.parse(res.json())).toEqual(expected);
        }
      }
    } finally {
      await app.close();
    }
  });

  it('answers without a customer for a part of the number, a longer number or an input without key', async () => {
    const session = await signedIn('annahme');
    await seedCustomer(session.tenantId, 'Testkunde Teilnummer Route (erfunden)');
    const app = buildApp({ deps: movableClock(START).deps });
    try {
      for (const phone of ['23125 017', '017', '030 23125 0170', '+', '0']) {
        const res = await search(app, session, { phone });
        expect(res.statusCode, phone).toBe(200);
        expect(res.json()).toEqual({ customer: null });
      }
    } finally {
      await app.close();
    }
  });

  it('shows each restaurant only its own entry for the same number', async () => {
    const a = await signedIn('annahme');
    const b = await signedIn('annahme');
    const c = await signedIn('annahme');
    const idA = await seedCustomer(a.tenantId, 'Testkunde bei A Route (erfunden)');
    const idB = await seedCustomer(b.tenantId, 'Testkunde bei B Route (erfunden)');
    const app = buildApp({ deps: movableClock(START).deps });
    try {
      const seenByA = CustomerSearchResponseSchema.parse(
        (await search(app, a, { phone: PHONE })).json(),
      );
      const seenByB = CustomerSearchResponseSchema.parse(
        (await search(app, b, { phone: PHONE })).json(),
      );
      expect(seenByA.customer?.id).toBe(idA);
      expect(seenByB.customer?.id).toBe(idB);
      expect(seenByB.customer?.name).toBe('Testkunde bei B Route (erfunden)');
      expect((await search(app, c, { phone: PHONE })).json()).toEqual({ customer: null });
    } finally {
      await app.close();
    }
  });

  it('rejects a request without a valid session or from a revoked device', async () => {
    const valid = await signedIn('annahme');
    await seedCustomer(valid.tenantId, 'Testkunde Ohne Anmeldung (erfunden)');
    const revokedDevice = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: valid.tenant,
      now: START,
      deviceRevoked: true,
    });
    const app = buildApp({ deps: movableClock(START).deps });
    try {
      const anonymous = await app.inject({
        method: 'POST',
        url: '/api/customers/search',
        payload: { phone: PHONE },
      });
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.json()).toEqual({ error: 'unauthorized' });

      const fromRevoked = await search(app, revokedDevice, { phone: PHONE });
      expect(fromRevoked.statusCode).toBe(401);
      expect(fromRevoked.body).not.toContain('Testkunde');
    } finally {
      await app.close();
    }
  });

  it('reads the number only from the body: query is ignored, missing or foreign fields are 400 without values', async () => {
    const session = await signedIn('annahme');
    await seedCustomer(session.tenantId, 'Testkunde Query (erfunden)');
    const app = buildApp({ deps: movableClock(START).deps });
    try {
      const viaQuery = await app.inject({
        method: 'POST',
        url: `/api/customers/search?phone=${encodeURIComponent(PHONE)}`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(viaQuery.statusCode).toBe(400);
      expect(InvalidInputResponseSchema.parse(viaQuery.json()).issues).toEqual([
        { path: 'phone', code: 'invalid_type' },
      ]);

      const foreign = await search(app, session, { phone: PHONE, tenant_id: randomUUID() });
      expect(foreign.statusCode).toBe(400);

      const tooLong = await search(app, session, { phone: `030 23125 017${' 1'.repeat(25)}` });
      expect(tooLong.statusCode).toBe(400);

      const notText = await search(app, session, { phone: 3023125017 });
      expect(notText.statusCode).toBe(400);

      for (const res of [viaQuery, foreign, tooLong, notText]) {
        expect(searchableFor(res.body, '23125')).not.toContain('23125');
        expect(res.body).not.toContain('Testkunde');
      }
    } finally {
      await app.close();
    }
  });

  it('allows 20 searches per minute and device; the 21st is 429 without echo, the window frees it again', async () => {
    const session = await signedIn('annahme');
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      for (let i = 0; i < DEFAULT_LIMIT; i += 1) {
        expect((await search(app, session, { phone: PHONE })).statusCode).toBe(200);
      }
      const limited = await search(app, session, { phone: PHONE });
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({ error: 'too_many_requests' });
      expect(searchableFor(limited.body, '23125')).not.toContain('23125');

      clock.advance(WINDOW_MS);
      expect((await search(app, session, { phone: PHONE })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('counts invalid requests too and keeps its budget apart from the day search', async () => {
    const session = await signedIn('annahme');
    const other = await signedIn('annahme', session.tenant);
    const app = buildApp({
      deps: movableClock(START).deps,
      customerSearchThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 1_000 },
      searchThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 1_000 },
    });
    try {
      // Die Suche der Seite „Heute“ ist erschoepft; die Kundensuche hat ihr eigenes Budget.
      const daySearch = () =>
        app.inject({
          method: 'POST',
          url: '/api/orders/search',
          headers: { cookie: session.cookie },
          payload: { phone_suffix: '017' },
        });
      expect((await daySearch()).statusCode).toBe(200);
      expect((await daySearch()).statusCode).toBe(429);

      expect((await search(app, session, {})).statusCode).toBe(400);
      expect((await search(app, session, { phone: PHONE })).statusCode).toBe(200);
      expect((await search(app, session, { phone: PHONE })).statusCode).toBe(429);
      // Ein anderes Geraet desselben Restaurants sucht weiter.
      expect((await search(app, other, { phone: PHONE })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('caps a tenant across its devices; another tenant keeps searching', async () => {
    const b1 = await signedIn('annahme');
    const b2 = await signedIn('owner', b1.tenant);
    const b3 = await signedIn('annahme', b1.tenant);
    const a = await signedIn('annahme');
    const app = buildApp({
      deps: movableClock(START).deps,
      customerSearchThrottle: {
        limit: 100,
        tenantLimit: 2,
        windowMs: WINDOW_MS,
        maxKeys: 1_000,
        globalLimit: 1_000,
      },
    });
    try {
      const codes: number[] = [];
      for (const s of [b1, b2, b3]) codes.push((await search(app, s, { phone: PHONE })).statusCode);
      expect(codes).toEqual([200, 200, 429]);
      expect((await search(app, a, { phone: PHONE })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
