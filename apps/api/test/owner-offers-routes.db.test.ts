import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  CreateOfferResponseSchema,
  OfferCommandResponseSchema,
  OfferRejectionResponseSchema,
  OwnerOffersResponseSchema,
} from '@fluvo/schemas';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  favouritesBody,
  pizzaDayBody,
  seedOfferFixture,
  type OfferFixture,
} from './helpers/offer-fixture.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';

// Tagespreis-Angebote ueber die Routen (ADR 0065 Punkt 2): lesen, anlegen, aendern, an/aus, entfernen. Nur der Inhaber
// kommt durch, und zwar vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle stammen nur aus der Sitzung; ein
// Fremdfeld ist 400. Eine ungueltige, fremde oder unbekannte ID sieht aus wie „gibt es nicht“ und aendert nichts.
// Fachliche Ablehnungen sind 409 mit Code und den betroffenen Gerichten. Im Protokoll des Servers steht nie ein
// Angebotsname. Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

const GENEROUS = {
  limit: 1000,
  tenantLimit: 1000,
  windowMs: 60_000,
  maxKeys: 100,
  globalLimit: 1000,
};

// Ein Name, der nur in Bodys steht: Er darf in keiner Logzeile auftauchen.
const SECRET_NAME = 'Geheimtagespreis Zeta (erfunden)';

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

function post(app: App, url: string, cookie: string | undefined, payload: object) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload,
  });
}

describe('owner offer routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: OfferFixture;
  let b: OfferFixture;
  let offerB: string;
  const logLines: string[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferFixture(migrator, 'Routen A');
    b = await seedOfferFixture(migrator, 'Routen B');
    app = buildApp({ ownerMenuThrottle: GENEROUS, log: collectingLog(logLines) });
    offerB = await created(b, pizzaDayBody(b));
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function created(f: OfferFixture, body: Record<string, unknown>): Promise<string> {
    const res = await post(app, '/api/offers', f.owner.cookie, body);
    expect(res.statusCode).toBe(201);
    return CreateOfferResponseSchema.parse(res.json()).offerId;
  }

  async function offers(f: OfferFixture) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/offers',
      headers: { cookie: f.owner.cookie },
    });
    expect(res.statusCode).toBe(200);
    return OwnerOffersResponseSchema.parse(res.json());
  }

  // Alles, was ein Restaurant an Angeboten, Eintraegen und Ereignissen hat: Eine Ablehnung aendert daran nichts.
  async function footprint(f: OfferFixture) {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ offers: string; entries: string; events: number }>(
        `select (select coalesce(json_agg(o order by o.id)::text, '[]') from offers o) as offers,
                (select coalesce(json_agg(e order by e.id)::text, '[]') from offer_items e) as entries,
                (select count(*)::int from order_events) as events`,
      );
      return res.rows[0];
    });
  }

  async function eventActors(f: OfferFixture, offerId: string) {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'offer_id' = $1 order by seq, id`,
        [offerId],
      );
      return res.rows;
    });
  }

  describe('GET /offers', () => {
    it('lists the own offers in the read form, never those of another restaurant', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Liste A (erfunden)' }));
      const read = await offers(a);
      expect(read.offers.map((o) => o.id)).toContain(offerId);
      expect(read.offers.map((o) => o.id)).not.toContain(offerB);
      expect(read.offers.find((o) => o.id === offerId)).toMatchObject({
        name: 'Liste A (erfunden)',
        price_cents: 250,
        selection: { mode: 'items' },
        matched_item_count: 2,
        not_cheaper_items: [],
      });
      // Unabhaengig davon, was andere Tests bei B noch anlegen: B sieht sein Angebot und keins von A.
      const asB = await offers(b);
      const idsOfB = asB.offers.map((o) => o.id);
      expect(idsOfB).toContain(offerB);
      for (const idOfA of read.offers.map((o) => o.id)) expect(idsOfB).not.toContain(idOfA);
      expect(asB.incomplete.map((i) => i.offer_id)).not.toContain(offerId);
      expect(JSON.stringify(asB)).not.toContain(offerId);
    });

    it('says per offer whether it applies on the business day of the restaurant, after the clock of the server', async () => {
      // Montag und Mittwoch 12:00 in Berlin; beide Angebote gelten montags.
      const monday = new Date('2026-11-16T11:00:00.000Z');
      const wednesday = new Date('2026-11-18T11:00:00.000Z');
      async function appliesAt(now: Date, label: string): Promise<readonly boolean[]> {
        const shop = await seedOfferFixture(migrator, label, now);
        const clocked = buildApp({
          deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
          ownerMenuThrottle: GENEROUS,
        });
        try {
          const create = await post(clocked, '/api/offers', shop.owner.cookie, pizzaDayBody(shop));
          expect(create.statusCode, create.body).toBe(201);
          const res = await clocked.inject({
            method: 'GET',
            url: '/api/offers',
            headers: { cookie: shop.owner.cookie },
          });
          expect(res.statusCode).toBe(200);
          return OwnerOffersResponseSchema.parse(res.json()).offers.map((o) => o.applies_today);
        } finally {
          await clocked.close();
        }
      }
      expect(await appliesAt(monday, 'Routen heute Montag')).toEqual([true]);
      expect(await appliesAt(wednesday, 'Routen heute Mittwoch')).toEqual([false]);
    });

    it('answers 403 for the annahme role and 401 without a session', async () => {
      const desk = await app.inject({
        method: 'GET',
        url: '/api/offers',
        headers: { cookie: a.desk.cookie },
      });
      expect(desk.statusCode).toBe(403);
      const none = await app.inject({ method: 'GET', url: '/api/offers' });
      expect(none.statusCode).toBe(401);
    });

    it('logs an offer that no longer fits by id and problem, never by name', async () => {
      const offerId = await created(a, favouritesBody(a, { name: SECRET_NAME, price_cents: 5000 }));
      logLines.length = 0;
      const read = await offers(a);
      expect(read.incomplete).toContainEqual({ offer_id: offerId, problem: 'never_cheaper' });
      const noted = logLines.filter((line) => line.includes(offerId));
      expect(noted).toHaveLength(1);
      expect(noted[0]).toContain('never_cheaper');
      await offers(a);
      expect(logLines.filter((line) => line.includes(offerId))).toHaveLength(1);
      expect(logLines.join('\n')).not.toContain('Geheimtagespreis');
    });
  });

  describe('POST /offers', () => {
    it('creates an offer: 201, listed, the event carries the actor of the session', async () => {
      const offerId = await created(a, pizzaDayBody(a));
      expect((await offers(a)).offers.map((o) => o.id)).toContain(offerId);
      expect(await eventActors(a, offerId)).toEqual([
        { type: 'menu_offer.created', actor: a.owner.actor },
      ]);
    });

    it('creates one offer for the same key twice', async () => {
      const body = favouritesBody(a, { name: 'Zweimal (erfunden)' });
      const first = await created(a, body);
      const second = await created(a, body);
      expect(second).toBe(first);
      expect((await offers(a)).offers.filter((o) => o.name === 'Zweimal (erfunden)')).toHaveLength(
        1,
      );
      expect(await eventActors(a, first)).toHaveLength(1);
    });

    it('answers 400 for role, actor or tenant in the body and writes nothing', async () => {
      const before = await footprint(a);
      for (const extra of [
        { role: 'owner' },
        { actor: a.owner.actor },
        { tenant_id: b.tenantId },
      ]) {
        const res = await post(app, '/api/offers', a.owner.cookie, {
          ...favouritesBody(a),
          ...extra,
        });
        expect(res.statusCode).toBe(400);
      }
      const missingKey = favouritesBody(a);
      Reflect.deleteProperty(missingKey, 'idempotency_key');
      expect((await post(app, '/api/offers', a.owner.cookie, missingKey)).statusCode).toBe(400);
      expect(await footprint(a)).toEqual(before);
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const res = await post(app, '/api/offers', a.desk.cookie, { kaputt: true });
      expect(res.statusCode).toBe(403);
    });

    it.each<[string, (f: OfferFixture) => Record<string, unknown>, (f: OfferFixture) => unknown]>([
      [
        'size_not_in_category',
        (f) =>
          favouritesBody(f, {
            selection: { mode: 'items', items: [{ item_id: f.margherita, size_id: f.sDrink }] },
          }),
        (f) => ({ ok: false, error: 'size_not_in_category', item_ids: [f.margherita] }),
      ],
      [
        'size_not_priced',
        (f) =>
          favouritesBody(f, {
            selection: { mode: 'items', items: [{ item_id: f.salami, size_id: f.s32 }] },
          }),
        (f) => ({ ok: false, error: 'size_not_priced', item_ids: [f.salami] }),
      ],
      [
        'exclude_outside_category',
        (f) =>
          pizzaDayBody(f, {
            selection: {
              mode: 'category',
              category_id: f.pizza,
              size_id: f.s28,
              excluded_item_ids: [f.penne],
            },
          }),
        (f) => ({ ok: false, error: 'exclude_outside_category', item_ids: [f.penne] }),
      ],
      [
        'overlapping_sizes',
        (f) =>
          favouritesBody(f, {
            selection: {
              mode: 'items',
              items: [
                { item_id: f.margherita, size_id: null },
                { item_id: f.margherita, size_id: f.s28 },
              ],
            },
          }),
        (f) => ({ ok: false, error: 'overlapping_sizes', item_ids: [f.margherita] }),
      ],
      [
        'item_duplicate',
        (f) =>
          favouritesBody(f, {
            selection: {
              mode: 'items',
              items: [
                { item_id: f.margherita, size_id: f.s28 },
                { item_id: f.margherita, size_id: f.s28 },
              ],
            },
          }),
        (f) => ({ ok: false, error: 'item_duplicate', item_ids: [f.margherita] }),
      ],
      [
        'no_items',
        (f) => favouritesBody(f, { selection: { mode: 'items', items: [] } }),
        () => ({ ok: false, error: 'no_items' }),
      ],
    ])(
      'answers 409 %s with the affected dishes and writes nothing',
      async (_code, body, expected) => {
        const before = await footprint(a);
        const res = await post(app, '/api/offers', a.owner.cookie, body(a));
        expect(res.statusCode).toBe(409);
        expect(OfferRejectionResponseSchema.parse(res.json())).toEqual(expected(a));
        expect(await footprint(a)).toEqual(before);
      },
    );

    it('answers 409 idempotency_key_reused for the same key with another offer', async () => {
      const body = favouritesBody(a, { name: 'Schluessel (erfunden)' });
      await created(a, body);
      const res = await post(app, '/api/offers', a.owner.cookie, { ...body, price_cents: 260 });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('answers 404 for a category or dish of another restaurant and writes nothing at either', async () => {
      const beforeA = await footprint(a);
      const beforeB = await footprint(b);
      const foreignCategory = await post(
        app,
        '/api/offers',
        a.owner.cookie,
        pizzaDayBody(a, {
          selection: {
            mode: 'category',
            category_id: b.pizza,
            size_id: null,
            excluded_item_ids: [],
          },
        }),
      );
      expect(foreignCategory.statusCode).toBe(404);
      expect(foreignCategory.json()).toEqual({ error: 'not_found' });
      const foreignDish = await post(
        app,
        '/api/offers',
        a.owner.cookie,
        favouritesBody(a, {
          selection: { mode: 'items', items: [{ item_id: b.cola, size_id: null }] },
        }),
      );
      expect(foreignDish.statusCode).toBe(404);
      expect(await footprint(a)).toEqual(beforeA);
      expect(await footprint(b)).toEqual(beforeB);
    });
  });

  describe('POST /offers/:id', () => {
    it('changes the own offer', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Aendern (erfunden)' }));
      const res = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        price_cents: 220,
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(200);
      expect(OfferCommandResponseSchema.parse(res.json())).toEqual({ ok: true, changed: true });
      expect((await offers(a)).offers.find((o) => o.id === offerId)?.price_cents).toBe(220);
      expect((await eventActors(a, offerId)).map((e) => e.actor)).toEqual([
        a.owner.actor,
        a.owner.actor,
      ]);
    });

    it('answers 409 no_items when the list would be empty, 400 for exceptions on a list', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Leeren (erfunden)' }));
      const before = await footprint(a);
      const empty = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        remove_items: [
          { item_id: a.margherita, size_id: a.s28 },
          { item_id: a.cola, size_id: null },
        ],
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(empty.statusCode).toBe(409);
      expect(empty.json()).toEqual({ ok: false, error: 'no_items' });
      const wrongMode = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        add_excluded_item_ids: [a.salami],
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(wrongMode.statusCode).toBe(400);
      expect(await footprint(a)).toEqual(before);
    });

    it('answers 409 item_duplicate for a dish the list already has', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Doppelt (erfunden)' }));
      const res = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        add_items: [{ item_id: a.margherita, size_id: a.s28 }],
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(409);
      expect(OfferRejectionResponseSchema.parse(res.json())).toEqual({
        ok: false,
        error: 'item_duplicate',
        item_ids: [a.margherita],
      });
    });

    it('answers 400 for role in the body', async () => {
      const offerId = await created(a, favouritesBody(a));
      const res = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        price_cents: 220,
        role: 'owner',
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(400);
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const offerId = await created(a, favouritesBody(a));
      const res = await post(app, `/api/offers/${offerId}`, a.desk.cookie, { kaputt: true });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('switching and removing', () => {
    it('switches off and on, the same state again is unchanged', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Schalten (erfunden)' }));
      const off = await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, {
        active: false,
      });
      expect(off.statusCode).toBe(200);
      expect(OfferCommandResponseSchema.parse(off.json())).toEqual({ ok: true, changed: true });
      expect((await offers(a)).offers.find((o) => o.id === offerId)?.active).toBe(false);
      const again = await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, {
        active: false,
      });
      expect(again.json()).toEqual({ ok: true, changed: false });
      const on = await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, { active: true });
      expect(on.json()).toEqual({ ok: true, changed: true });
    });

    it('removes an offer: no longer listed; a repeat after a lost answer is unchanged', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Entfernen (erfunden)' }));
      const res = await post(app, `/api/offers/${offerId}/archive`, a.owner.cookie, {});
      expect(res.statusCode).toBe(200);
      expect(OfferCommandResponseSchema.parse(res.json())).toEqual({ ok: true, changed: true });
      expect((await offers(a)).offers.map((o) => o.id)).not.toContain(offerId);
      const repeat = await post(app, `/api/offers/${offerId}/archive`, a.owner.cookie, {});
      expect(repeat.json()).toEqual({ ok: true, changed: false });
    });

    it('answers 400 for role in the body and 403 for the annahme role', async () => {
      const offerId = await created(a, favouritesBody(a));
      for (const [suffix, body] of [
        ['/active', { active: false, role: 'owner' }],
        ['/archive', { role: 'owner' }],
      ] as const) {
        expect(
          (await post(app, `/api/offers/${offerId}${suffix}`, a.owner.cookie, body)).statusCode,
        ).toBe(400);
      }
      for (const [suffix, body] of [
        ['/active', { active: false }],
        ['/archive', {}],
      ] as const) {
        expect(
          (await post(app, `/api/offers/${offerId}${suffix}`, a.desk.cookie, body)).statusCode,
        ).toBe(403);
      }
    });
  });

  describe('ids that do not exist for the owner', () => {
    const routes: readonly [string, string, Record<string, unknown>][] = [
      ['change', '', { price_cents: 220 }],
      ['switch', '/active', { active: false }],
      ['remove', '/archive', {}],
    ];

    function bodyFor(body: Record<string, unknown>) {
      return 'price_cents' in body
        ? { ...body, idempotency_key: `offer-update-${randomUUID()}` }
        : body;
    }

    it.each(routes)(
      '%s: an offer of another restaurant is 404 and stays as it is',
      async (_l, suffix, body) => {
        const before = await footprint(b);
        const res = await post(
          app,
          `/api/offers/${offerB}${suffix}`,
          a.owner.cookie,
          bodyFor(body),
        );
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
        expect(await footprint(b)).toEqual(before);
        expect((await offers(b)).offers.find((o) => o.id === offerB)).toMatchObject({
          price_cents: 700,
          active: true,
        });
      },
    );

    it.each(routes)(
      '%s: an id that is no uuid and an unknown id are 404 alike',
      async (_l, suffix, body) => {
        for (const id of ['kein-angebot', randomUUID()]) {
          const res = await post(app, `/api/offers/${id}${suffix}`, a.owner.cookie, bodyFor(body));
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual({ error: 'not_found' });
        }
      },
    );

    it('a removed offer can be neither changed nor switched: 404', async () => {
      const offerId = await created(a, favouritesBody(a, { name: 'Weg (erfunden)' }));
      expect(
        (await post(app, `/api/offers/${offerId}/archive`, a.owner.cookie, {})).statusCode,
      ).toBe(200);
      for (const [suffix, body] of [
        ['', { price_cents: 220 }],
        ['/active', { active: false }],
      ] as const) {
        const res = await post(
          app,
          `/api/offers/${offerId}${suffix}`,
          a.owner.cookie,
          bodyFor(body),
        );
        expect(res.statusCode).toBe(404);
      }
    });
  });

  describe('logs', () => {
    it('no route writes the name of an offer into the server log', async () => {
      logLines.length = 0;
      const offerId = await created(a, favouritesBody(a, { name: SECRET_NAME }));
      await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        name: `${SECRET_NAME} 2`,
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      await post(app, '/api/offers', a.owner.cookie, {
        ...favouritesBody(a, { name: SECRET_NAME }),
        role: 'owner',
      });
      await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, { active: false });
      await post(app, `/api/offers/${offerId}/archive`, a.owner.cookie, {});
      await offers(a);
      expect(logLines.length).toBeGreaterThan(0);
      expect(logLines.join('\n')).not.toContain('Geheimtagespreis');
    });
  });

  describe('throttle', () => {
    it(
      'brakes a device that keeps writing, with Retry-After and without touching another tenant',
      async () => {
        const braked = buildApp({
          ownerMenuThrottle: {
            limit: 2,
            tenantLimit: 100,
            windowMs: 60_000,
            maxKeys: 100,
            globalLimit: 100,
          },
        });
        try {
          const send = (f: OfferFixture) =>
            post(braked, '/api/offers', f.owner.cookie, favouritesBody(f));
          expect((await send(a)).statusCode).toBe(201);
          expect((await send(a)).statusCode).toBe(201);
          const limited = await send(a);
          expect(limited.statusCode).toBe(429);
          expect(limited.headers['retry-after']).toBeDefined();
          expect((await send(b)).statusCode).toBe(201);
        } finally {
          await braked.close();
        }
      },
      SLOW_MACHINE_TIMEOUT_MS,
    );
  });
});
