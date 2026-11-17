import {
  archiveMenuOption,
  changeMenuOptionPrices,
  createMenuOption,
  createOrder,
  quoteOrder,
  readMenuMaintenance,
  readOrderDetail,
  readOrderingMenu,
  restoreMenuOption,
  type CreateMenuOptionResult,
  type MenuOptionCommandResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { ActorSchema, type CreateOrderResult, type OptionSurcharge } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Extras je Groesse im Kern gegen echtes PostgreSQL als `fluvo_app` (FA-12): Nur der Inhaber schreibt, jede echte
// Aenderung steht genau einmal im Protokoll, und zwar nur mit IDs und Cent-Betraegen. Entfernen heisst archivieren;
// die Annahme bietet ein entferntes Extra nicht mehr an, eine aufgenommene Bestellung behaelt ihren Preis. Uhr und
// IDs hereingereicht, erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000107';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000107';
const ARCHIVED = '2026-10-01T00:00:00.000Z';

interface Who {
  readonly role: 'owner' | 'annahme';
  readonly actor: string;
}

const owner: Who = { role: 'owner', actor: OWNER };
const annahme: Who = { role: 'annahme', actor: ANNAHME };

interface Side {
  readonly tenantId: string;
  readonly itemId: string;
  readonly small: string;
  readonly large: string;
  readonly otherItemId: string;
  readonly otherSmall: string;
  readonly archivedItemId: string;
  readonly archivedSmall: string;
}

async function seedSide(migrator: DbClient, label: string): Promise<Side> {
  const tenant = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)` });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const categoryId = await seedCategory(migrator, t, menuId);
  const itemId = await seedItem(migrator, t, categoryId, { name: 'Pizza Funghi (erfunden)' });
  const small = await seedVariant(migrator, t, itemId, { name: 'klein', priceCents: 850 });
  const large = await seedVariant(migrator, t, itemId, {
    name: 'groß',
    priceCents: 1150,
    sortOrder: 1,
  });
  const otherItemId = await seedItem(migrator, t, categoryId, {
    name: 'Pizza Salami (erfunden)',
    sortOrder: 1,
  });
  const otherSmall = await seedVariant(migrator, t, otherItemId, {
    name: 'klein',
    priceCents: 900,
  });
  const archivedItemId = await seedItem(migrator, t, categoryId, {
    name: 'Alte Pizza (erfunden)',
    archivedAt: ARCHIVED,
    sortOrder: 2,
  });
  const archivedSmall = await seedVariant(migrator, t, archivedItemId, {
    name: 'klein',
    priceCents: 700,
  });
  return {
    tenantId: t,
    itemId,
    small,
    large,
    otherItemId,
    otherSmall,
    archivedItemId,
    archivedSmall,
  };
}

interface EventRow {
  readonly type: string;
  readonly order_id: string | null;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly idempotency_key: string | null;
  readonly payload: Record<string, unknown>;
}

describe('extra commands', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide(migrator, 'A');
    b = await seedSide(migrator, 'B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function uniqueName(label: string): string {
    return `${label} ${randomUUID().slice(0, 8)} (erfunden)`;
  }

  const bothSizes = (side: Side, small = 100, large = 150): OptionSurcharge[] => [
    { variant_id: side.small, surcharge_cents: small },
    { variant_id: side.large, surcharge_cents: large },
  ];

  function create(
    side: Side,
    fields: {
      readonly name: string;
      readonly surcharges: readonly OptionSurcharge[];
      readonly item_id?: string;
      readonly idempotency_key?: string;
    },
    who: Who = owner,
  ): Promise<CreateMenuOptionResult> {
    return withTenant(side.tenantId, (tx) =>
      createMenuOption(
        tx,
        { item_id: side.itemId, ...fields, surcharges: [...fields.surcharges], ...who },
        deps,
      ),
    );
  }

  async function createdId(side: Side, name: string, small = 100, large = 150): Promise<string> {
    const result = await create(side, { name, surcharges: bothSizes(side, small, large) });
    if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
    return result.optionId;
  }

  function changePrices(
    side: Side,
    optionId: string,
    surcharges: readonly OptionSurcharge[],
    who: Who = owner,
  ): Promise<MenuOptionCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      changeMenuOptionPrices(
        tx,
        { option_id: optionId, surcharges: [...surcharges], ...who },
        deps,
      ),
    );
  }

  function archive(side: Side, optionId: string, who: Who = owner) {
    return withTenant(side.tenantId, (tx) =>
      archiveMenuOption(tx, { option_id: optionId, ...who }, deps),
    );
  }

  function restore(side: Side, optionId: string, who: Who = owner) {
    return withTenant(side.tenantId, (tx) =>
      restoreMenuOption(tx, { option_id: optionId, ...who }, deps),
    );
  }

  async function eventsOf(side: Side, optionId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, order_id, seq, actor, idempotency_key, payload from order_events
          where payload->>'option_id' = $1 order by occurred_at, id`,
        [optionId],
      );
      return res.rows;
    });
  }

  async function extrasOf(side: Side, itemId = side.itemId) {
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId)?.options ?? [];
  }

  async function rowOf(side: Side, optionId: string) {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ name: string; archived_at: Date | null }>(
        'select name, archived_at from menu_options where id = $1',
        [optionId],
      );
      return res.rows[0];
    });
  }

  async function removedOf(side: Side, itemId = side.itemId) {
    const read = await withTenant(side.tenantId, (tx) => readMenuMaintenance(tx));
    return read.items.find((i) => i.id === itemId)?.removed_options ?? [];
  }

  describe('createMenuOption', () => {
    it('adds the extra with a surcharge per size, and the ordering menu offers it at once', async () => {
      const name = uniqueName('Käse');
      const id = await createdId(a, name, 100, 150);
      expect(await extrasOf(a)).toContainEqual({
        id,
        name,
        surcharges: [
          { variant_id: a.small, surcharge_cents: 100 },
          { variant_id: a.large, surcharge_cents: 150 },
        ],
      });
    });

    it('logs one event with ids and cents only, with the person and without the name', async () => {
      const name = uniqueName('Geheimextra');
      const id = await createdId(a, name, 0, 80);
      const events = await eventsOf(a, id);
      expect(events).toHaveLength(1);
      const event = events[0];
      expect(event?.type).toBe('menu_option.created');
      expect(event?.order_id).toBeNull();
      expect(event?.seq).toBeNull();
      expect(event?.actor).toBe(OWNER);
      expect(ActorSchema.safeParse(event?.actor).success).toBe(true);
      expect(event?.payload).toEqual({
        item_id: a.itemId,
        option_id: id,
        surcharges: [
          { variant_id: a.small, surcharge_cents: 0 },
          { variant_id: a.large, surcharge_cents: 80 },
        ],
      });
      expect(JSON.stringify(event)).not.toContain(name);
    });

    it('appends new extras behind the existing ones', async () => {
      const first = await createdId(a, uniqueName('Erstes'));
      const second = await createdId(a, uniqueName('Zweites'));
      const ids = (await extrasOf(a)).map((o) => o.id);
      expect(ids.indexOf(first)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(second)).toBeGreaterThan(ids.indexOf(first));
    });

    it('creates once for a repeated key and returns the same extra', async () => {
      const key = `extra-${randomUUID()}`;
      const fields = {
        name: uniqueName('Wiederholt'),
        surcharges: bothSizes(a),
        idempotency_key: key,
      };
      const first = await create(a, fields);
      const again = await create(a, fields);
      expect(first.ok).toBe(true);
      expect(again).toEqual(first);
      if (!first.ok) return;
      const events = await eventsOf(a, first.optionId);
      expect(events).toHaveLength(1);
      expect(events[0]?.idempotency_key).toBe(key);
    });

    it('answers idempotency_key_reused for a key that belongs to another change and writes nothing', async () => {
      const key = `extra-${randomUUID()}`;
      await create(a, { name: uniqueName('Erst'), surcharges: bothSizes(a), idempotency_key: key });
      const name = uniqueName('Anders');
      expect(
        await create(a, {
          name,
          surcharges: [{ variant_id: a.otherSmall, surcharge_cents: 10 }],
          item_id: a.otherItemId,
          idempotency_key: key,
        }),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect((await extrasOf(a, a.otherItemId)).map((o) => o.name)).not.toContain(name);
    });

    it('answers price_missing when a size has no surcharge and writes nothing', async () => {
      const name = uniqueName('Halb');
      expect(
        await create(a, { name, surcharges: [{ variant_id: a.small, surcharge_cents: 100 }] }),
      ).toEqual({ ok: false, error: 'price_missing' });
      expect((await extrasOf(a)).map((o) => o.name)).not.toContain(name);
    });

    it('answers not_found for a size of another dish and writes nothing', async () => {
      const name = uniqueName('Fremdgröße');
      expect(
        await create(a, {
          name,
          surcharges: [...bothSizes(a), { variant_id: a.otherSmall, surcharge_cents: 10 }],
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      expect((await extrasOf(a)).map((o) => o.name)).not.toContain(name);
    });

    it('answers name_taken for the same name in another spelling, writes nothing and stays usable', async () => {
      const name = uniqueName('Oliven');
      const id = await createdId(a, name);
      const before = (await extrasOf(a)).length;
      const [taken, afterwards] = await withTenant(a.tenantId, async (tx) => {
        const first = await createMenuOption(
          tx,
          {
            ...owner,
            item_id: a.itemId,
            name: `  ${name.toUpperCase()} `,
            surcharges: bothSizes(a),
          },
          deps,
        );
        const second = await createMenuOption(
          tx,
          {
            ...owner,
            item_id: a.otherItemId,
            name,
            surcharges: [{ variant_id: a.otherSmall, surcharge_cents: 50 }],
          },
          deps,
        );
        return [first, second];
      });
      expect(taken).toEqual({ ok: false, error: 'name_taken' });
      expect(afterwards.ok).toBe(true);
      expect(await extrasOf(a)).toHaveLength(before);
      expect(await eventsOf(a, id)).toHaveLength(1);
    });

    it('answers not_found for an archived dish and for a dish of another tenant', async () => {
      expect(
        await create(a, {
          name: uniqueName('Archiv'),
          item_id: a.archivedItemId,
          surcharges: [{ variant_id: a.archivedSmall, surcharge_cents: 10 }],
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      const name = uniqueName('Fremd');
      expect(await create(a, { name, item_id: b.itemId, surcharges: bothSizes(b) })).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect((await extrasOf(b)).map((o) => o.name)).not.toContain(name);
    });

    it('answers forbidden for the annahme role and invalid_input for a broken input', async () => {
      const name = uniqueName('Verboten');
      expect(await create(a, { name, surcharges: bothSizes(a) }, annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect((await extrasOf(a)).map((o) => o.name)).not.toContain(name);
      expect(await create(a, { name: '', surcharges: bothSizes(a) })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(
        await create(a, {
          name: uniqueName('Bruch'),
          surcharges: [{ variant_id: a.small, surcharge_cents: 1.5 }],
        }),
      ).toEqual({ ok: false, error: 'invalid_input' });
    });
  });

  describe('changeMenuOptionPrices', () => {
    it('changes one size, logs from and to in cents and leaves the other size', async () => {
      const id = await createdId(a, uniqueName('Speck'), 100, 150);
      expect(await changePrices(a, id, [{ variant_id: a.large, surcharge_cents: 180 }])).toEqual({
        ok: true,
        changed: true,
      });
      expect((await extrasOf(a)).find((o) => o.id === id)?.surcharges).toEqual([
        { variant_id: a.small, surcharge_cents: 100 },
        { variant_id: a.large, surcharge_cents: 180 },
      ]);
      const event = (await eventsOf(a, id)).at(-1);
      expect(event?.type).toBe('menu_option.price_changed');
      expect(event?.actor).toBe(OWNER);
      expect(event?.order_id).toBeNull();
      expect(event?.payload).toEqual({
        item_id: a.itemId,
        option_id: id,
        variant_id: a.large,
        from: 150,
        to: 180,
      });
    });

    it('is without effect when nothing changes: changed false and no event', async () => {
      const id = await createdId(a, uniqueName('Gleich'), 100, 150);
      expect(await changePrices(a, id, bothSizes(a, 100, 150))).toEqual({
        ok: true,
        changed: false,
      });
      expect(await eventsOf(a, id)).toHaveLength(1);
    });

    it('sets a missing surcharge and logs it without a former value', async () => {
      const id = await seedOption(migrator, a.tenantId, a.itemId, { name: uniqueName('Lücke') });
      await seedOptionVariantPrice(migrator, a.tenantId, {
        itemId: a.itemId,
        optionId: id,
        variantId: a.small,
        surchargeCents: 90,
      });
      expect(await changePrices(a, id, [{ variant_id: a.large, surcharge_cents: 120 }])).toEqual({
        ok: true,
        changed: true,
      });
      expect((await extrasOf(a)).find((o) => o.id === id)?.surcharges).toHaveLength(2);
      expect((await eventsOf(a, id)).at(-1)?.payload).toEqual({
        item_id: a.itemId,
        option_id: id,
        variant_id: a.large,
        from: null,
        to: 120,
      });
    });

    it('answers not_found for a size of another dish and changes nothing', async () => {
      const id = await createdId(a, uniqueName('Größe'), 100, 150);
      expect(
        await changePrices(a, id, [
          { variant_id: a.small, surcharge_cents: 5 },
          { variant_id: a.otherSmall, surcharge_cents: 5 },
        ]),
      ).toEqual({ ok: false, error: 'not_found' });
      expect((await extrasOf(a)).find((o) => o.id === id)?.surcharges[0]?.surcharge_cents).toBe(
        100,
      );
      expect(await eventsOf(a, id)).toHaveLength(1);
    });

    it('answers not_found for an extra of another tenant and for a removed extra', async () => {
      const foreign = await createdId(b, uniqueName('Fremd'), 100, 150);
      expect(await changePrices(a, foreign, bothSizes(b, 1, 1))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        (await extrasOf(b)).find((o) => o.id === foreign)?.surcharges[0]?.surcharge_cents,
      ).toBe(100);
      const removed = await createdId(a, uniqueName('Weg'));
      await archive(a, removed);
      expect(await changePrices(a, removed, bothSizes(a, 1, 1))).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('answers forbidden for the annahme role and changes nothing', async () => {
      const id = await createdId(a, uniqueName('Rolle'), 100, 150);
      expect(await changePrices(a, id, bothSizes(a, 1, 1), annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect(await eventsOf(a, id)).toHaveLength(1);
    });
  });

  describe('archiveMenuOption and restoreMenuOption', () => {
    it('takes the extra off the ordering menu, keeps the row, lists it as removed and logs ids only', async () => {
      const name = uniqueName('Entfernt');
      const id = await createdId(a, name);
      expect(await archive(a, id)).toEqual({ ok: true, changed: true });
      expect((await extrasOf(a)).map((o) => o.id)).not.toContain(id);
      const row = await rowOf(a, id);
      expect(row?.name).toBe(name);
      expect(row?.archived_at?.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());
      expect(await removedOf(a)).toContainEqual({ id, name });
      const event = (await eventsOf(a, id)).at(-1);
      expect(event?.type).toBe('menu_option.archived');
      expect(event?.actor).toBe(OWNER);
      expect(event?.payload).toEqual({ item_id: a.itemId, option_id: id });
    });

    it('is without effect the second time: changed false and no second event', async () => {
      const id = await createdId(a, uniqueName('Zweimal'));
      await archive(a, id);
      expect(await archive(a, id)).toEqual({ ok: true, changed: false });
      expect((await eventsOf(a, id)).map((e) => e.type)).toEqual([
        'menu_option.created',
        'menu_option.archived',
      ]);
    });

    it('brings the extra back with its prices; restoring twice changes nothing', async () => {
      const id = await createdId(a, uniqueName('Zurück'), 70, 90);
      await archive(a, id);
      expect(await restore(a, id)).toEqual({ ok: true, changed: true });
      expect((await extrasOf(a)).find((o) => o.id === id)?.surcharges).toEqual([
        { variant_id: a.small, surcharge_cents: 70 },
        { variant_id: a.large, surcharge_cents: 90 },
      ]);
      expect((await removedOf(a)).map((o) => o.id)).not.toContain(id);
      expect(await restore(a, id)).toEqual({ ok: true, changed: false });
      expect((await eventsOf(a, id)).map((e) => e.type)).toEqual([
        'menu_option.created',
        'menu_option.archived',
        'menu_option.restored',
      ]);
    });

    it('frees the name, and answers name_taken when the name is in use again at restore', async () => {
      const name = uniqueName('Wiederkehr');
      const first = await createdId(a, name);
      await archive(a, first);
      const second = await createdId(a, name);
      expect(second).not.toBe(first);
      expect(await restore(a, first)).toEqual({ ok: false, error: 'name_taken' });
      expect((await rowOf(a, first))?.archived_at).not.toBeNull();
    });

    it('answers not_found for an extra of another tenant and leaves it as it is', async () => {
      const id = await createdId(b, uniqueName('Fremd'));
      expect(await archive(a, id)).toEqual({ ok: false, error: 'not_found' });
      expect((await extrasOf(b)).map((o) => o.id)).toContain(id);
      await archive(b, id);
      expect(await restore(a, id)).toEqual({ ok: false, error: 'not_found' });
      expect((await rowOf(b, id))?.archived_at).not.toBeNull();
    });

    it('answers not_found for an extra of an archived dish', async () => {
      const id = await seedOption(migrator, a.tenantId, a.archivedItemId, {
        name: uniqueName('Altbestand'),
      });
      expect(await archive(a, id)).toEqual({ ok: false, error: 'not_found' });
      expect(await restore(a, id)).toEqual({ ok: false, error: 'not_found' });
    });

    it('answers forbidden for the annahme role on removing and restoring', async () => {
      const id = await createdId(a, uniqueName('Bleibt'));
      expect(await archive(a, id, annahme)).toEqual({ ok: false, error: 'forbidden' });
      expect((await extrasOf(a)).map((o) => o.id)).toContain(id);
      await archive(a, id);
      expect(await restore(a, id, annahme)).toEqual({ ok: false, error: 'forbidden' });
    });
  });

  describe('at the same time', () => {
    it('removes once and logs once, when two remove the same extra', async () => {
      const id = await createdId(a, uniqueName('Gleichzeitig'));
      const results = await Promise.all([archive(a, id), archive(a, id)]);
      expect(results).toContainEqual({ ok: true, changed: true });
      expect(results).toContainEqual({ ok: true, changed: false });
      expect(await eventsOf(a, id)).toHaveLength(2);
    });

    it('creates one, when two add the same name', async () => {
      const name = uniqueName('Zugleich');
      const results = await Promise.all([
        create(a, { name, surcharges: bothSizes(a) }),
        create(a, { name: name.toUpperCase(), surcharges: bothSizes(a) }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results).toContainEqual({ ok: false, error: 'name_taken' });
    });

    it('logs the real from and to, when two change the same surcharge', async () => {
      const id = await createdId(a, uniqueName('Wechsel'), 100, 150);
      await Promise.all([
        changePrices(a, id, [{ variant_id: a.small, surcharge_cents: 200 }]),
        changePrices(a, id, [{ variant_id: a.small, surcharge_cents: 300 }]),
      ]);
      const payloads = (await eventsOf(a, id)).slice(1).map((e) => e.payload);
      expect(payloads).toHaveLength(2);
      // Der zweite sieht unter der Sperre den Stand des ersten: Die Kette geht lückenlos auf.
      const first = payloads.find((p) => p['from'] === 100);
      const second = payloads.find((p) => p !== first);
      expect(first).toBeDefined();
      expect(second?.['from']).toBe(first?.['to']);
    });
  });

  describe('orders', () => {
    async function order(optionId: string): Promise<CreateOrderResult> {
      return withTenant<CreateOrderResult>(a.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: ANNAHME,
            idempotency_key: `extra-${randomUUID()}`,
            items: [
              { item_id: a.itemId, variant_id: a.large, quantity: 1, option_ids: [optionId] },
            ],
          },
          deps,
        ),
      );
    }

    function positionOf(orderId: string) {
      return withTenant(a.tenantId, async (tx) => {
        const read = await readOrderDetail(tx, orderId);
        if (!read.ok) throw new Error('Testaufbau: Bestellung fehlt');
        return { total: read.detail.total_cents, position: read.detail.positions[0] };
      });
    }

    it('charges the surcharge of the chosen size', async () => {
      const id = await createdId(a, uniqueName('Preis'), 100, 150);
      const placed = await order(id);
      if (!placed.ok) throw new Error(`Testaufbau: ${placed.error}`);
      expect((await positionOf(placed.order_id)).total).toBe(1150 + 150);
    });

    it('leaves an order placed earlier as it is, whatever happens to the extra', async () => {
      const id = await createdId(a, uniqueName('Eingefroren'), 100, 150);
      const placed = await order(id);
      if (!placed.ok) throw new Error(`Testaufbau: ${placed.error}`);
      const before = await positionOf(placed.order_id);
      await changePrices(a, id, [{ variant_id: a.large, surcharge_cents: 400 }]);
      expect(await positionOf(placed.order_id)).toEqual(before);
      await archive(a, id);
      expect(await positionOf(placed.order_id)).toEqual(before);
    });

    it('rejects a removed extra in a new order and in the quote as not_found', async () => {
      const id = await createdId(a, uniqueName('Abgelehnt'));
      await archive(a, id);
      expect(await order(id)).toMatchObject({ ok: false, error: 'not_found' });
      const quote = await withTenant(a.tenantId, (tx) =>
        quoteOrder(
          tx,
          {
            order_type: 'pickup',
            items: [{ item_id: a.itemId, variant_id: a.small, quantity: 1, option_ids: [id] }],
          },
          'Europe/Berlin',
          TUESDAY_NOON_BERLIN,
          '04:00',
        ),
      );
      expect(quote.goods).toMatchObject({ ok: false, error: 'not_found', item_index: 0 });
    });
  });
});
