import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedOption,
  seedOptionVariantPrice,
  type DbClient,
} from '@fluvo/db/testing';
import {
  ComboRejectionResponseSchema,
  ComboToppingsResponseSchema,
  CreateOfferResponseSchema,
  OfferCommandResponseSchema,
  OwnerCombosResponseSchema,
  OwnerOffersResponseSchema,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';
import {
  favouritesBody,
  pizzaEveningBody,
  seedOfferFixture,
  type OfferFixture,
} from './helpers/offer-fixture.js';

// Kombi-Angebote ueber die Routen (ADR 0065, Nachtrag 2026-11-19): lesen, anlegen, aendern; an/aus und entfernen ueber
// die Routen der Angebote. Nur der Inhaber kommt durch, vor jeder Pruefung des Bodys. Tenant, Akteur und Rolle stammen
// nur aus der Sitzung; ein Fremdfeld ist 400. Fremdes und Unbekanntes ist 404 und aendert nichts. Fachliche
// Ablehnungen sind 409 mit Code, Stelle des Bestandteils und den betroffenen Gerichten. Im Protokoll des Servers steht
// nie der Name einer Kombi. `GET /offers` bleibt, wie es war. Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

const GENEROUS = {
  limit: 1000,
  tenantLimit: 1000,
  windowMs: 60_000,
  maxKeys: 100,
  globalLimit: 1000,
};

// Ein Name, der nur in Bodys steht: Er darf in keiner Logzeile auftauchen.
const SECRET_NAME = 'Geheimkombi Zeta (erfunden)';
// Ebenso ein auffaelliger Belag-Name.
const SECRET_TOPPING = 'Geheimbelag Ypsilon (erfunden)';

// Ein Extra mit Aufpreis auf einer Variante.
async function seedExtra(
  migrator: DbClient,
  f: OfferFixture,
  itemId: string,
  variantId: string,
  name: string,
): Promise<void> {
  const optionId = await seedOption(migrator, f.tenantId, itemId, { name });
  await seedOptionVariantPrice(migrator, f.tenantId, {
    itemId,
    optionId,
    variantId,
    surchargeCents: 150,
  });
}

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

const updateKey = () => `combo-update-${randomUUID()}`;

describe('owner combo routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: OfferFixture;
  let b: OfferFixture;
  let comboB: string;
  const logLines: string[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferFixture(migrator, 'Kombi-Routen A');
    b = await seedOfferFixture(migrator, 'Kombi-Routen B');
    app = buildApp({ ownerMenuThrottle: GENEROUS, log: collectingLog(logLines) });
    // Schinken bei beiden; Trueffel nur bei B — er darf bei A nirgends erscheinen.
    await seedExtra(migrator, a, a.margherita, a.margherita32, 'Schinken');
    await seedExtra(migrator, b, b.margherita, b.margherita32, 'Schinken');
    await seedExtra(migrator, b, b.margherita, b.margherita32, 'Trüffel (erfunden)');
    comboB = await created(b, pizzaEveningBody(b));
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function created(f: OfferFixture, body: Record<string, unknown>): Promise<string> {
    const res = await post(app, '/api/offers/combos', f.owner.cookie, body);
    expect(res.statusCode, res.body).toBe(201);
    return CreateOfferResponseSchema.parse(res.json()).offerId;
  }

  async function combos(f: OfferFixture) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/offers/combos',
      headers: { cookie: f.owner.cookie },
    });
    expect(res.statusCode).toBe(200);
    return OwnerCombosResponseSchema.parse(res.json());
  }

  async function comboOf(f: OfferFixture, offerId: string) {
    return (await combos(f)).combos.find((c) => c.id === offerId);
  }

  // Alles, was ein Restaurant an Angeboten, Bestandteilen, Auswahl, Belaegen und Ereignissen hat.
  async function footprint(f: OfferFixture) {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<Record<string, string | number>>(
        `select (select coalesce(json_agg(o order by o.id)::text, '[]') from offers o) as offers,
                (select coalesce(json_agg(c order by c.id)::text, '[]') from offer_combo_components c)
                  as components,
                (select coalesce(json_agg(i order by i.id)::text, '[]') from offer_combo_component_items i)
                  as items,
                (select coalesce(json_agg(t order by t.id)::text, '[]') from offer_combo_included_toppings t)
                  as toppings,
                (select count(*)::int from order_events) as events`,
      );
      return res.rows[0];
    });
  }

  async function eventsOf(f: OfferFixture, offerId: string) {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where payload->>'offer_id' = $1 order by seq, id`,
        [offerId],
      );
      return res.rows;
    });
  }

  describe('GET /offers/combos', () => {
    it('lists the own combos, also switched off, never those of another restaurant with the same name', async () => {
      const offerId = await created(a, pizzaEveningBody(a, { active: false }));
      const asA = await combos(a);
      expect(asA.combos.find((c) => c.id === offerId)).toMatchObject({
        name: 'Pizza-Abend (erfunden)',
        price_cents: 2800,
        active: false,
        cheapest_list_price_sum_cents: 3690,
      });
      expect(asA.combos.find((c) => c.id === offerId)?.components.map((c) => c.quantity)).toEqual([
        2, 1, 1,
      ]);
      const seenByA = JSON.stringify(asA);
      for (const secret of [comboB, b.pizza, b.penne, b.cola])
        expect(seenByA).not.toContain(secret);
      expect(seenByA.toLowerCase()).not.toContain('trüffel');
      expect(asA.combos.find((c) => c.id === offerId)?.components[0]?.available_toppings).toEqual([
        { key: 'schinken', name: 'Schinken' },
      ]);
      const asB = await combos(b);
      expect(asB.combos.map((c) => c.id)).toContain(comboB);
      expect(JSON.stringify(asB)).not.toContain(offerId);
    });

    it('answers 403 for the annahme role and 401 without a session', async () => {
      const desk = await app.inject({
        method: 'GET',
        url: '/api/offers/combos',
        headers: { cookie: a.desk.cookie },
      });
      expect(desk.statusCode).toBe(403);
      const none = await app.inject({ method: 'GET', url: '/api/offers/combos' });
      expect(none.statusCode).toBe(401);
    });

    it('logs a combo that needs maintenance by id and code, once, never by name', async () => {
      const offerId = await created(
        a,
        pizzaEveningBody(a, { name: SECRET_NAME, price_cents: 5000 }),
      );
      logLines.length = 0;
      const combo = await comboOf(a, offerId);
      expect(combo?.warnings).toContainEqual({ code: 'not_cheaper', component_index: null });
      const noted = logLines.filter((line) => line.includes(offerId));
      expect(noted.some((line) => line.includes('not_cheaper'))).toBe(true);
      const count = noted.length;
      await combos(a);
      expect(logLines.filter((line) => line.includes(offerId))).toHaveLength(count);
      expect(logLines.join('\n')).not.toContain('Geheimkombi');
    });

    it('GET /offers still lists daily prices only, in its old form', async () => {
      const comboId = await created(a, pizzaEveningBody(a));
      const daily = await post(app, '/api/offers', a.owner.cookie, favouritesBody(a));
      expect(daily.statusCode).toBe(201);
      const res = await app.inject({
        method: 'GET',
        url: '/api/offers',
        headers: { cookie: a.owner.cookie },
      });
      expect(res.statusCode).toBe(200);
      const read = OwnerOffersResponseSchema.parse(res.json());
      expect(read.offers.map((o) => o.id)).toContain(
        CreateOfferResponseSchema.parse(daily.json()).offerId,
      );
      expect(JSON.stringify(read)).not.toContain(comboId);
    });
  });

  describe('POST /offers/combos', () => {
    it('creates a combo: 201, listed, the event carries the actor of the session', async () => {
      const offerId = await created(a, pizzaEveningBody(a));
      expect(await comboOf(a, offerId)).toBeDefined();
      expect(await eventsOf(a, offerId)).toEqual([
        { type: 'menu_offer.created', actor: a.owner.actor },
      ]);
    });

    it('creates one combo and one event for the same key twice', async () => {
      const body = pizzaEveningBody(a, { name: 'Zweimal Kombi (erfunden)' });
      const first = await created(a, body);
      const second = await created(a, body);
      expect(second).toBe(first);
      expect(
        (await combos(a)).combos.filter((c) => c.name === 'Zweimal Kombi (erfunden)'),
      ).toHaveLength(1);
      expect(await eventsOf(a, first)).toHaveLength(1);
    });

    it('answers 400 for role, actor or tenant in the body or without a key, and writes nothing', async () => {
      const before = await footprint(a);
      for (const extra of [
        { role: 'owner' },
        { actor: a.owner.actor },
        { tenant_id: b.tenantId },
      ]) {
        const res = await post(app, '/api/offers/combos', a.owner.cookie, {
          ...pizzaEveningBody(a),
          ...extra,
        });
        expect(res.statusCode).toBe(400);
      }
      const missingKey = pizzaEveningBody(a);
      Reflect.deleteProperty(missingKey, 'idempotency_key');
      expect((await post(app, '/api/offers/combos', a.owner.cookie, missingKey)).statusCode).toBe(
        400,
      );
      expect(await footprint(a)).toEqual(before);
    });

    it('answers 403 for the annahme role before looking at the body', async () => {
      const before = await footprint(a);
      const res = await post(app, '/api/offers/combos', a.desk.cookie, { kaputt: true });
      expect(res.statusCode).toBe(403);
      const valid = await post(app, '/api/offers/combos', a.desk.cookie, pizzaEveningBody(a));
      expect(valid.statusCode).toBe(403);
      expect(await footprint(a)).toEqual(before);
    });

    // Ersetzt den Bestandteil an der Stelle `index` des „Pizza-Abends“.
    function withComponent(f: OfferFixture, index: number, component: Record<string, unknown>) {
      const body = pizzaEveningBody(f);
      return {
        ...body,
        components: body.components.map((c, i) => (i === index ? { ...c, ...component } : c)),
      };
    }

    it.each<[string, (f: OfferFixture) => Record<string, unknown>, (f: OfferFixture) => unknown]>([
      [
        'no_items',
        (f) => withComponent(f, 1, { selection: { mode: 'items', items: [] } }),
        () => ({ ok: false, error: 'no_items', component_index: 1 }),
      ],
      [
        'toppings_missing',
        (f) => withComponent(f, 0, { included_toppings: [] }),
        () => ({ ok: false, error: 'toppings_missing', component_index: 0 }),
      ],
      [
        'topping_duplicate',
        (f) => withComponent(f, 0, { included_toppings: ['Schinken', ' schinken'] }),
        () => ({ ok: false, error: 'topping_duplicate', component_index: 0 }),
      ],
      [
        'size_not_in_category',
        (f) =>
          withComponent(f, 2, {
            selection: { mode: 'items', items: [{ item_id: f.cola, size_id: f.s32 }] },
          }),
        (f) => ({
          ok: false,
          error: 'size_not_in_category',
          component_index: 2,
          item_ids: [f.cola],
        }),
      ],
      [
        'size_not_priced',
        (f) =>
          withComponent(f, 1, {
            selection: { mode: 'items', items: [{ item_id: f.salami, size_id: f.s32 }] },
          }),
        (f) => ({ ok: false, error: 'size_not_priced', component_index: 1, item_ids: [f.salami] }),
      ],
      [
        'no_components',
        (f) => pizzaEveningBody(f, { components: [] }),
        () => ({ ok: false, error: 'no_components' }),
      ],
      [
        'too_many_pieces',
        (f) => withComponent(f, 0, { quantity: 19 }),
        () => ({ ok: false, error: 'too_many_pieces' }),
      ],
      [
        'no_days',
        (f) => pizzaEveningBody(f, { weekdays: [], holidays: false }),
        () => ({ ok: false, error: 'no_days' }),
      ],
      [
        'exclude_outside_category',
        (f) =>
          withComponent(f, 0, {
            selection: {
              mode: 'category',
              category_id: f.pizza,
              size_id: f.s32,
              excluded_item_ids: [f.penne],
            },
          }),
        (f) => ({
          ok: false,
          error: 'exclude_outside_category',
          component_index: 0,
          item_ids: [f.penne],
        }),
      ],
      [
        'overlapping_sizes',
        (f) =>
          withComponent(f, 1, {
            selection: {
              mode: 'items',
              items: [
                { item_id: f.margherita, size_id: null },
                { item_id: f.margherita, size_id: f.s32 },
              ],
            },
          }),
        (f) => ({
          ok: false,
          error: 'overlapping_sizes',
          component_index: 1,
          item_ids: [f.margherita],
        }),
      ],
      [
        'item_duplicate',
        (f) =>
          withComponent(f, 2, {
            selection: {
              mode: 'items',
              items: [
                { item_id: f.cola, size_id: f.sDrink },
                { item_id: f.cola, size_id: f.sDrink },
              ],
            },
          }),
        (f) => ({ ok: false, error: 'item_duplicate', component_index: 2, item_ids: [f.cola] }),
      ],
    ])(
      'answers 409 %s with the place of the component and writes nothing',
      async (_code, body, expected) => {
        const before = await footprint(a);
        const res = await post(app, '/api/offers/combos', a.owner.cookie, body(a));
        expect(res.statusCode).toBe(409);
        expect(ComboRejectionResponseSchema.parse(res.json())).toEqual(expected(a));
        expect(await footprint(a)).toEqual(before);
      },
    );

    it('takes up to 50 topping names per component and answers 400 for more, writing nothing', async () => {
      const names = (n: number) => Array.from({ length: n }, (_, i) => `Belag ${i} (erfunden)`);
      const fifty = await post(
        app,
        '/api/offers/combos',
        a.owner.cookie,
        withComponent(a, 0, { included_toppings: names(50) }),
      );
      expect(fifty.statusCode, fifty.body).toBe(201);
      const before = await footprint(a);
      const more = await post(
        app,
        '/api/offers/combos',
        a.owner.cookie,
        withComponent(a, 0, { included_toppings: names(51) }),
      );
      expect(more.statusCode).toBe(400);
      expect(await footprint(a)).toEqual(before);
    });

    it('the same key in two restaurants creates a combo in each: two 201', async () => {
      const key = `combo-${randomUUID()}`;
      const inA = await created(a, pizzaEveningBody(a, { idempotency_key: key }));
      const inB = await created(b, pizzaEveningBody(b, { idempotency_key: key }));
      expect(inB).not.toBe(inA);
      expect(await comboOf(a, inA)).toBeDefined();
      expect(await comboOf(b, inB)).toBeDefined();
    });

    it('answers 409 idempotency_key_reused for the same key with another combo', async () => {
      const body = pizzaEveningBody(a, { name: 'Schluessel Kombi (erfunden)' });
      await created(a, body);
      const res = await post(app, '/api/offers/combos', a.owner.cookie, {
        ...body,
        price_cents: 2700,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('answers 404 for a category or dish of another restaurant and writes nothing at either', async () => {
      const beforeA = await footprint(a);
      const beforeB = await footprint(b);
      const foreignCategory = await post(
        app,
        '/api/offers/combos',
        a.owner.cookie,
        withComponent(a, 0, {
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
        '/api/offers/combos',
        a.owner.cookie,
        withComponent(a, 2, {
          selection: { mode: 'items', items: [{ item_id: b.cola, size_id: null }] },
        }),
      );
      expect(foreignDish.statusCode).toBe(404);
      expect(await footprint(a)).toEqual(beforeA);
      expect(await footprint(b)).toEqual(beforeB);
    });
  });

  describe('POST /offers/combos/:id', () => {
    it('changes the own combo, its price and its components as a whole', async () => {
      const offerId = await created(a, pizzaEveningBody(a, { name: 'Aendern Kombi (erfunden)' }));
      const res = await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, {
        price_cents: 2600,
        components: [pizzaEveningBody(a).components[0]],
        idempotency_key: updateKey(),
      });
      expect(res.statusCode).toBe(200);
      expect(OfferCommandResponseSchema.parse(res.json())).toEqual({ ok: true, changed: true });
      const combo = await comboOf(a, offerId);
      expect(combo?.price_cents).toBe(2600);
      expect(combo?.components).toHaveLength(1);
      expect((await eventsOf(a, offerId)).map((e) => e.actor)).toEqual([
        a.owner.actor,
        a.owner.actor,
      ]);
    });

    it('a repeat with the same key gets the first answer and writes one event', async () => {
      const offerId = await created(a, pizzaEveningBody(a));
      const body = { price_cents: 2500, idempotency_key: updateKey() };
      const first = await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, body);
      const second = await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, body);
      expect(first.json()).toEqual({ ok: true, changed: true });
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual({ ok: true, changed: true });
      // Angebots-Ereignisse haben keine Folgenummer; verglichen wird ohne Reihenfolge.
      expect((await eventsOf(a, offerId)).map((e) => e.type).sort()).toEqual([
        'menu_offer.created',
        'menu_offer.updated',
      ]);
    });

    it('answers 409 with the place of the component and changes nothing', async () => {
      const offerId = await created(a, pizzaEveningBody(a));
      const before = await footprint(a);
      const body = pizzaEveningBody(a);
      const res = await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, {
        components: [body.components[0], { ...body.components[1], included_topping_count: 1 }],
        idempotency_key: updateKey(),
      });
      expect(res.statusCode).toBe(409);
      expect(ComboRejectionResponseSchema.parse(res.json())).toEqual({
        ok: false,
        error: 'toppings_missing',
        component_index: 1,
      });
      expect(await footprint(a)).toEqual(before);
    });

    it('answers 400 for role in the body or an empty change, 403 for the annahme role before the body', async () => {
      const offerId = await created(a, pizzaEveningBody(a));
      for (const body of [
        { price_cents: 2500, role: 'owner', idempotency_key: updateKey() },
        { idempotency_key: updateKey() },
        { price_cents: 2500 },
      ]) {
        expect(
          (await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, body)).statusCode,
        ).toBe(400);
      }
      const desk = await post(app, `/api/offers/combos/${offerId}`, a.desk.cookie, {
        kaputt: true,
      });
      expect(desk.statusCode).toBe(403);
    });

    it('changing the own combo with dishes or a category of another restaurant is 404 and changes neither', async () => {
      const offerId = await created(a, pizzaEveningBody(a));
      const beforeA = await footprint(a);
      const beforeB = await footprint(b);
      const own = pizzaEveningBody(a).components;
      for (const foreign of [
        { ...own[2], selection: { mode: 'items', items: [{ item_id: b.cola, size_id: null }] } },
        {
          ...own[0],
          selection: {
            mode: 'category',
            category_id: b.pizza,
            size_id: null,
            excluded_item_ids: [],
          },
        },
      ]) {
        const res = await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, {
          components: [own[1], foreign],
          idempotency_key: updateKey(),
        });
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
      }
      expect(await footprint(a)).toEqual(beforeA);
      expect(await footprint(b)).toEqual(beforeB);
    });

    it('the daily-price route does not change a combo, the combo route no daily price: 404', async () => {
      const comboId = await created(a, pizzaEveningBody(a));
      const daily = await post(app, '/api/offers', a.owner.cookie, favouritesBody(a));
      const dailyId = CreateOfferResponseSchema.parse(daily.json()).offerId;
      const before = await footprint(a);
      const viaDaily = await post(app, `/api/offers/${comboId}`, a.owner.cookie, {
        price_cents: 2000,
        idempotency_key: updateKey(),
      });
      expect(viaDaily.statusCode).toBe(404);
      const viaCombo = await post(app, `/api/offers/combos/${dailyId}`, a.owner.cookie, {
        price_cents: 200,
        idempotency_key: updateKey(),
      });
      expect(viaCombo.statusCode).toBe(404);
      expect(viaCombo.json()).toEqual({ error: 'not_found' });
      expect(await footprint(a)).toEqual(before);
    });
  });

  describe('switching and removing over the routes of the offers', () => {
    it('switches a combo off and on; the same state again is unchanged', async () => {
      const offerId = await created(a, pizzaEveningBody(a, { name: 'Schalten Kombi (erfunden)' }));
      const off = await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, {
        active: false,
      });
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ ok: true, changed: true });
      expect((await comboOf(a, offerId))?.active).toBe(false);
      const again = await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, {
        active: false,
      });
      expect(again.json()).toEqual({ ok: true, changed: false });
      const on = await post(app, `/api/offers/${offerId}/active`, a.owner.cookie, { active: true });
      expect(on.json()).toEqual({ ok: true, changed: true });
      expect((await comboOf(a, offerId))?.active).toBe(true);
    });

    it('removes a combo: no longer listed, can no longer be changed; a repeat is unchanged', async () => {
      const offerId = await created(a, pizzaEveningBody(a, { name: 'Entfernen Kombi (erfunden)' }));
      const res = await post(app, `/api/offers/${offerId}/archive`, a.owner.cookie, {});
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, changed: true });
      expect(await comboOf(a, offerId)).toBeUndefined();
      const repeat = await post(app, `/api/offers/${offerId}/archive`, a.owner.cookie, {});
      expect(repeat.json()).toEqual({ ok: true, changed: false });
      const change = await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, {
        price_cents: 2500,
        idempotency_key: updateKey(),
      });
      expect(change.statusCode).toBe(404);
    });
  });

  describe('a combo of another restaurant or an unknown id', () => {
    const routes: readonly [string, string, string, () => Record<string, unknown>][] = [
      [
        'change',
        '/api/offers/combos/',
        '',
        () => ({ price_cents: 2500, idempotency_key: updateKey() }),
      ],
      ['switch', '/api/offers/', '/active', () => ({ active: false })],
      ['remove', '/api/offers/', '/archive', () => ({})],
    ];

    it.each(routes)(
      '%s: a combo of another restaurant is 404 and stays as it is',
      async (_l, prefix, suffix, body) => {
        const before = await footprint(b);
        const res = await post(app, `${prefix}${comboB}${suffix}`, a.owner.cookie, body());
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
        expect(await footprint(b)).toEqual(before);
        expect(await comboOf(b, comboB)).toMatchObject({ price_cents: 2800, active: true });
      },
    );

    it.each(routes)(
      '%s: an id that is no uuid and an unknown id are 404 alike',
      async (_l, prefix, suffix, body) => {
        for (const id of ['keine-kombi', randomUUID()]) {
          const res = await post(app, `${prefix}${id}${suffix}`, a.owner.cookie, body());
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual({ error: 'not_found' });
        }
      },
    );
  });

  describe('POST /offers/combos/toppings', () => {
    function toppingsOf(f: OfferFixture, selection: Record<string, unknown>) {
      return post(app, '/api/offers/combos/toppings', f.owner.cookie, { selection });
    }

    it('names the extras of the dishes a selection takes, as the list does for a stored combo', async () => {
      const res = await toppingsOf(a, {
        mode: 'category',
        category_id: a.pizza,
        size_id: a.s32,
        excluded_item_ids: [],
      });
      expect(res.statusCode).toBe(200);
      const read = ComboToppingsResponseSchema.parse(res.json());
      expect(read).toEqual({ available_toppings: [{ key: 'schinken', name: 'Schinken' }] });
      const stored = await created(a, pizzaEveningBody(a));
      expect((await comboOf(a, stored))?.components[0]?.available_toppings).toEqual(
        read.available_toppings,
      );
    });

    it('an excluded dish, another size and an empty list give no extras', async () => {
      for (const selection of [
        {
          mode: 'category',
          category_id: a.pizza,
          size_id: a.s32,
          excluded_item_ids: [a.margherita],
        },
        { mode: 'category', category_id: a.pizza, size_id: a.s28, excluded_item_ids: [] },
        { mode: 'items', items: [] },
      ]) {
        const res = await toppingsOf(a, selection);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ available_toppings: [] });
      }
    });

    it('each restaurant sees only its own extras for its own menu', async () => {
      const asB = await toppingsOf(b, {
        mode: 'items',
        items: [{ item_id: b.margherita, size_id: null }],
      });
      expect(asB.json()).toEqual({
        available_toppings: [
          { key: 'schinken', name: 'Schinken' },
          { key: 'trüffel (erfunden)', name: 'Trüffel (erfunden)' },
        ],
      });
      const asA = await toppingsOf(a, {
        mode: 'items',
        items: [{ item_id: a.margherita, size_id: null }],
      });
      expect(asA.json()).toEqual({ available_toppings: [{ key: 'schinken', name: 'Schinken' }] });
    });

    it('a category, size or dish of another restaurant and an unknown id are 404', async () => {
      for (const selection of [
        { mode: 'category', category_id: b.pizza, size_id: null, excluded_item_ids: [] },
        { mode: 'category', category_id: a.pizza, size_id: b.s32, excluded_item_ids: [] },
        { mode: 'category', category_id: a.pizza, size_id: null, excluded_item_ids: [b.salami] },
        { mode: 'items', items: [{ item_id: b.margherita, size_id: null }] },
        { mode: 'items', items: [{ item_id: a.margherita, size_id: b.s32 }] },
        { mode: 'items', items: [{ item_id: randomUUID(), size_id: null }] },
      ]) {
        const res = await toppingsOf(a, selection);
        expect(res.statusCode, JSON.stringify(selection)).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
      }
    });

    it('answers 403 for the annahme role before the body, 400 for a body with other fields', async () => {
      const desk = await post(app, '/api/offers/combos/toppings', a.desk.cookie, { kaputt: true });
      expect(desk.statusCode).toBe(403);
      const none = await post(app, '/api/offers/combos/toppings', undefined, {
        selection: { mode: 'items', items: [] },
      });
      expect(none.statusCode).toBe(401);
      for (const body of [
        { selection: { mode: 'items', items: [] }, role: 'owner' },
        { selection: { mode: 'items', items: [] }, included_toppings: [] },
        {},
      ]) {
        const res = await post(app, '/api/offers/combos/toppings', a.owner.cookie, body);
        expect(res.statusCode).toBe(400);
      }
    });

    it(
      'shares the brake of the owner maintenance, per device and without touching another tenant',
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
            post(braked, '/api/offers/combos/toppings', f.owner.cookie, {
              selection: { mode: 'items', items: [] },
            });
          expect((await send(a)).statusCode).toBe(200);
          expect((await send(a)).statusCode).toBe(200);
          const limited = await send(a);
          expect(limited.statusCode).toBe(429);
          expect(limited.headers['retry-after']).toBeDefined();
          expect((await send(b)).statusCode).toBe(200);
        } finally {
          await braked.close();
        }
      },
      SLOW_MACHINE_TIMEOUT_MS,
    );
  });

  describe('logs', () => {
    it('no combo route writes the name of a combo into the server log', async () => {
      logLines.length = 0;
      const offerId = await created(a, pizzaEveningBody(a, { name: SECRET_NAME }));
      await post(app, `/api/offers/combos/${offerId}`, a.owner.cookie, {
        name: `${SECRET_NAME} 2`,
        idempotency_key: updateKey(),
      });
      await post(app, '/api/offers/combos', a.owner.cookie, {
        ...pizzaEveningBody(a, { name: SECRET_NAME }),
        role: 'owner',
      });
      // Ein Belag, den kein Gericht hat: Die Warnung kommt ins Log, der Name nicht.
      const evening = pizzaEveningBody(a);
      const withTopping = await created(a, {
        ...evening,
        components: [{ ...evening.components[0], included_toppings: [SECRET_TOPPING, 'Schinken'] }],
      });
      await post(app, '/api/offers/combos/toppings', a.owner.cookie, {
        selection: { mode: 'items', items: [{ item_id: a.margherita, size_id: null }] },
      });
      await combos(a);
      expect(logLines.length).toBeGreaterThan(0);
      expect(
        logLines.some((line) => line.includes(withTopping) && line.includes('topping_not_offered')),
      ).toBe(true);
      const log = logLines.join('\n').toLowerCase();
      expect(log).not.toContain('geheimkombi');
      expect(log).not.toContain('geheimbelag');
    });
  });
});
