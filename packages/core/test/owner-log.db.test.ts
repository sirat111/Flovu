import { randomUUID } from 'node:crypto';
import { readOwnerLog } from '@fluvo/core';
import { appendOrderEvent, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedChoice,
  seedChoiceGroup,
  seedDeliveryZone,
  seedDevice,
  seedIngredient,
  seedMenuTree,
  seedOption,
  seedOrder,
  seedOrderableItem,
  seedOrderEvent,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogResponseSchema, type OwnerLogEntry } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Protokoll des Inhabers: nur Pflege-Ereignisse, neueste zuerst, rueckwaerts weiterblaetterbar. Namen von Gericht,
// Zone, Person und Geraet so, wie sie beim Lesen heissen (ADR 0052: gespeichert ist nur die ID). Bestell-Ereignisse,
// Anmeldungen und Einladungen stehen nie darin. Ein kaputtes Ereignis faellt einzeln heraus. Zwei-Tenant: A sieht B
// nie. Erfundene Testdaten.

interface Fixture {
  readonly tenantId: string;
  readonly ownerId: string;
  readonly annahmeId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly ingredientId: string;
  readonly zoneId: string;
  readonly deviceId: string;
  readonly orderId: string;
}

const at = (minute: number) => new Date(Date.UTC(2026, 9, 16, 15, minute, 0)).toISOString();

describe('readOwnerLog', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function fixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Sven (erfunden)',
    });
    const annahmeId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana (erfunden)',
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Cola 0,33 l (erfunden)',
      variantName: 'Flasche',
    });
    const ingredientId = await seedIngredient(migrator, tenant.id, item.itemId, {
      name: 'Zwiebeln (erfunden)',
    });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, { name: 'Zone 2 (erfunden)' });
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: `hash-${randomUUID()}`,
      label: 'Theke alt (erfunden)',
    });
    const orderId = await seedOrder(migrator, tenant.id, randomUUID());
    return {
      tenantId: tenant.id,
      ownerId,
      annahmeId,
      itemId: item.itemId,
      variantId: item.variantId,
      ingredientId,
      zoneId,
      deviceId,
      orderId,
    };
  }

  function event(
    f: Fixture,
    type: string,
    actor: string,
    minute: number,
    payload: Record<string, unknown>,
  ): Promise<string> {
    return seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type,
      actor,
      payload,
      occurredAt: at(minute),
    });
  }

  // Was nie ins Protokoll gehoert: Bestellung, Anmeldung, Fehlversuch, Einladung, Kasse. Der Tagesabschluss steht seit
  // ADR 0082 darin (`owner-log-business-day.db.test.ts`).
  async function noise(f: Fixture, minute: number): Promise<void> {
    const user = `user:${f.annahmeId}`;
    await event(f, 'staff.signed_in', user, minute, { user_id: f.annahmeId });
    await event(f, 'auth.failed', 'system', minute, { reason: 'wrong_pin' });
    await event(f, 'invitation.created', `user:${f.ownerId}`, minute, {
      invitation_id: randomUUID(),
    });
    await event(f, 'counter.settlement_confirmed', `user:${f.ownerId}`, minute, {
      settlement_id: randomUUID(),
    });
    await withTenant(f.tenantId, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.created',
        order_id: f.orderId,
        actor: user,
        payload: { total_cents: 1290 },
      }),
    );
  }

  it('reads the maintenance changes newest first with readable values and who did it', async () => {
    const f = await fixture('Lesen');
    const owner = `user:${f.ownerId}`;
    const annahme = `user:${f.annahmeId}`;
    await event(f, 'menu_item.tax_rate_changed', owner, 1, {
      item_id: f.itemId,
      from: 'reduced',
      to: 'standard',
      warning_confirmed: true,
    });
    await event(f, 'menu_item.price_changed', owner, 2, {
      item_id: f.itemId,
      variant_id: f.variantId,
      from: 250,
      to: 290,
    });
    await event(f, 'menu_ingredient.updated', owner, 3, {
      item_id: f.itemId,
      ingredient_id: f.ingredientId,
      name_changed: false,
      credit_from: 0,
      credit_to: 50,
    });
    await event(f, 'delivery_zone.updated', annahme, 4, {
      zone_id: f.zoneId,
      name_changed: false,
      delivery_time_from: 45,
      delivery_time_to: 60,
      delivery_fee_from: 250,
      delivery_fee_to: 250,
      min_order_from: 1500,
      min_order_to: 1500,
    });
    await event(f, 'closure.added', annahme, 5, {
      closure_id: randomUUID(),
      kind: 'feiertag',
      date_from: '2026-12-24',
      date_to: '2026-12-24',
      special_open: null,
      special_close: null,
      confirmed_order_ids: [f.orderId],
    });
    await event(f, 'device.revoked', owner, 6, { device_id: f.deviceId });
    await event(f, 'menu_item.availability_changed', annahme, 7, {
      item_id: f.itemId,
      available: false,
    });
    await noise(f, 8);

    const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

    expect(OwnerLogResponseSchema.safeParse(read.page).success).toBe(true);
    expect(read.brokenEventIds).toEqual([]);
    expect(read.page.next).toBeNull();
    const jana = { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' };
    const sven = { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' };
    expect(read.page.entries.map(({ id: _id, ...rest }) => rest)).toEqual([
      {
        at: at(7),
        area: 'menu',
        actor: jana,
        warning_confirmed: false,
        change: {
          type: 'menu_item.availability_changed',
          item: 'Cola 0,33 l (erfunden)',
          available: false,
        },
      },
      {
        at: at(6),
        area: 'people',
        actor: sven,
        warning_confirmed: false,
        change: { type: 'device.revoked', device: 'Theke alt (erfunden)', kind: 'annahme_tablet' },
      },
      {
        at: at(5),
        area: 'hours_zones',
        actor: jana,
        warning_confirmed: false,
        change: {
          type: 'closure.added',
          kind: 'feiertag',
          date_from: '2026-12-24',
          date_to: '2026-12-24',
          special_open: null,
          special_close: null,
        },
      },
      {
        at: at(4),
        area: 'hours_zones',
        actor: jana,
        warning_confirmed: false,
        change: {
          type: 'delivery_zone.updated',
          zone: 'Zone 2 (erfunden)',
          name_changed: false,
          delivery_time_from: 45,
          delivery_time_to: 60,
          delivery_fee_from_cents: 250,
          delivery_fee_to_cents: 250,
          min_order_from_cents: 1500,
          min_order_to_cents: 1500,
        },
      },
      {
        at: at(3),
        area: 'menu',
        actor: sven,
        warning_confirmed: false,
        change: {
          type: 'menu_ingredient.updated',
          item: 'Cola 0,33 l (erfunden)',
          ingredient: 'Zwiebeln (erfunden)',
          name_changed: false,
          credit_from_cents: 0,
          credit_to_cents: 50,
        },
      },
      {
        at: at(2),
        area: 'menu',
        actor: sven,
        warning_confirmed: false,
        change: {
          type: 'menu_item.price_changed',
          item: 'Cola 0,33 l (erfunden)',
          variant: 'Flasche',
          from_cents: 250,
          to_cents: 290,
        },
      },
      {
        at: at(1),
        area: 'menu',
        actor: sven,
        warning_confirmed: true,
        change: {
          type: 'menu_item.tax_rate_changed',
          item: 'Cola 0,33 l (erfunden)',
          from: 'reduced',
          to: 'standard',
        },
      },
    ]);
    // Die betroffene Vorbestellung der Ausnahme steht nicht in der Zeile.
    expect(JSON.stringify(read.page)).not.toContain(f.orderId);
  });

  it('reads a changed postal code of a zone and keeps the old events of places readable (ADR 0053)', async () => {
    const f = await fixture('Zonen alt und neu');
    const owner = `user:${f.ownerId}`;
    // Alte Ereignisse aus der Zeit der Ortsliste, wie sie im Protokoll stehen.
    await event(f, 'delivery_zone.created', owner, 1, {
      zone_id: f.zoneId,
      area_ids: [randomUUID()],
      delivery_time_minutes: 45,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
    });
    await event(f, 'delivery_zone.area_added', owner, 2, {
      zone_id: f.zoneId,
      area_id: randomUUID(),
      postal_code: '99901',
      district: 'Nord (erfunden)',
    });
    await event(f, 'delivery_zone.area_removed', owner, 3, {
      zone_id: f.zoneId,
      area_id: randomUUID(),
      postal_code: '99902',
      district: null,
    });
    // Neu: die PLZ der Zone wechselt.
    await event(f, 'delivery_zone.updated', owner, 4, {
      zone_id: f.zoneId,
      name_changed: false,
      postal_code_from: '99901',
      postal_code_to: '99903',
      delivery_time_from: 45,
      delivery_time_to: 45,
      delivery_fee_from: 250,
      delivery_fee_to: 250,
      min_order_from: 1500,
      min_order_to: 1500,
    });

    const read = await withTenant(f.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'hours_zones', limit: 50 }),
    );

    expect(OwnerLogResponseSchema.safeParse(read.page).success).toBe(true);
    expect(read.brokenEventIds).toEqual([]);
    expect(read.page.entries.map((entry) => entry.change)).toEqual([
      {
        type: 'delivery_zone.updated',
        zone: 'Zone 2 (erfunden)',
        name_changed: false,
        postal_code_from: '99901',
        postal_code_to: '99903',
        delivery_time_from: 45,
        delivery_time_to: 45,
        delivery_fee_from_cents: 250,
        delivery_fee_to_cents: 250,
        min_order_from_cents: 1500,
        min_order_to_cents: 1500,
      },
      {
        type: 'delivery_zone.area_removed',
        zone: 'Zone 2 (erfunden)',
        postal_code: '99902',
        district: null,
      },
      {
        type: 'delivery_zone.area_added',
        zone: 'Zone 2 (erfunden)',
        postal_code: '99901',
        district: 'Nord (erfunden)',
      },
      { type: 'delivery_zone.created', zone: 'Zone 2 (erfunden)' },
    ]);
  });

  it('filters by area and by the role of the person; AI and stop stays empty', async () => {
    const f = await fixture('Filter');
    const owner = `user:${f.ownerId}`;
    const annahme = `user:${f.annahmeId}`;
    await event(f, 'menu_item.archived', annahme, 1, { item_id: f.itemId });
    await event(f, 'pickup_time.changed', owner, 2, { from: 15, to: 20 });
    await event(f, 'staff.pin_set', owner, 3, { user_id: f.annahmeId });
    await event(f, 'opening_hours.changed', annahme, 4, {
      weekday: 1,
      from: [],
      to: [{ open: '17:00', close: '23:00' }],
      confirmed_order_ids: [],
    });
    await noise(f, 5);

    const types = async (input: Parameters<typeof readOwnerLog>[1]) =>
      (await withTenant(f.tenantId, (tx) => readOwnerLog(tx, input))).page.entries.map(
        (e) => e.change.type,
      );

    expect(await types({ area: 'people', limit: 50 })).toEqual(['staff.pin_set']);
    expect(await types({ area: 'hours_zones', limit: 50 })).toEqual([
      'opening_hours.changed',
      'pickup_time.changed',
    ]);
    expect(await types({ area: 'menu', limit: 50 })).toEqual(['menu_item.archived']);
    expect(await types({ area: 'ki_stop', limit: 50 })).toEqual([]);
    expect(await types({ role: 'annahme', limit: 50 })).toEqual([
      'opening_hours.changed',
      'menu_item.archived',
    ]);

    const people = await withTenant(f.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'people', limit: 50 }),
    );
    expect(people.page.entries[0]?.change).toEqual({
      type: 'staff.pin_set',
      person: 'Jana (erfunden)',
    });
  });

  it('pages backwards without gaps or repeats, also for the same instant', async () => {
    const f = await fixture('Blaettern');
    const owner = `user:${f.ownerId}`;
    // Drei Ereignisse in derselben Mikrosekunde: Die Reihenfolge entscheidet die ID.
    const sameInstant = '2026-10-16T15:30:00.123456Z';
    const ids: string[] = [];
    for (const minute of [1, 2]) {
      ids.push(await event(f, 'menu_item.restored', owner, minute, { item_id: f.itemId }));
    }
    for (let i = 0; i < 3; i += 1) {
      ids.push(
        await seedOrderEvent(migrator, f.tenantId, {
          orderId: null,
          type: 'menu_item.archived',
          actor: owner,
          payload: { item_id: f.itemId },
          occurredAt: sameInstant,
        }),
      );
    }
    await noise(f, 40);

    const seen: string[] = [];
    let before: { at: string; id: string } | undefined;
    let pages = 0;
    for (;;) {
      const cursor = before;
      const read = await withTenant(f.tenantId, (tx) =>
        readOwnerLog(tx, { limit: 2, ...(cursor === undefined ? {} : { before: cursor }) }),
      );
      pages += 1;
      expect(read.page.entries.length).toBeLessThanOrEqual(2);
      seen.push(...read.page.entries.map((e) => e.id));
      if (read.page.next === null) break;
      before = read.page.next;
      expect(pages).toBeLessThan(10);
    }
    expect(pages).toBe(3);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect([...seen].sort()).toEqual([...ids].sort());
    // Die drei gleichzeitigen zuerst (neuer als Minute 1 und 2), untereinander nach ID absteigend.
    expect(seen.slice(0, 3)).toEqual(ids.slice(2).sort().reverse());
  });

  it('drops a broken event alone and reports only its id', async () => {
    const f = await fixture('Kaputt');
    const owner = `user:${f.ownerId}`;
    await event(f, 'menu_item.archived', owner, 1, { item_id: f.itemId });
    const broken = await event(f, 'menu_item.price_changed', owner, 2, {
      item_id: f.itemId,
      from: 'acht Euro',
    });
    await event(f, 'menu_item.restored', owner, 3, { item_id: f.itemId });

    const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

    expect(read.brokenEventIds).toEqual([broken]);
    expect(read.page.entries.map((e) => e.change.type)).toEqual([
      'menu_item.restored',
      'menu_item.archived',
    ]);
  });

  it('shows names as they read now, keeps a deactivated person, and names no device or system', async () => {
    const f = await fixture('Namen');
    await event(f, 'menu_item.archived', `user:${f.annahmeId}`, 1, { item_id: f.itemId });
    await event(f, 'menu_item.restored', `device:${f.deviceId}`, 2, { item_id: f.itemId });
    await event(f, 'staff.deactivated', 'system', 3, { user_id: f.annahmeId });
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`update menu_items set name = 'Cola Zero (erfunden)' where id = $1`, [
        f.itemId,
      ]);
      await migrator.query(
        `update users set display_name = 'Jana B. (erfunden)', active = false where id = $1`,
        [f.annahmeId],
      );
    });

    const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    const byType = (type: string): OwnerLogEntry | undefined =>
      read.page.entries.find((e) => e.change.type === type);

    expect(byType('menu_item.archived')?.actor).toEqual({
      kind: 'staff',
      name: 'Jana B. (erfunden)',
      role: 'annahme',
    });
    expect(byType('menu_item.archived')?.change).toEqual({
      type: 'menu_item.archived',
      item: 'Cola Zero (erfunden)',
    });
    expect(byType('menu_item.restored')?.actor).toEqual({ kind: 'device', name: null, role: null });
    expect(byType('staff.deactivated')?.actor).toEqual({ kind: 'system', name: null, role: null });
    expect(byType('staff.deactivated')?.change).toEqual({
      type: 'staff.deactivated',
      person: 'Jana B. (erfunden)',
    });
  });

  it('reads the changes of an extra with the names of dish, extra and size as they are now', async () => {
    const f = await fixture('Extras');
    const owner = `user:${f.ownerId}`;
    const optionId = await seedOption(migrator, f.tenantId, f.itemId, { name: 'Eis (erfunden)' });
    const ref = { item_id: f.itemId, option_id: optionId };
    await event(f, 'menu_option.created', owner, 1, {
      ...ref,
      surcharges: [{ variant_id: f.variantId, surcharge_cents: 50 }],
    });
    await event(f, 'menu_option.price_changed', owner, 2, {
      ...ref,
      variant_id: f.variantId,
      from: null,
      to: 60,
    });
    await event(f, 'menu_option.archived', owner, 3, ref);
    await event(f, 'menu_option.restored', owner, 4, ref);
    // Eine Payload ohne Groesse faellt einzeln heraus.
    const broken = await event(f, 'menu_option.price_changed', owner, 5, ref);

    const read = await withTenant(f.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'menu', limit: 50 }),
    );
    expect(read.brokenEventIds).toEqual([broken]);
    expect(read.page.entries.map((e) => e.change)).toEqual([
      { type: 'menu_option.restored', item: 'Cola 0,33 l (erfunden)', option: 'Eis (erfunden)' },
      { type: 'menu_option.archived', item: 'Cola 0,33 l (erfunden)', option: 'Eis (erfunden)' },
      {
        type: 'menu_option.price_changed',
        item: 'Cola 0,33 l (erfunden)',
        option: 'Eis (erfunden)',
        variant: 'Flasche',
        from_cents: null,
        to_cents: 60,
      },
      {
        type: 'menu_option.created',
        item: 'Cola 0,33 l (erfunden)',
        option: 'Eis (erfunden)',
        surcharges: [{ variant: 'Flasche', surcharge_cents: 50 }],
      },
    ]);
    expect(read.page.entries.every((e) => e.area === 'menu')).toBe(true);
    expect(read.page.entries[0]?.actor).toEqual({
      kind: 'staff',
      name: 'Sven (erfunden)',
      role: 'owner',
    });
  });

  it('two-tenant: names of choice groups and options of A never show in the log of B (ADR 0055)', async () => {
    const a = await fixture('A');
    const b = await fixture('B');
    const groupOf = async (f: Fixture, name: string) => {
      const groupId = await seedChoiceGroup(migrator, f.tenantId, f.itemId, { name });
      const choiceId = await seedChoice(migrator, f.tenantId, {
        itemId: f.itemId,
        groupId,
        name: `${name} Option`,
        surchargeCents: 50,
      });
      return { groupId, choiceId };
    };
    const ownA = await groupOf(a, 'Geheimsorte A (erfunden)');
    const ownB = await groupOf(b, 'Sorte B (erfunden)');
    const created = (f: Fixture, ids: { groupId: string; choiceId: string }) => ({
      item_id: f.itemId,
      group_id: ids.groupId,
      choices: [{ choice_id: ids.choiceId, surcharge_cents: 50 }],
    });
    const updated = (f: Fixture, ids: { groupId: string; choiceId: string }) => ({
      item_id: f.itemId,
      group_id: ids.groupId,
      choice_id: ids.choiceId,
      name_changed: true,
      surcharge_from: 50,
      surcharge_to: 60,
    });
    await event(a, 'menu_choice_group.created', `user:${a.ownerId}`, 1, created(a, ownA));
    await event(b, 'menu_choice_group.created', `user:${b.ownerId}`, 2, created(b, ownB));
    // Ereignisse in B, die auf IDs von A zeigen: B liest keinen Namen von A.
    await event(b, 'menu_choice_group.created', `user:${b.ownerId}`, 3, created(a, ownA));
    await event(b, 'menu_choice.updated', `user:${b.ownerId}`, 4, updated(a, ownA));
    // Eine Kopie in B mit der Quelle aus A: Auch das Quellgericht bleibt ohne Namen.
    await event(b, 'menu_choice_group.created', `user:${b.ownerId}`, 5, {
      ...created(b, ownB),
      from_item_id: a.itemId,
    });

    const asB = await withTenant(b.tenantId, (tx) => readOwnerLog(tx, { area: 'menu', limit: 50 }));
    expect(asB.brokenEventIds).toEqual([]);
    expect(asB.page.entries.map((e) => e.change)).toEqual([
      {
        type: 'menu_choice_group.created',
        item: 'Cola 0,33 l (erfunden)',
        group: 'Sorte B (erfunden)',
        choices: [{ choice: 'Sorte B (erfunden) Option', surcharge_cents: 50 }],
        from_item: null,
      },
      {
        type: 'menu_choice.updated',
        item: null,
        group: null,
        choice: null,
        name_changed: true,
        surcharge_from_cents: 50,
        surcharge_to_cents: 60,
      },
      {
        type: 'menu_choice_group.created',
        item: null,
        group: null,
        choices: [{ choice: null, surcharge_cents: 50 }],
      },
      {
        type: 'menu_choice_group.created',
        item: 'Cola 0,33 l (erfunden)',
        group: 'Sorte B (erfunden)',
        choices: [{ choice: 'Sorte B (erfunden) Option', surcharge_cents: 50 }],
      },
    ]);
    expect(JSON.stringify(asB.page)).not.toContain('Geheimsorte');

    const asA = await withTenant(a.tenantId, (tx) => readOwnerLog(tx, { area: 'menu', limit: 50 }));
    expect(asA.page.entries.map((e) => e.change)).toEqual([
      {
        type: 'menu_choice_group.created',
        item: 'Cola 0,33 l (erfunden)',
        group: 'Geheimsorte A (erfunden)',
        choices: [{ choice: 'Geheimsorte A (erfunden) Option', surcharge_cents: 50 }],
      },
    ]);
    const seenByA = JSON.stringify(asA.page);
    for (const id of [b.itemId, ownB.groupId, ownB.choiceId]) expect(seenByA).not.toContain(id);
    expect(seenByA).not.toContain('Sorte B');
  });

  it('two-tenant: A never sees the changes or names of B', async () => {
    const a = await fixture('A');
    const b = await fixture('B');
    await event(a, 'menu_item.archived', `user:${a.annahmeId}`, 1, { item_id: a.itemId });
    await event(b, 'menu_item.archived', `user:${b.annahmeId}`, 2, { item_id: b.itemId });
    // Ein Ereignis in B, das auf IDs von A zeigt, macht A trotzdem nicht sichtbar.
    await event(b, 'menu_item.restored', `user:${a.annahmeId}`, 3, { item_id: a.itemId });

    const asA = await withTenant(a.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(asA.page.entries).toHaveLength(1);
    expect(JSON.stringify(asA.page)).not.toContain(b.itemId);

    const asB = await withTenant(b.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(asB.page.entries.map((e) => e.change.type)).toEqual([
      'menu_item.restored',
      'menu_item.archived',
    ]);
    const crossed = asB.page.entries[0];
    expect(crossed?.actor).toEqual({ kind: 'staff', name: null, role: null });
    expect(crossed?.change).toEqual({ type: 'menu_item.restored', item: null });
  });
});
