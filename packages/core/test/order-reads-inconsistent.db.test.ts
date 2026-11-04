import { readOrderDetail } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Inkonsistente Belege brechen LAUT ab — im Detail genauso wie in der Liste (kein stilles null):
//  - ein Endzustand ohne Endereignis,
//  - eine Lieferung ohne Kundendaten/Adresse,
//  - eine Lieferung ohne Zone/Gebuehr.
// Solche Zeilen entstehen im Betrieb nicht (createOrder schreibt sie konsistent); hier werden sie
// direkt über die Eigentuemer-Rolle erzeugt, um die Invariante zu belegen. Uhr hereingereicht.

const TODAY = '2026-10-06';

describe('readOrderDetail / readTodayOrders — inconsistent orders fail loudly', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let zoneId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    zoneId = await seedDeliveryZone(migrator, tenant.id, { name: 'Testviertel (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(fields: {
    readonly orderType: string;
    readonly status: string;
    readonly zoneId: string | null;
    readonly feeCents: number | null;
  }): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, delivery_zone_id, delivery_fee_cents)
         values ($1, $2, $3, $4, $5, $6::date, 'manual', 795, $9, $7, $8)`,
        [
          id,
          tenant.id,
          id,
          fields.orderType,
          fields.status,
          TODAY,
          fields.zoneId,
          fields.feeCents,
          795 + (fields.feeCents ?? 0),
        ],
      );
    });
    return id;
  }

  async function insertDetails(
    orderId: string,
    address: { readonly street: string | null },
  ): Promise<void> {
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, delivery_street, delivery_house_number,
            delivery_postal_code)
         values ($1, $2, 'Testkunde (erfunden)', $3, $4, $5)`,
        [
          orderId,
          tenant.id,
          address.street,
          address.street === null ? null : '7a',
          address.street === null ? null : '99901',
        ],
      );
    });
  }

  it('a delivery without customer details/address throws in the detail', async () => {
    const orderId = await insertOrder({
      orderType: 'delivery',
      status: 'received',
      zoneId,
      feeCents: 200,
    });
    await expect(withTenant(tenant.id, (tx) => readOrderDetail(tx, orderId))).rejects.toThrow(
      /Adresse/,
    );
  });

  it('a delivery with a customer row but no postal code throws in the detail', async () => {
    const orderId = await insertOrder({
      orderType: 'delivery',
      status: 'received',
      zoneId,
      feeCents: 200,
    });
    await insertDetails(orderId, { street: null });
    await expect(withTenant(tenant.id, (tx) => readOrderDetail(tx, orderId))).rejects.toThrow(
      /Adresse/,
    );
  });

  it('a delivery without a zone/fee throws in the detail', async () => {
    const orderId = await insertOrder({
      orderType: 'delivery',
      status: 'received',
      zoneId: null,
      feeCents: null,
    });
    await insertDetails(orderId, { street: 'Teststraße (erfunden)' });
    await expect(withTenant(tenant.id, (tx) => readOrderDetail(tx, orderId))).rejects.toThrow(
      /Zone|Gebuehr/,
    );
  });

  it('a terminal order without an end event throws in the detail (the list marks it instead — Decision D)', async () => {
    const orderId = await insertOrder({
      orderType: 'pickup',
      status: 'cancelled',
      zoneId: null,
      feeCents: null,
    });
    await expect(withTenant(tenant.id, (tx) => readOrderDetail(tx, orderId))).rejects.toThrow(
      /Endereignis/,
    );
  });
});
