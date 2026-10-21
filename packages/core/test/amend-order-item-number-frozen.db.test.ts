import { amendOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedItem,
  seedMenuTree,
  seedOpeningHours,
  seedTenant,
  seedVariant,
  type SeededTenant,
} from '@fluvo/db/testing';

// `amendOrder` legt eine neue Fassung an (append-only); die eingefrorene Artikelnummer
// (`order_items.item_number_snapshot`) wandert korrekt in die neue Fassung:
//  - Umpreis-Pfad (neue `items`): die Nummer wird frisch aus der Karte eingefroren.
//  - Kopier-Pfad (reiner Bestellartwechsel): die Nummer der gueltigen Fassung wird uebernommen,
//    NICHT neu aus der Karte gelesen (die alte Fassung bleibt unveraendert).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000028';
const IN_ZONE = '99901';
const ADDRESS_IN_ZONE = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: IN_ZONE,
  city_district: 'Testviertel-Nord (erfunden)',
} as const;

interface NumberRow {
  readonly revision: number;
  readonly position_no: number;
  readonly item_number_snapshot: string | null;
}

describe('amendOrder — carries the frozen article number into the new revision', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    ({ categoryId } = await seedMenuTree(migrator, tenant.id));
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testviertel-Nord (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 0,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: IN_ZONE });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedNumberedItem(
    name: string,
    itemNumber: string,
  ): Promise<{ itemId: string; variantId: string }> {
    const itemId = await seedItem(migrator, tenant.id, categoryId, { name, itemNumber });
    const variantId = await seedVariant(migrator, tenant.id, itemId, { priceCents: 795 });
    return { itemId, variantId };
  }

  async function setMenuNumber(itemId: string, itemNumber: string): Promise<void> {
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update menu_items set item_number = $2 where id = $1`, [
        itemId,
        itemNumber,
      ]);
    });
  }

  async function numbers(orderId: string): Promise<readonly NumberRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<NumberRow>(
        `select revision, position_no, item_number_snapshot from order_items
          where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows.map((r) => ({
        revision: Number(r.revision),
        position_no: Number(r.position_no),
        item_number_snapshot: r.item_number_snapshot,
      }));
    });
  }

  it('re-price path freezes the current menu number into the new revision', async () => {
    const { itemId, variantId } = await seedNumberedItem('Pizza Salami (erfunden)', '23a');
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          contact_name: 'Testkunde (erfunden)',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `amn-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);

    // Nummer an der Karte aendern; der Umpreis-Pfad friert den aktuellen Wert ein.
    await setMenuNumber(itemId, '23c');
    const amended = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: created.order_id,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amn-op-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
        },
        deps,
      ),
    );
    expect(amended).toMatchObject({ ok: true, revision: 2, changed: true });

    const rows = await numbers(created.order_id);
    // Alte Fassung behaelt ihre Nummer; die neue Fassung traegt den aktuellen Kartenwert.
    expect(rows).toContainEqual({ revision: 1, position_no: 1, item_number_snapshot: '23a' });
    expect(rows).toContainEqual({ revision: 2, position_no: 1, item_number_snapshot: '23c' });
  });

  it('copy path (order-type switch) copies the number from the current revision, not the menu', async () => {
    const { itemId, variantId } = await seedNumberedItem('Pizza Funghi (erfunden)', '41');
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          contact_name: 'Testkunde (erfunden)',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `amn-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);

    // Nummer an der Karte aendern — der Kopier-Pfad darf sie NICHT neu lesen.
    await setMenuNumber(itemId, '99x');
    const amended = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: created.order_id,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amn-op-${randomUUID()}`,
          order_type: 'delivery',
          delivery_address: ADDRESS_IN_ZONE,
        },
        deps,
      ),
    );
    expect(amended).toMatchObject({ ok: true, revision: 2, changed: true });

    const rows = await numbers(created.order_id);
    expect(rows).toContainEqual({ revision: 1, position_no: 1, item_number_snapshot: '41' });
    // Aus der gueltigen Fassung kopiert, nicht aus der inzwischen geaenderten Karte.
    expect(rows).toContainEqual({ revision: 2, position_no: 1, item_number_snapshot: '41' });
  });
});
