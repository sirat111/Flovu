import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { InvalidInputResponseSchema, TenantProfileSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { clockAt } from './helpers/preview-fixture.js';

// Adresse und Telefon des Restaurants ueber die Routen des Inhabers (Bon-Inhalte E10, ADR 0019): Lesen und Setzen
// nur fuer den Inhaber, und zwar vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle stammen nur aus der Sitzung;
// die Route kennt keine ID, ein Fremdfeld im Body ist 400. Ungueltiges antwortet 400 `invalid_input` mit Feldpfaden,
// nie mit Werten. Die Werte stehen weder im Log noch im Ereignis. Erfundene Testdaten.

const NOW = new Date('2026-11-12T10:00:00.000Z');
const URL = '/api/tenant-profile';

const CONTACT_A = {
  street_line: 'Musterweg 12 (erfunden)',
  postal_code: '99901',
  city: 'Neudorf (erfunden)',
  phone: '+49 30 23125 124',
} as const;

const CONTACT_B = {
  street_line: 'Beispielgasse 3 (erfunden)',
  postal_code: '99902',
  city: 'Altdorf (erfunden)',
  phone: '+49 30 23125 125',
} as const;

type App = ReturnType<typeof buildApp>;

describe('owner tenant profile routes', () => {
  let migrator: DbClient;
  let app: App;
  let ownerA: SessionFixture;
  let annahmeA: SessionFixture;
  let ownerB: SessionFixture;
  const logLines: string[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    annahmeA = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: ownerA.tenant,
      now: NOW,
    });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    app = buildApp({
      deps: clockAt(NOW),
      log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    });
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

  function post(cookie: string | undefined, payload: unknown) {
    return app.inject({
      method: 'POST',
      url: URL,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
      payload: payload as Record<string, unknown>,
    });
  }

  async function profile(cookie: string) {
    const res = await get(cookie);
    expect(res.statusCode).toBe(200);
    return TenantProfileSchema.parse(res.json());
  }

  async function contactEvents(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events
          where type = 'tenant.contact_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  describe(`GET ${URL}`, () => {
    it('reads name, time zone and contact data of the own restaurant, unset as null', async () => {
      expect(await profile(ownerA.cookie)).toEqual({
        name: ownerA.tenant.name,
        timezone: ownerA.tenant.timezone,
        street_line: null,
        postal_code: null,
        city: null,
        phone: null,
      });
    });

    it('answers 403 for the annahme role and 401 without a session', async () => {
      expect((await get(annahmeA.cookie)).statusCode).toBe(403);
      expect((await get(undefined)).statusCode).toBe(401);
    });
  });

  describe(`POST ${URL}`, () => {
    it('refuses the transfer phone as main number with 409 same_as_main_phone, without the number', async () => {
      // Zweite Nummer zum Durchstellen (Nachtrag ADR 0013), erfunden.
      const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
      await runAsTenant(migrator, owner.tenantId, () =>
        migrator.query(`update tenants set transfer_phone = '+493023125126' where id = $1`, [
          owner.tenantId,
        ]),
      );
      const res = await post(owner.cookie, { ...CONTACT_A, phone: '030 23125 126' });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'same_as_main_phone' });
      expect(res.body).not.toContain('23125');
      expect(await contactEvents(owner.tenantId)).toEqual([]);
    });

    it('saves address and phone for the owner, logs the actor, and the profile reads them', async () => {
      const saved = await post(ownerA.cookie, CONTACT_A);
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toEqual({ ok: true, changed: true });

      expect(await profile(ownerA.cookie)).toMatchObject(CONTACT_A);
      expect(await contactEvents(ownerA.tenantId)).toEqual([
        {
          actor: ownerA.actor,
          payload: { fields: ['street_line', 'postal_code', 'city', 'phone'] },
        },
      ]);

      const again = await post(ownerA.cookie, CONTACT_A);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ ok: true, changed: false });
    });

    it('clears a field sent empty', async () => {
      const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
      await post(owner.cookie, CONTACT_A);
      const cleared = await post(owner.cookie, { ...CONTACT_A, phone: '' });
      expect(cleared.statusCode).toBe(200);
      expect((await profile(owner.cookie)).phone).toBeNull();
    });

    it('answers 403 for the annahme role before looking at the body and saves nothing', async () => {
      const broken = await post(annahmeA.cookie, { kaputt: true });
      expect(broken.statusCode).toBe(403);
      const valid = await post(annahmeA.cookie, CONTACT_B);
      expect(valid.statusCode).toBe(403);
      expect(await profile(ownerA.cookie)).not.toMatchObject({ phone: CONTACT_B.phone });
    });

    it('answers 401 without a session', async () => {
      expect((await post(undefined, CONTACT_A)).statusCode).toBe(401);
    });

    it.each([
      ['letters in the phone', { phone: '030 PIZZA' }, 'phone'],
      [
        'an escape sequence in the street line',
        { street_line: 'Musterweg 12\u001b@' },
        'street_line',
      ],
      ['a postal code that is too long', { postal_code: '9'.repeat(21) }, 'postal_code'],
      ['a line break in the city', { city: 'Neudorf\n(erfunden)' }, 'city'],
    ])(
      'answers 400 invalid_input for %s, names the field and not the value',
      async (_l, bad, path) => {
        const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
        const res = await post(owner.cookie, { ...CONTACT_A, ...bad });
        expect(res.statusCode).toBe(400);
        const body = InvalidInputResponseSchema.parse(res.json());
        expect(body.error).toBe('invalid_input');
        expect(body.issues?.map((i) => i.path)).toContain(path);
        for (const value of Object.values(bad)) expect(res.body).not.toContain(value);
        expect((await profile(owner.cookie)).street_line).toBeNull();
        expect(await contactEvents(owner.tenantId)).toEqual([]);
      },
    );

    it.each([
      ['role', 'owner'],
      ['actor', 'user:0a11ce00-0000-4000-8000-000000000124'],
      ['tenant_id', '11111111-1111-4111-8111-111111111111'],
      ['name', 'Umbenannt (erfunden)'],
    ])('answers 400 for %s in the body', async (key, value) => {
      const res = await post(ownerA.cookie, { ...CONTACT_A, [key]: value });
      expect(res.statusCode).toBe(400);
    });

    it('answers 400 for a body without all four fields', async () => {
      const { phone: _phone, ...withoutPhone } = CONTACT_A;
      expect((await post(ownerA.cookie, withoutPhone)).statusCode).toBe(400);
    });
  });

  describe('two tenants', () => {
    it('lets owner A read and change only the own restaurant, never the one of B', async () => {
      await post(ownerB.cookie, CONTACT_B);
      await post(ownerA.cookie, { ...CONTACT_A, city: 'Neustadt (erfunden)' });

      expect(await profile(ownerA.cookie)).toMatchObject({
        name: ownerA.tenant.name,
        ...CONTACT_A,
        city: 'Neustadt (erfunden)',
      });
      expect(await profile(ownerB.cookie)).toEqual({
        name: ownerB.tenant.name,
        timezone: ownerB.tenant.timezone,
        ...CONTACT_B,
      });
      // Bs Ereignis bleibt bei B; As Aenderungen stehen nur bei A.
      expect(await contactEvents(ownerB.tenantId)).toHaveLength(1);
      expect((await contactEvents(ownerA.tenantId)).map((e) => e.actor)).not.toContain(
        ownerB.actor,
      );
    });
  });

  // Zeitstempel und Antwortdauer sind Zufallsziffern und koennten eine PLZ zufaellig enthalten; sie fallen vor der
  // Pruefung weg.
  it('never writes the contact data into the log, neither when saving nor when rejecting', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const from = logLines.length;
    // Die Antworten zeigen, dass gespeichert, gelesen und abgelehnt wurde: ein leeres Log bewiese nichts.
    const statuses = [
      (await post(owner.cookie, CONTACT_B)).statusCode,
      (await get(owner.cookie)).statusCode,
      (await post(owner.cookie, { ...CONTACT_B, phone: `${CONTACT_B.phone} PIZZA` })).statusCode,
      (await post(annahmeA.cookie, CONTACT_B)).statusCode,
    ];
    expect(statuses).toEqual([200, 200, 400, 403]);

    const lines = logLines.slice(from).map((line) => {
      const {
        time: _time,
        responseTime: _rt,
        ...rest
      } = JSON.parse(line) as Record<string, unknown>;
      return JSON.stringify(rest);
    });
    expect(lines.length).toBeGreaterThan(0);
    const logged = lines.join(' ');
    for (const value of Object.values(CONTACT_B)) expect(logged).not.toContain(value);
  });
});
