import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { InvalidInputResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { clockAt } from './helpers/preview-fixture.js';

// Die zweite Nummer zum Durchstellen ueber die Route des Inhabers (Nachtrag ADR 0013): Lesen
// (`GET /api/owner/transfer-phone`, Antwort `{ transfer_phone }`) und Aendern (`PUT`, Body `{ transfer_phone }`) nur
// fuer den Inhaber, vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle kommen nur aus der Sitzung. Eine ungueltige
// Nummer ist 400 `invalid_input` mit Feldpfad; die Hauptnummer des Restaurants ist eine fachliche Ablehnung
// `same_as_main_phone` (409, wie jede typisierte Ablehnung). Keine Antwort auf eine Ablehnung nennt die Nummer.
// Erfundene Rufnummern aus dem Bereich +49 30 23125 xxx.

const NOW = new Date('2026-12-17T10:00:00.000Z');
const URL = '/api/owner/transfer-phone';
const MAIN = '+49 30 23125 800';
const NUMBER = '+493023125801';

type App = ReturnType<typeof buildApp>;

describe('owner transfer phone routes', () => {
  let migrator: DbClient;
  let app: App;
  let ownerA: SessionFixture;
  let annahmeA: SessionFixture;
  let ownerB: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    annahmeA = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: ownerA.tenant,
      now: NOW,
    });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    app = buildApp({ deps: clockAt(NOW) });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  function get(cookie: string | undefined) {
    return app.inject({
      method: 'GET',
      url: URL,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
    });
  }

  function put(cookie: string | undefined, payload: Record<string, unknown>) {
    return app.inject({
      method: 'PUT',
      url: URL,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
      payload,
    });
  }

  async function newOwner(mainPhone: string | null = MAIN): Promise<SessionFixture> {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    if (mainPhone !== null) {
      await runAsTenant(migrator, owner.tenantId, () =>
        migrator.query(`update tenants set phone = $1 where id = $2`, [mainPhone, owner.tenantId]),
      );
    }
    return owner;
  }

  async function stored(cookie: string): Promise<unknown> {
    const res = await get(cookie);
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  async function changeEvents(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ actor: string }>(
        `select actor from order_events
          where type = 'tenant.transfer_phone_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  describe(`GET ${URL}`, () => {
    it('reads null for a restaurant without a number', async () => {
      const owner = await newOwner();
      expect(await stored(owner.cookie)).toEqual({ transfer_phone: null });
    });

    it('answers 403 for the annahme role and 401 without a session', async () => {
      expect((await get(annahmeA.cookie)).statusCode).toBe(403);
      expect((await get(undefined)).statusCode).toBe(401);
    });
  });

  describe(`PUT ${URL}`, () => {
    it('saves the number for the owner, records the actor, and reads it back', async () => {
      const owner = await newOwner();
      const saved = await put(owner.cookie, { transfer_phone: NUMBER });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toEqual({ ok: true, changed: true });
      expect(await stored(owner.cookie)).toEqual({ transfer_phone: NUMBER });
      expect(await changeEvents(owner.tenantId)).toEqual([{ actor: owner.actor }]);

      const again = await put(owner.cookie, { transfer_phone: NUMBER });
      expect(again.json()).toEqual({ ok: true, changed: false });
    });

    it('answers 403 for the annahme role before looking at the body and saves nothing', async () => {
      expect((await put(annahmeA.cookie, { kaputt: true })).statusCode).toBe(403);
      expect((await put(annahmeA.cookie, { transfer_phone: NUMBER })).statusCode).toBe(403);
      expect(await stored(ownerA.cookie)).toEqual({ transfer_phone: null });
      expect(await changeEvents(ownerA.tenantId)).toEqual([]);
    });

    it('answers 401 without a session', async () => {
      expect((await put(undefined, { transfer_phone: NUMBER })).statusCode).toBe(401);
    });

    it.each([
      ['nonsense', 'Ruf mich an 0302312580'],
      ['a letter among digits', '+49 30 23125 8x1'],
      ['too short', '+49 30'],
      ['too long', '+49 30 23125 801 801 801 801'],
      ['an empty text', ''],
      ['null', null],
      ['a number value', 493023125801],
    ])(
      'answers 400 invalid_input for %s, names the field and not the value',
      async (_label, bad) => {
        const owner = await newOwner();
        const res = await put(owner.cookie, { transfer_phone: bad });
        expect(res.statusCode).toBe(400);
        const body = InvalidInputResponseSchema.parse(res.json());
        expect(body.error).toBe('invalid_input');
        expect(body.issues?.map((issue) => issue.path)).toContain('transfer_phone');
        for (const forbidden of [String(bad), '23125', '3023125']) {
          if (forbidden !== '') expect(res.body).not.toContain(forbidden);
        }
        expect(await stored(owner.cookie)).toEqual({ transfer_phone: null });
        expect(await changeEvents(owner.tenantId)).toEqual([]);
      },
    );

    it('refuses the main number of the restaurant with same_as_main_phone, without the number', async () => {
      const owner = await newOwner();
      const res = await put(owner.cookie, { transfer_phone: '+493023125800' });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'same_as_main_phone' });
      expect(res.body).not.toContain('23125');
      expect(await stored(owner.cookie)).toEqual({ transfer_phone: null });
      expect(await changeEvents(owner.tenantId)).toEqual([]);
    });

    it.each([
      ['a premium rate number', '0900 23125 801'],
      ['a number abroad', '+44 20 23125 801'],
    ])(
      'refuses %s with 409 transfer_phone_not_allowed, without the number',
      async (_label, phone) => {
        const owner = await newOwner();
        const res = await put(owner.cookie, { transfer_phone: phone });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual({ ok: false, error: 'transfer_phone_not_allowed' });
        expect(res.body).not.toContain('23125');
        expect(await stored(owner.cookie)).toEqual({ transfer_phone: null });
        expect(await changeEvents(owner.tenantId)).toEqual([]);
      },
    );

    it.each([
      ['role', 'owner'],
      ['actor', 'user:0a11ce00-0000-4000-8000-000000000824'],
      ['tenant_id', '11111111-1111-4111-8111-111111111111'],
    ])('answers 400 for %s in the body', async (key, value) => {
      const res = await put(ownerA.cookie, { transfer_phone: NUMBER, [key]: value });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('23125');
    });

    it('answers 400 for a body without the number', async () => {
      expect((await put(ownerA.cookie, {})).statusCode).toBe(400);
    });
  });

  describe('two tenants', () => {
    it('lets owner B change only the own restaurant, and never read the number of A', async () => {
      const ownerC = await newOwner();
      await put(ownerC.cookie, { transfer_phone: NUMBER });
      expect((await put(ownerB.cookie, { transfer_phone: '+493023125802' })).statusCode).toBe(200);

      expect(await stored(ownerB.cookie)).toEqual({ transfer_phone: '+493023125802' });
      expect(await stored(ownerC.cookie)).toEqual({ transfer_phone: NUMBER });
      expect(await changeEvents(ownerC.tenantId)).toHaveLength(1);
    });
  });
});
