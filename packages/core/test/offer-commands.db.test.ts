import {
  createMenuCategory,
  createOffer,
  createOrder,
  quoteOrder,
  readOwnerLog,
  type CreateOfferResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedOrderEvent,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOfferInput, CreateOrderResult, OrderQuote } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Anlegen eines Tagespreis-Angebots (ADR 0065 Punkt 2) gegen echtes PostgreSQL als `fluvo_app`, Uhr und IDs
// hereingereicht: Nur der Inhaber legt an; gespeichert wird zugeschnitten und sortiert, als Kategorie mit Ausnahmen
// oder als Liste einzelner Gerichte. Jede Ablehnung ist typisiert und schreibt nichts. Das Protokoll traegt nur IDs und
// den Preis (ADR 0052), der Name kommt beim Lesen aus `offers`. Fremdes ist `not_found` und bleibt unberuehrt.
// Erfundene Namen und Daten.

const TZ = 'Europe/Berlin';
const CUTOFF = '04:00';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000178';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000178';
const owner = { role: 'owner', actor: OWNER } as const;

// November in Europe/Berlin ist UTC+1. 2026-11-16 ist ein Montag, 2026-11-17 ein Dienstag.
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const CREATED_AT = new Date('2026-11-15T09:30:00.000Z');
const deps = fixedDeps(CREATED_AT);
const MONDAY = 1;

interface Side {
  readonly tenantId: string;
  readonly pizza: string;
  readonly pasta: string;
  readonly drinks: string;
  readonly closedCategory: string;
  readonly s28: string;
  readonly s32: string;
  readonly sGone: string;
  readonly sDrink: string;
  readonly margherita: string;
  readonly margherita28: string;
  readonly salami: string;
  readonly funghiGone: string;
  readonly penne: string;
  readonly cola: string;
}

type StoredOffer = {
  id: string;
  kind: string;
  name: string;
  price_cents: number;
  weekdays: number[];
  order_types: string[];
  active: boolean;
  category_id: string | null;
  size_id: string | null;
  archived_at: string | null;
  created_at: string;
};

type StoredEntry = {
  item_id: string;
  size_id: string | null;
  role: string;
  archived_at: string | null;
};

type StoredEvent = {
  type: string;
  order_id: string | null;
  actor: string;
  payload: unknown;
  idempotency_key: string | null;
};

describe('createOffer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Side;
  let b: Side;

  async function seedSide(label: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Angebote ${label} (erfunden)` });
    const t = tenant.id;
    await seedAlwaysOpen(migrator, t);
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
    const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta', sortOrder: 1 });
    const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 2 });
    const closedCategory = await seedCategory(migrator, t, menuId, {
      name: 'Alte Karte',
      sortOrder: 3,
    });
    await runAsTenant(migrator, t, () =>
      migrator.query(`update menu_categories set archived_at = now() where id = $1`, [
        closedCategory,
      ]),
    );
    const s28 = await seedCategorySize(migrator, t, pizza, { name: '28 cm', sortOrder: 0 });
    const s32 = await seedCategorySize(migrator, t, pizza, { name: '32 cm', sortOrder: 1 });
    const sGone = await seedCategorySize(migrator, t, pizza, {
      name: '40 cm',
      sortOrder: 2,
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
    const sDrink = await seedCategorySize(migrator, t, drinks, { name: '0,5 l' });
    const margherita = await seedItem(migrator, t, pizza, { name: 'Pizza Margherita (erfunden)' });
    const margherita28 = await seedVariant(migrator, t, margherita, {
      name: '28 cm',
      priceCents: 950,
    });
    await seedVariant(migrator, t, margherita, { name: '32 cm', priceCents: 1250 });
    const salami = await seedItem(migrator, t, pizza, { name: 'Pizza Salami (erfunden)' });
    await seedVariant(migrator, t, salami, { name: '28 cm', priceCents: 1050 });
    const funghiGone = await seedItem(migrator, t, pizza, {
      name: 'Pizza Funghi (erfunden)',
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
    await seedVariant(migrator, t, funghiGone, { name: '28 cm', priceCents: 1000 });
    const penne = await seedItem(migrator, t, pasta, { name: 'Penne Testfall (erfunden)' });
    await seedVariant(migrator, t, penne, { name: 'Standard', priceCents: 890 });
    const cola = await seedItem(migrator, t, drinks, { name: 'Cola (erfunden)' });
    await seedVariant(migrator, t, cola, { name: '0,5 l', priceCents: 300 });
    return {
      tenantId: t,
      pizza,
      pasta,
      drinks,
      closedCategory,
      s28,
      s32,
      sGone,
      sDrink,
      margherita,
      margherita28,
      salami,
      funghiGone,
      penne,
      cola,
    };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedSide('A');
    b = await seedSide('B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // „Pizzatag“: montags Pizza in 28 cm ausser der Salami, zum Abholen und Liefern.
  function pizzaDay(side: Side, change: Partial<CreateOfferInput> = {}): CreateOfferInput {
    return {
      ...owner,
      name: '  Pizzatag (erfunden) ',
      price_cents: 700,
      weekdays: [MONDAY],
      order_types: ['pickup', 'delivery'],
      active: true,
      selection: {
        mode: 'category',
        category_id: side.pizza,
        size_id: side.s28,
        excluded_item_ids: [side.salami],
      },
      idempotency_key: `offer-${randomUUID()}`,
      ...change,
    };
  }

  function create(
    side: Side,
    input: CreateOfferInput,
    now = CREATED_AT,
  ): Promise<CreateOfferResult> {
    return withTenant(side.tenantId, (tx) => createOffer(tx, input, fixedDeps(now)));
  }

  async function created(side: Side, input: CreateOfferInput): Promise<string> {
    const result = await create(side, input);
    if (!result.ok) throw new Error(`test: offer not created (${result.error})`);
    return result.offerId;
  }

  async function storedOffer(side: Side, offerId: string): Promise<StoredOffer | undefined> {
    return runAsTenant(reader, side.tenantId, async () => {
      const res = await reader.query<StoredOffer>(
        `select id, kind, name, price_cents, weekdays, order_types, active, category_id, size_id,
                to_char(archived_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as archived_at,
                to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at
           from offers where id = $1`,
        [offerId],
      );
      return res.rows[0];
    });
  }

  async function storedEntries(side: Side, offerId: string): Promise<StoredEntry[]> {
    return runAsTenant(reader, side.tenantId, async () => {
      const res = await reader.query<StoredEntry>(
        `select item_id, size_id, role, archived_at from offer_items
          where offer_id = $1 order by item_id, size_id nulls first`,
        [offerId],
      );
      return res.rows;
    });
  }

  async function offerEvents(side: Side): Promise<StoredEvent[]> {
    return runAsTenant(reader, side.tenantId, async () => {
      const res = await reader.query<StoredEvent>(
        `select type, order_id, actor, payload, idempotency_key from order_events
          where type = 'menu_offer.created' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  // Was ein Restaurant an Angeboten und Angebots-Ereignissen hat; eine Ablehnung aendert daran nichts.
  async function footprint(
    side: Side,
  ): Promise<{ offers: number; entries: number; events: number }> {
    return runAsTenant(reader, side.tenantId, async () => {
      const res = await reader.query<{ offers: number; entries: number; events: number }>(
        `select (select count(*)::int from offers) as offers,
                (select count(*)::int from offer_items) as entries,
                (select count(*)::int from order_events) as events`,
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('test: footprint not readable');
      return row;
    });
  }

  async function rejected(side: Side, input: CreateOfferInput): Promise<CreateOfferResult> {
    const before = await footprint(side);
    const result = await create(side, input);
    expect(await footprint(side)).toEqual(before);
    return result;
  }

  describe('stores', () => {
    it('a category offer with a size and exceptions, trimmed and sorted', async () => {
      const side = await seedSide('Kategorie');
      const key = `offer-${randomUUID()}`;
      const offerId = await created(
        side,
        pizzaDay(side, {
          weekdays: [5, MONDAY, 3],
          order_types: ['takeaway', 'pickup', 'delivery'],
          idempotency_key: key,
        }),
      );
      expect(await storedOffer(side, offerId)).toEqual({
        id: offerId,
        kind: 'daily_price',
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [1, 3, 5],
        order_types: ['delivery', 'pickup', 'takeaway'],
        active: true,
        category_id: side.pizza,
        size_id: side.s28,
        archived_at: null,
        created_at: '2026-11-15T09:30:00.000Z',
      });
      expect(await storedEntries(side, offerId)).toEqual([
        { item_id: side.salami, size_id: null, role: 'exclude', archived_at: null },
      ]);
      expect(await offerEvents(side)).toEqual([
        {
          type: 'menu_offer.created',
          order_id: null,
          actor: OWNER,
          payload: {
            offer_id: offerId,
            category_id: side.pizza,
            size_id: side.s28,
            price_cents: 700,
            weekdays: [1, 3, 5],
            holidays: false,
            order_types: ['delivery', 'pickup', 'takeaway'],
            active: true,
            items: [{ item_id: side.salami, size_id: null, role: 'exclude' }],
          },
          idempotency_key: key,
        },
      ]);
    });

    it('a category without sizes, without exceptions', async () => {
      const side = await seedSide('Ohne Größen');
      const offerId = await created(
        side,
        pizzaDay(side, {
          name: 'Pastatag (erfunden)',
          price_cents: 650,
          active: false,
          selection: {
            mode: 'category',
            category_id: side.pasta,
            size_id: null,
            excluded_item_ids: [],
          },
        }),
      );
      expect(await storedOffer(side, offerId)).toMatchObject({
        name: 'Pastatag (erfunden)',
        price_cents: 650,
        active: false,
        category_id: side.pasta,
        size_id: null,
      });
      expect(await storedEntries(side, offerId)).toEqual([]);
      expect((await offerEvents(side)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          category_id: side.pasta,
          size_id: null,
          price_cents: 650,
          weekdays: [MONDAY],
          holidays: false,
          order_types: ['delivery', 'pickup'],
          active: false,
          items: [],
        },
      ]);
    });

    it('a list with several sizes of one dish and every size of another', async () => {
      const side = await seedSide('Liste');
      const offerId = await created(
        side,
        pizzaDay(side, {
          name: 'Lieblinge (erfunden)',
          price_cents: 800,
          selection: {
            mode: 'items',
            items: [
              { item_id: side.margherita, size_id: side.s32 },
              { item_id: side.cola, size_id: null },
              { item_id: side.margherita, size_id: side.s28.toUpperCase() },
            ],
          },
        }),
      );
      expect(await storedOffer(side, offerId)).toMatchObject({
        name: 'Lieblinge (erfunden)',
        category_id: null,
        size_id: null,
      });
      const expected = [
        { item_id: side.margherita, size_id: side.s28, role: 'include', archived_at: null },
        { item_id: side.margherita, size_id: side.s32, role: 'include', archived_at: null },
        { item_id: side.cola, size_id: null, role: 'include', archived_at: null },
      ].sort((x, y) =>
        x.item_id === y.item_id
          ? (x.size_id ?? '').localeCompare(y.size_id ?? '')
          : x.item_id < y.item_id
            ? -1
            : 1,
      );
      expect(await storedEntries(side, offerId)).toEqual(expected);
      expect((await offerEvents(side)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          category_id: null,
          size_id: null,
          price_cents: 800,
          weekdays: [MONDAY],
          holidays: false,
          order_types: ['delivery', 'pickup'],
          active: true,
          items: expected.map(({ archived_at: _gone, ...entry }) => entry),
        },
      ]);
      expect(JSON.stringify((await offerEvents(side))[0])).not.toContain('Lieblinge');
    });

    it('ids in capital letters in the category mode, in small letters', async () => {
      const side = await seedSide('Großbuchstaben');
      const offerId = await created(
        side,
        pizzaDay(side, {
          selection: {
            mode: 'category',
            category_id: side.pizza.toUpperCase(),
            size_id: side.s28.toUpperCase(),
            excluded_item_ids: [side.salami.toUpperCase()],
          },
        }),
      );
      expect(await storedOffer(side, offerId)).toMatchObject({
        category_id: side.pizza,
        size_id: side.s28,
      });
      expect(await storedEntries(side, offerId)).toEqual([
        { item_id: side.salami, size_id: null, role: 'exclude', archived_at: null },
      ]);
      expect((await offerEvents(side))[0]?.payload).toMatchObject({
        category_id: side.pizza,
        size_id: side.s28,
        items: [{ item_id: side.salami, size_id: null, role: 'exclude' }],
      });
    });

    it('a price that is not below the menu price (the page only warns)', async () => {
      const side = await seedSide('Teuer');
      const offerId = await created(side, pizzaDay(side, { price_cents: 2000 }));
      expect((await storedOffer(side, offerId))?.price_cents).toBe(2000);
    });
  });

  describe('rejects and writes nothing', () => {
    it('the order desk', async () => {
      expect(await rejected(a, pizzaDay(a, { role: 'annahme', actor: ANNAHME }))).toEqual({
        ok: false,
        error: 'forbidden',
      });
    });

    it('input outside the schema', async () => {
      expect(await rejected(a, pizzaDay(a, { name: '   ' }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });

    it('an offer without weekdays and without holidays (ADR 0065, Variante B)', async () => {
      expect(await rejected(a, pizzaDay(a, { weekdays: [] }))).toEqual({
        ok: false,
        error: 'no_days',
      });
    });

    it('an unknown or removed category, size or dish', async () => {
      const cases: CreateOfferInput['selection'][] = [
        { mode: 'category', category_id: randomUUID(), size_id: null, excluded_item_ids: [] },
        { mode: 'category', category_id: a.closedCategory, size_id: null, excluded_item_ids: [] },
        { mode: 'category', category_id: a.pizza, size_id: randomUUID(), excluded_item_ids: [] },
        { mode: 'category', category_id: a.pizza, size_id: a.sGone, excluded_item_ids: [] },
        {
          mode: 'category',
          category_id: a.pizza,
          size_id: a.s28,
          excluded_item_ids: [randomUUID()],
        },
        {
          mode: 'category',
          category_id: a.pizza,
          size_id: a.s28,
          excluded_item_ids: [a.funghiGone],
        },
        { mode: 'items', items: [{ item_id: randomUUID(), size_id: null }] },
        { mode: 'items', items: [{ item_id: a.funghiGone, size_id: null }] },
        { mode: 'items', items: [{ item_id: a.margherita, size_id: a.sGone }] },
        { mode: 'items', items: [{ item_id: a.margherita, size_id: randomUUID() }] },
      ];
      for (const selection of cases) {
        expect(await rejected(a, pizzaDay(a, { selection }))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
    });

    it('a size of another category', async () => {
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'category',
              category_id: a.pizza,
              size_id: a.sDrink,
              excluded_item_ids: [],
            },
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_in_category', item_ids: [] });
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'category',
              category_id: a.pasta,
              size_id: a.s28,
              excluded_item_ids: [],
            },
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_in_category', item_ids: [] });
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'items',
              items: [
                { item_id: a.cola, size_id: a.s28 },
                { item_id: a.margherita, size_id: a.s28 },
              ],
            },
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_in_category', item_ids: [a.cola] });
    });

    it('a size at a dish of a category without sizes', async () => {
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: { mode: 'items', items: [{ item_id: a.penne, size_id: a.s28 }] },
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_in_category', item_ids: [a.penne] });
    });

    it('a size the dish has no price for', async () => {
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'items',
              items: [
                { item_id: a.salami, size_id: a.s32 },
                { item_id: a.margherita, size_id: a.s32 },
              ],
            },
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_priced', item_ids: [a.salami] });
    });

    it('an exception outside the category', async () => {
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'category',
              category_id: a.pizza,
              size_id: a.s28,
              excluded_item_ids: [a.salami, a.penne, a.cola],
            },
          }),
        ),
      ).toEqual({
        ok: false,
        error: 'exclude_outside_category',
        item_ids: [a.penne, a.cola].sort(),
      });
    });

    it('a dish with every size and a certain size, the same entry twice, an empty list', async () => {
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'items',
              items: [
                { item_id: a.margherita, size_id: null },
                { item_id: a.margherita, size_id: a.s28 },
              ],
            },
          }),
        ),
      ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [a.margherita] });
      expect(
        await rejected(
          a,
          pizzaDay(a, {
            selection: {
              mode: 'category',
              category_id: a.pizza,
              size_id: a.s28,
              excluded_item_ids: [a.salami, a.salami],
            },
          }),
        ),
      ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [a.salami] });
      expect(await rejected(a, pizzaDay(a, { selection: { mode: 'items', items: [] } }))).toEqual({
        ok: false,
        error: 'no_items',
      });
    });

    it('a key that belongs to another command', async () => {
      const key = `offer-${randomUUID()}`;
      const category = await withTenant(a.tenantId, (tx) =>
        createMenuCategory(
          tx,
          { ...owner, name: `Aktion ${key.slice(-6)}`, idempotency_key: key },
          deps,
        ),
      );
      expect(category.ok).toBe(true);
      expect(await rejected(a, pizzaDay(a, { idempotency_key: key }))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });
  });

  describe('idempotency', () => {
    it('returns the same offer for the same key and input, without a second offer or event', async () => {
      const side = await seedSide('Wiederholung');
      const input = pizzaDay(side);
      const first = await create(side, input);
      const before = await footprint(side);
      const again = await create(side, input);
      expect(again).toEqual(first);
      expect(await footprint(side)).toEqual(before);
      expect(before).toMatchObject({ offers: 1, entries: 1 });
      expect(await offerEvents(side)).toHaveLength(1);
    });

    it('rejects the same key with another input', async () => {
      const side = await seedSide('Anderer Inhalt');
      const input = pizzaDay(side);
      expect((await create(side, input)).ok).toBe(true);
      expect(await rejected(side, { ...input, price_cents: 750 })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(
        await rejected(side, {
          ...input,
          selection: {
            mode: 'category',
            category_id: side.pizza,
            size_id: side.s32,
            excluded_item_ids: [],
          },
        }),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('rejects the same key with other days, order types, on/off or dishes, but not for another name only', async () => {
      const side = await seedSide('Vollständig');
      const key = `offer-${randomUUID()}`;
      const list = (
        items: readonly { readonly item_id: string; readonly size_id: string | null }[],
      ): CreateOfferInput =>
        pizzaDay(side, {
          idempotency_key: key,
          price_cents: 800,
          selection: { mode: 'items', items },
        });
      const input = list([{ item_id: side.margherita, size_id: side.s28 }]);
      const offerId = await created(side, input);
      const others: CreateOfferInput[] = [
        list([{ item_id: side.salami, size_id: side.s28 }]),
        list([{ item_id: side.margherita, size_id: null }]),
        { ...input, weekdays: [MONDAY, 2] },
        { ...input, order_types: ['pickup'] },
        { ...input, active: false },
      ];
      for (const other of others) {
        expect(await rejected(side, other)).toEqual({ ok: false, error: 'idempotency_key_reused' });
      }
      // Der Name steht bewusst nicht im Ereignis (ADR 0052); ein anderer allein ist kein anderer Vorgang.
      expect(await rejected(side, { ...input, name: 'Anderer Name (erfunden)' })).toEqual({
        ok: true,
        offerId,
      });
      expect(await rejected(side, input)).toEqual({ ok: true, offerId });
    });

    it('answers a repeat with the key of a created offer before any maintenance rule', async () => {
      const side = await seedSide('Vorrang');
      const input = pizzaDay(side);
      expect((await create(side, input)).ok).toBe(true);
      expect(await rejected(side, { ...input, selection: { mode: 'items', items: [] } })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(
        await rejected(side, {
          ...input,
          selection: {
            mode: 'category',
            category_id: side.pizza,
            size_id: side.s28,
            excluded_item_ids: [side.salami, side.salami],
          },
        }),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('returns the old offer for a repeat after its category was removed', async () => {
      const side = await seedSide('Später entfernt');
      const input = pizzaDay(side);
      const offerId = await created(side, input);
      await runAsTenant(migrator, side.tenantId, () =>
        migrator.query(`update menu_categories set archived_at = now() where id = $1`, [
          side.pizza,
        ]),
      );
      expect(await rejected(side, input)).toEqual({ ok: true, offerId });
    });

    it('returns the same offer for a repeat with other order and capital-letter ids', async () => {
      const side = await seedSide('Andere Reihenfolge');
      const key = `offer-${randomUUID()}`;
      const offerId = await created(
        side,
        pizzaDay(side, {
          idempotency_key: key,
          weekdays: [MONDAY, 5],
          order_types: ['pickup', 'delivery'],
          selection: {
            mode: 'items',
            items: [
              { item_id: side.margherita, size_id: side.s28 },
              { item_id: side.cola, size_id: null },
            ],
          },
        }),
      );
      expect(
        await rejected(
          side,
          pizzaDay(side, {
            idempotency_key: key,
            weekdays: [5, MONDAY],
            order_types: ['delivery', 'pickup'],
            selection: {
              mode: 'items',
              items: [
                { item_id: side.cola.toUpperCase(), size_id: null },
                { item_id: side.margherita.toUpperCase(), size_id: side.s28.toUpperCase() },
              ],
            },
          }),
        ),
      ).toEqual({ ok: true, offerId });
    });

    it('treats a stored creation event of another form under the key as another command, without throwing', async () => {
      const side = await seedSide('Fremde Form');
      const key = `offer-${randomUUID()}`;
      await seedOrderEvent(migrator, side.tenantId, {
        orderId: null,
        type: 'menu_offer.created',
        actor: OWNER,
        idempotencyKey: key,
        payload: { offer_id: randomUUID(), price: '7 Euro' },
      });
      expect(await rejected(side, pizzaDay(side, { idempotency_key: key }))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('creates a second offer for the same input under another key', async () => {
      const side = await seedSide('Zweites');
      const first = await created(side, pizzaDay(side));
      const second = await created(side, pizzaDay(side));
      expect(second).not.toBe(first);
      expect(await footprint(side)).toMatchObject({ offers: 2, entries: 2 });
      expect(await offerEvents(side)).toHaveLength(2);
    });
  });

  describe('two restaurants', () => {
    it('treats a category, size or dish of another restaurant as unknown and leaves it untouched', async () => {
      const beforeB = await footprint(b);
      const cases: CreateOfferInput['selection'][] = [
        { mode: 'category', category_id: b.pizza, size_id: null, excluded_item_ids: [] },
        { mode: 'category', category_id: a.pizza, size_id: b.s28, excluded_item_ids: [] },
        { mode: 'category', category_id: a.pizza, size_id: a.s28, excluded_item_ids: [b.salami] },
        { mode: 'items', items: [{ item_id: b.margherita, size_id: null }] },
        { mode: 'items', items: [{ item_id: a.margherita, size_id: b.s28 }] },
      ];
      for (const selection of cases) {
        expect(await rejected(a, pizzaDay(a, { selection }))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
      expect(await footprint(b)).toEqual(beforeB);
    });

    it('treats a list with an own and a foreign dish, and a foreign category with its size, as unknown', async () => {
      const beforeB = await footprint(b);
      const cases: CreateOfferInput['selection'][] = [
        {
          mode: 'items',
          items: [
            { item_id: a.margherita, size_id: a.s28 },
            { item_id: b.salami, size_id: null },
          ],
        },
        { mode: 'category', category_id: b.pizza, size_id: b.s28, excluded_item_ids: [] },
      ];
      for (const selection of cases) {
        expect(await rejected(a, pizzaDay(a, { selection }))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
      expect(await footprint(b)).toEqual(beforeB);
    });

    it('lets each restaurant use the same key for its own offer', async () => {
      const key = `offer-${randomUUID()}`;
      const inA = await created(a, pizzaDay(a, { idempotency_key: key }));
      const inB = await created(b, pizzaDay(b, { idempotency_key: key }));
      expect(inB).not.toBe(inA);
      expect(await create(b, pizzaDay(b, { idempotency_key: key }))).toEqual({
        ok: true,
        offerId: inB,
      });
      expect(await storedOffer(a, inB)).toBeUndefined();
      expect(await storedOffer(b, inA)).toBeUndefined();
    });

    it('creates an offer only in its own restaurant', async () => {
      const beforeB = await footprint(b);
      const offerId = await created(a, pizzaDay(a));
      expect(await storedOffer(b, offerId)).toBeUndefined();
      expect(await footprint(b)).toEqual(beforeB);
    });
  });

  describe('owner log', () => {
    it('shows the creation with the offer name, also after the offer was removed, and keeps the name out of the event', async () => {
      const side = await seedSide('Protokoll');
      const offerId = await created(side, pizzaDay(side, { name: 'Montagspizza (erfunden)' }));
      const [event] = await offerEvents(side);
      expect(JSON.stringify(event?.payload)).not.toContain('Montagspizza');

      const read = () =>
        withTenant(side.tenantId, (tx) => readOwnerLog(tx, { area: 'menu', limit: 50 }));
      const now = await read();
      expect(now.brokenEventIds).toEqual([]);
      expect(now.page.entries.map((e) => [e.area, e.change])).toEqual([
        [
          'menu',
          { type: 'menu_offer.created', offer: 'Montagspizza (erfunden)', price_cents: 700 },
        ],
      ]);

      await runAsTenant(migrator, side.tenantId, () =>
        migrator.query(`update offers set archived_at = now() where id = $1`, [offerId]),
      );
      expect((await read()).page.entries.map((e) => e.change)).toEqual([
        { type: 'menu_offer.created', offer: 'Montagspizza (erfunden)', price_cents: 700 },
      ]);
    });
  });

  describe('owner log of two restaurants', () => {
    it('never names an offer of A in the log of B, even if an event of B points to it', async () => {
      const sideA = await seedSide('Protokoll A');
      const sideB = await seedSide('Protokoll B');
      const offerA = await created(sideA, pizzaDay(sideA, { name: 'Geheimangebot A (erfunden)' }));
      await seedOrderEvent(migrator, sideB.tenantId, {
        orderId: null,
        type: 'menu_offer.created',
        actor: OWNER,
        payload: {
          offer_id: offerA,
          category_id: null,
          size_id: null,
          price_cents: 700,
          weekdays: [MONDAY],
          order_types: ['pickup'],
          active: true,
          items: [],
        },
      });

      const asB = await withTenant(sideB.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(asB.page.entries.map((e) => e.change)).toEqual([
        { type: 'menu_offer.created', offer: null, price_cents: 700 },
      ]);
      expect(JSON.stringify(asB.page)).not.toContain('Geheimangebot');

      const asA = await withTenant(sideA.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(asA.page.entries.map((e) => e.change)).toEqual([
        { type: 'menu_offer.created', offer: 'Geheimangebot A (erfunden)', price_cents: 700 },
      ]);
    });
  });

  describe('in the order calculation', () => {
    function quote(side: Side, now: Date): Promise<OrderQuote> {
      return withTenant(side.tenantId, (tx) =>
        quoteOrder(
          tx,
          {
            order_type: 'pickup',
            items: [{ item_id: side.margherita, variant_id: side.margherita28, quantity: 1 }],
          },
          TZ,
          now,
          CUTOFF,
        ),
      );
    }

    function unitPrices(q: OrderQuote): readonly number[] {
      if (!q.goods.ok) throw new Error(`test: goods rejected (${q.goods.error})`);
      return q.goods.lines.map((line) => line.unit_price_cents);
    }

    it('applies a created offer that is on, on its day and with its fixed amount', async () => {
      const side = await seedSide('Rechnung an');
      const offerId = await created(side, pizzaDay(side));
      expect(unitPrices(await quote(side, MONDAY_NOON))).toEqual([700]);
      expect(unitPrices(await quote(side, TUESDAY_NOON))).toEqual([950]);

      const order = await withTenant<CreateOrderResult>(side.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: OWNER,
            idempotency_key: `order-${randomUUID()}`,
            items: [{ item_id: side.margherita, variant_id: side.margherita28, quantity: 2 }],
          },
          fixedDeps(MONDAY_NOON),
        ),
      );
      if (!order.ok) throw new Error(`test: order not created (${order.error})`);
      const lines = await runAsTenant(reader, side.tenantId, async () => {
        const res = await reader.query<{
          unit_price_cents: number;
          line_total_cents: number;
          offer_id: string | null;
        }>(
          `select unit_price_cents::int as unit_price_cents, line_total_cents::int as line_total_cents, offer_id
             from order_items where order_id = $1`,
          [order.order_id],
        );
        return res.rows;
      });
      expect(lines).toEqual([{ unit_price_cents: 700, line_total_cents: 1400, offer_id: offerId }]);
    });

    it('does not apply an offer created as off', async () => {
      const side = await seedSide('Rechnung aus');
      await created(side, pizzaDay(side, { active: false }));
      expect(unitPrices(await quote(side, MONDAY_NOON))).toEqual([950]);
    });
  });
});
