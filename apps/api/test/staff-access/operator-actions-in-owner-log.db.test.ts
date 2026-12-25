import { randomUUID } from 'node:crypto';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedItem,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  OwnerLogResponseSchema,
  STAFF_ACCESS_NAME_HEADER,
  type OwnerLogEntry,
} from '@fluvo/schemas';
import { insertBrokenDelivery } from '../helpers/incomplete-order-fixture.js';
import { favouritesBody, pizzaEveningBody, seedOfferFixture } from '../helpers/offer-fixture.js';
import { amendQuantity } from '../helpers/changed-bon-fixture.js';
import {
  buildAppWithOperatorAccess,
  eventsOf,
  eventsSince,
  openOperatorAccess,
  postAs,
  type OperatorAccess,
  type OperatorAccessApp,
} from '../helpers/operator-access-fixture.js';
import { POSTAL } from '../helpers/printing-fixture.js';
import {
  NOW,
  printedOrder,
  reprintBody,
  seedReprintRestaurant,
} from '../helpers/reprint-route-fixture.js';

// Der Inhaber sieht jede Handlung des Betreibers in seinem Protokoll und kann danach filtern (ADR 0075 Punkt 4,
// Nachtrag 2026-12-25). Ein Betreiber geht einmal durch jede freigeschaltete Handlung; was dabei im Event-Log
// entsteht, muss vollständig unter dem Filter „Betreiber“ stehen.
//
// Die Liste der Handlungen kommt aus der App selbst: Wer eine Route mit `operatorMay(…)` freischaltet und hier keinen
// Fall schreibt, macht den letzten Test rot. Schreibt die neue Route eine Ereignisart, die das Protokoll nicht kennt,
// weist schon `appendOrderEvent` sie ab. Gegen echtes PostgreSQL. Erfundene, erkennbar unechte Testdaten.

type Key = string;

const LATER = new Date(NOW.getTime() + 5 * 60_000);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function recordOpenedRoutes(app: FastifyInstance, opened: Set<Key>): void {
  app.addHook('onRoute', (route: RouteOptions) => {
    if (route.config?.operatorAccess === undefined) return;
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (WRITE_METHODS.has(method)) opened.add(`${method} ${route.url}`);
    }
  });
}

const key = (label: string) => `operator-tour-${label}-${randomUUID()}`;

describe('every action of the operator stands in the log of the owner', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let h: OperatorAccessApp;
  const opened = new Set<Key>();
  const toured = new Set<Key>();
  // Freigeschaltet, aber nur gelesen: Suchen und Vorschauen, die nichts speichern.
  const readOnly = new Set<Key>();

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    h = buildAppWithOperatorAccess(NOW);
    recordOpenedRoutes(h.app, opened);
    await h.app.ready();
  });

  afterAll(async () => {
    await h.app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Alle Seiten des Protokolls unter dem Filter „Betreiber“, wie die Seite des Inhabers sie liest.
  async function operatorLog(ownerCookie: string): Promise<readonly OwnerLogEntry[]> {
    const entries: OwnerLogEntry[] = [];
    let query = 'actor=operator';
    for (let page = 0; page < 20; page += 1) {
      const res = await h.app.inject({
        method: 'GET',
        url: `/api/owner-log?${query}`,
        headers: { cookie: ownerCookie },
      });
      expect(res.statusCode).toBe(200);
      const read = OwnerLogResponseSchema.parse(res.json());
      entries.push(...read.entries);
      if (read.next === null) return entries;
      query = `actor=operator&before_at=${encodeURIComponent(read.next.at)}&before_id=${read.next.id}`;
    }
    throw new Error('the owner log does not end');
  }

  // Eine Tour in einem Restaurant: Jeder Schritt ruft genau eine Route und muss etwas ins Event-Log schreiben.
  function tour(access: OperatorAccess) {
    const written = new Set<string>();
    return {
      written,
      async act(
        route: Key,
        url: string,
        payload: Record<string, unknown> = {},
      ): Promise<Record<string, unknown>> {
        const before = await eventsOf(reader, access.tenantId);
        const res = await postAs(h, access.cookie, url, payload);
        expect(res.statusCode, `${route}: ${res.body}`).toBeLessThan(300);
        const events = await eventsSince(reader, access.tenantId, before);
        expect(events.length, `${route} wrote nothing`).toBeGreaterThan(0);
        for (const event of events) {
          expect(event.actor, `${route}: ${event.type}`).toBe(access.actor);
          written.add(event.id);
        }
        toured.add(route);
        const body: unknown = res.json();
        return typeof body === 'object' && body !== null ? { ...body } : {};
      },
    };
  }

  const idIn = (body: Record<string, unknown>, field: string): string => {
    const value = body[field];
    if (typeof value !== 'string') throw new Error(`test setup: no ${field} in the reply`);
    return value;
  };

  async function expectAllInLog(ownerCookie: string, written: ReadonlySet<string>): Promise<void> {
    const entries = await operatorLog(ownerCookie);
    expect(new Set(entries.map((entry) => entry.id))).toEqual(written);
    expect(entries.every((entry) => entry.actor.kind === 'operator')).toBe(true);
    expect(entries.every((entry) => entry.actor.name === null)).toBe(true);
  }

  it('the menu', async () => {
    const f = await seedOfferFixture(migrator, 'Tour Karte', NOW);
    const access = openOperatorAccess(h, f.tenantId);
    const { act, written } = tour(access);

    const category = idIn(
      await act('POST /api/menu/categories', '/api/menu/categories', {
        name: 'Tourkarte (erfunden)',
        idempotency_key: key('category'),
      }),
      'categoryId',
    );
    const inCategory = `/api/menu/categories/${category}`;
    await act('POST /api/menu/categories/:id/name', `${inCategory}/name`, {
      name: 'Tourkarte neu (erfunden)',
    });
    await act('POST /api/menu/categories/:id/position', `${inCategory}/position`, { position: 0 });
    const newSize = async (name: string) =>
      idIn(
        await act('POST /api/menu/categories/:id/sizes', `${inCategory}/sizes`, {
          name,
          idempotency_key: key('size'),
        }),
        'sizeId',
      );
    const small = await newSize('klein');
    const large = await newSize('gross');
    await act('POST /api/menu/sizes/:id/name', `/api/menu/sizes/${large}/name`, { name: 'groß' });
    await act('POST /api/menu/sizes/:id/position', `/api/menu/sizes/${large}/position`, {
      position: 0,
    });

    const created = await act('POST /api/menu/items', '/api/menu/items', {
      category_id: category,
      name: 'Tourpizza (erfunden)',
      tax_rate: 'reduced',
      allergens: [],
      prices: [{ size_id: small, price_cents: 850 }],
      idempotency_key: key('item'),
    });
    const item = idIn(created, 'itemId');
    const variantIds: unknown = created['variantIds'];
    const variant: unknown = Array.isArray(variantIds) ? variantIds[0] : undefined;
    const atItem = `/api/menu/items/${item}`;
    await act('POST /api/menu/items/:id/prices', `${atItem}/prices`, {
      variant_prices: [{ variant_id: variant, price_cents: 900 }],
    });
    await act('POST /api/menu/items/:id/details', `${atItem}/details`, {
      name: 'Tourpizza neu (erfunden)',
    });
    await act('POST /api/menu/items/:id/legal', `${atItem}/legal`, {
      tax_rate: 'standard',
      warning: { confirmed: true, tax_rate_before: 'reduced' },
    });
    await act('POST /api/menu/items/:id/availability', `${atItem}/availability`, {
      available: false,
    });
    await act('POST /api/menu/items/:id/size-price', `${atItem}/size-price`, {
      size_id: large,
      price_cents: 1200,
    });
    await act('POST /api/menu/items/:id/size-price/remove', `${atItem}/size-price/remove`, {
      size_id: large,
    });
    await act('POST /api/menu/sizes/:id/archive', `/api/menu/sizes/${large}/archive`);

    const ingredient = idIn(
      await act('POST /api/menu/items/:id/ingredients', `${atItem}/ingredients`, {
        name: 'Tomate (erfunden)',
        credit_cents: 50,
      }),
      'ingredientId',
    );
    await act('POST /api/menu/ingredients/:id', `/api/menu/ingredients/${ingredient}`, {
      credit_cents: 60,
    });
    await act(
      'POST /api/menu/ingredients/:id/archive',
      `/api/menu/ingredients/${ingredient}/archive`,
    );

    const option = idIn(
      await act('POST /api/menu/items/:id/options', `${atItem}/options`, {
        name: 'Käse (erfunden)',
        surcharges: [{ variant_id: variant, surcharge_cents: 100 }],
        idempotency_key: key('option'),
      }),
      'optionId',
    );
    await act('POST /api/menu/options/:id/prices', `/api/menu/options/${option}/prices`, {
      surcharges: [{ variant_id: variant, surcharge_cents: 120 }],
    });
    await act('POST /api/menu/options/:id/archive', `/api/menu/options/${option}/archive`);
    await act('POST /api/menu/options/:id/restore', `/api/menu/options/${option}/restore`);

    const group = idIn(
      await act('POST /api/menu/items/:id/choice-groups', `${atItem}/choice-groups`, {
        name: 'Nudelsorte (erfunden)',
        choices: [
          { name: 'Penne (erfunden)', surcharge_cents: 0 },
          { name: 'Rigatoni (erfunden)', surcharge_cents: 50 },
        ],
        idempotency_key: key('group'),
      }),
      'groupId',
    );
    await act('POST /api/menu/choice-groups/:id/name', `/api/menu/choice-groups/${group}/name`, {
      name: 'Nudeln (erfunden)',
    });
    const choice = idIn(
      await act(
        'POST /api/menu/choice-groups/:id/choices',
        `/api/menu/choice-groups/${group}/choices`,
        {
          name: 'Tagliatelle (erfunden)',
          surcharge_cents: 70,
          idempotency_key: key('choice'),
        },
      ),
      'choiceId',
    );
    await act('POST /api/menu/choices/:id', `/api/menu/choices/${choice}`, { surcharge_cents: 80 });
    await act('POST /api/menu/choices/:id/archive', `/api/menu/choices/${choice}/archive`);
    await act(
      'POST /api/menu/items/:id/choice-groups/copy',
      `/api/menu/items/${f.penne}/choice-groups/copy`,
      { from_item_id: item, idempotency_key: key('copy') },
    );
    await act(
      'POST /api/menu/choice-groups/:id/archive',
      `/api/menu/choice-groups/${group}/archive`,
    );

    const unpriced = await seedItem(migrator, f.tenantId, f.pizza, {
      name: 'Pizza ohne Preis (erfunden)',
    });
    await act('POST /api/menu/items/:id/single-price', `/api/menu/items/${unpriced}/single-price`, {
      price_cents: 990,
    });
    const single = await seedItem(migrator, f.tenantId, f.pizza, {
      name: 'Pizza Einheitspreis (erfunden)',
    });
    await seedVariant(migrator, f.tenantId, single, { name: 'Standard', priceCents: 900 });
    await act(
      'POST /api/menu/items/:id/single-price/size',
      `/api/menu/items/${single}/single-price/size`,
      { size_id: f.s32 },
    );

    await act('POST /api/menu/items/:id/archive', `${atItem}/archive`);
    await act('POST /api/menu/items/:id/restore', `${atItem}/restore`);
    const empty = idIn(
      await act('POST /api/menu/categories', '/api/menu/categories', {
        name: 'Leere Kategorie (erfunden)',
        idempotency_key: key('empty'),
      }),
      'categoryId',
    );
    await act('POST /api/menu/categories/:id/archive', `/api/menu/categories/${empty}/archive`);

    await expectAllInLog(f.owner.cookie, written);
  });

  it('delivery area, times, offers and contact data', async () => {
    const f = await seedOfferFixture(migrator, 'Tour Betrieb', NOW);
    const access = openOperatorAccess(h, f.tenantId);
    const { act, written } = tour(access);

    const zone = idIn(
      await act('POST /api/delivery-zones', '/api/delivery-zones', {
        name: 'Tourzone (erfunden)',
        postal_code: '98793',
        delivery_time_minutes: 45,
        delivery_fee_cents: 350,
        min_order_cents: 2000,
      }),
      'zoneId',
    );
    await act('POST /api/delivery-zones/:id', `/api/delivery-zones/${zone}`, {
      delivery_fee_cents: 400,
    });
    await act('POST /api/delivery-zones/:id/archive', `/api/delivery-zones/${zone}/archive`);
    await act('POST /api/pickup-time', '/api/pickup-time', { pickup_time_minutes: 30 });

    await act('POST /api/opening-hours/:weekday', '/api/opening-hours/3', {
      windows: [{ open: '11:00', close: '22:00' }],
    });
    const closure = idIn(
      await act('POST /api/closures', '/api/closures', {
        kind: 'feiertag',
        date_from: '2026-12-24',
        date_to: '2026-12-24',
      }),
      'closureId',
    );
    await act('POST /api/closures/:id/remove', `/api/closures/${closure}/remove`);

    const offer = idIn(await act('POST /api/offers', '/api/offers', favouritesBody(f)), 'offerId');
    await act('POST /api/offers/:id', `/api/offers/${offer}`, {
      price_cents: 220,
      idempotency_key: key('offer'),
    });
    await act('POST /api/offers/:id/active', `/api/offers/${offer}/active`, { active: false });
    await act('POST /api/offers/:id/archive', `/api/offers/${offer}/archive`);
    const combo = idIn(
      await act('POST /api/offers/combos', '/api/offers/combos', pizzaEveningBody(f)),
      'offerId',
    );
    await act('POST /api/offers/combos/:id', `/api/offers/combos/${combo}`, {
      price_cents: 2700,
      idempotency_key: key('combo'),
    });

    await act('POST /api/tenant-profile', '/api/tenant-profile', {
      street_line: 'Musterweg 82 (erfunden)',
      postal_code: '99975',
      city: 'Neudorf (erfunden)',
      phone: '+49 30 23125 482',
    });

    await expectAllInLog(f.owner.cookie, written);
  });

  it('orders and bons', async () => {
    const f = await seedReprintRestaurant(migrator, { role: 'owner' });
    const { itemId, variantId } = f.restaurant;
    const items = (quantity: number) => [{ item_id: itemId, variant_id: variantId, quantity }];
    const deliveryBody = (label: string) => ({
      order_type: 'delivery',
      idempotency_key: key(label),
      items: items(1),
      delivery_address: {
        postal_code: POSTAL,
        city_district: 'Tourviertel (erfunden)',
        street: 'Tourgasse (erfunden)',
        house_number: '82',
      },
      contact_name: 'Testkundin Tour (erfunden)',
      contact_phone: '+49 30 23125 483',
    });
    const received = async (): Promise<string> => {
      const result = await withTenant(f.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'takeaway',
            channel: 'voice',
            actor: 'voice',
            idempotency_key: key('received'),
            items: items(1),
            contact_name: 'Testkundin Tour (erfunden)',
          },
          { now: () => NOW, newId: () => randomUUID() },
        ),
      );
      if (!result.ok) throw new Error(`test setup: order not created (${result.error})`);
      return result.order_id;
    };
    // Alle Vorbereitungen vor der Tour: Der Druck läuft über eigene Wege und schreibt als Personal oder Gerät.
    const acknowledged = await received();
    const cancelled = await received();
    const single = await printedOrder(f, 'takeaway');
    const changed = await printedOrder(f, 'takeaway');
    await amendQuantity(f.restaurant, changed, 2, LATER);
    const decided = await printedOrder(f, 'delivery');
    await amendQuantity(f.restaurant, decided, 2, LATER);
    const broken = await insertBrokenDelivery(migrator, f.tenantId, {
      state: 'cancelled_with_event',
      businessDate: '2026-10-06',
    });
    // Eine Lieferung ohne Straße nimmt nur eine Person an; der Betreiber darf die Adresse nachtragen.
    const withoutStreet = await postAs(h, f.session.cookie, '/api/orders', {
      ...deliveryBody('no-street'),
      delivery_address: { postal_code: POSTAL, city_district: 'Tourviertel (erfunden)' },
    });
    const gap = idIn({ ...withoutStreet.json<Record<string, unknown>>() }, 'order_id');

    const access = openOperatorAccess(h, f.tenantId);
    const { act, written } = tour(access);

    const delivery = idIn(
      await act('POST /api/orders', '/api/orders', deliveryBody('delivery')),
      'order_id',
    );
    await act('POST /api/orders/:id/delivery-address', `/api/orders/${gap}/delivery-address`, {
      idempotency_key: key('address'),
      street: 'Tourgasse (erfunden)',
      house_number: '82',
    });
    await act('POST /api/orders/:id/note', `/api/orders/${delivery}/note`, {
      idempotency_key: key('note'),
      note: 'Klingel defekt (erfunden)',
    });
    await act('POST /api/orders/:id/amend', `/api/orders/${delivery}/amend`, {
      idempotency_key: key('amend'),
      items: items(2),
    });
    await act('POST /api/orders/:id/advance', `/api/orders/${delivery}/advance`, {
      to: 'delivered',
    });

    const pickup = idIn(
      await act('POST /api/orders', '/api/orders', {
        order_type: 'pickup',
        idempotency_key: key('pickup'),
        items: items(1),
        confirmed_minutes: 20,
      }),
      'order_id',
    );
    await act('POST /api/orders/:id/time', `/api/orders/${pickup}/time`, {
      idempotency_key: key('time'),
      confirmed_minutes: 40,
    });
    await act('POST /api/orders/:id/advance', `/api/orders/${pickup}/advance`, {
      to: 'handed_over',
    });

    // Die Antwort auf „Adresse merken?“ schreibt ein eigenes Ereignis neben der Anlage.
    const asked = await eventsOf(reader, f.tenantId);
    await act('POST /api/orders', '/api/orders', {
      ...deliveryBody('consent'),
      remember_customer: 'no',
    });
    const answered = await eventsSince(reader, f.tenantId, asked);
    expect(answered.map((event) => event.type).sort()).toEqual([
      'consent.recorded',
      'order.created',
    ]);
    const notCollected = idIn(
      await act('POST /api/orders', '/api/orders', {
        order_type: 'pickup',
        idempotency_key: key('not-collected'),
        items: items(1),
        confirmed_minutes: 20,
      }),
      'order_id',
    );
    await act('POST /api/orders/:id/advance', `/api/orders/${notCollected}/advance`, {
      to: 'ended_unpaid',
      reason: 'nicht_abgeholt',
    });

    await act('POST /api/orders/:id/acknowledge', `/api/orders/${acknowledged}/acknowledge`);
    await act('POST /api/orders/:id/cancel', `/api/orders/${cancelled}/cancel`, {
      reason: 'kunde_abgesagt',
    });
    await act('POST /api/incomplete-orders/review', '/api/incomplete-orders/review', {
      order_ids: [broken],
    });

    await act(
      'POST /api/orders/:id/reprint',
      `/api/orders/${single}/reprint`,
      reprintBody('single'),
    );
    await act('POST /api/orders/:id/changed-bon', `/api/orders/${changed}/changed-bon`, {
      revision: 2,
      idempotency_key: key('changed'),
    });
    const detail = await h.app.inject({
      method: 'GET',
      url: `/api/orders/${decided}`,
      headers: { cookie: access.cookie, [STAFF_ACCESS_NAME_HEADER]: access.name },
    });
    const notice: unknown = Reflect.get(detail.json(), 'reprint_notice');
    await act('POST /api/orders/:id/reprint-decision', `/api/orders/${decided}/reprint-decision`, {
      decision: 'driver_informed',
      idempotency_key: key('decision'),
      notice_seq:
        typeof notice === 'object' && notice !== null ? Reflect.get(notice, 'notice_seq') : null,
    });

    await expectAllInLog(f.session.cookie, written);
  });

  it('searches and previews write nothing, so there is nothing to show', async () => {
    const f = await seedReprintRestaurant(migrator, { role: 'owner' });
    const { itemId, variantId } = f.restaurant;
    const access = openOperatorAccess(h, f.tenantId);
    const before = await eventsOf(reader, f.tenantId);
    for (const [url, payload] of [
      ['/api/orders/search', { phone_suffix: '483' }],
      [
        '/api/orders/preview',
        {
          order_type: 'takeaway',
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
      ],
      ['/api/streets/search', { prefix: 'Tourgasse' }],
      ['/api/menu/search', { query: 'Pizza' }],
      [
        '/api/offers/combos/toppings',
        { selection: { mode: 'items', items: [{ item_id: itemId, size_id: null }] } },
      ],
    ] as const) {
      const res = await postAs(h, access.cookie, url, payload);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
      readOnly.add(`POST ${url}`);
    }
    expect(await eventsSince(reader, f.tenantId, before)).toEqual([]);
  });

  it('two restaurants: the filter shows the actions in A only to the owner of A', async () => {
    const a = await seedOfferFixture(migrator, 'Tour A', NOW);
    const b = await seedOfferFixture(migrator, 'Tour B', NOW);
    const { act, written } = tour(openOperatorAccess(h, a.tenantId));
    await act('POST /api/pickup-time', '/api/pickup-time', { pickup_time_minutes: 30 });

    await expectAllInLog(a.owner.cookie, written);
    expect(await operatorLog(b.owner.cookie)).toEqual([]);
  });

  it('covers every write route opened to the operator', () => {
    expect([...toured, ...readOnly].sort()).toEqual([...opened].sort());
  });
});
