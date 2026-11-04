import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// `createOrder` nimmt `acknowledged` als Tatsache von der Eingangsschicht entgegen: die manuelle
// Annahme meldet „direkt quittiert", die KI nicht. Fehlt das Feld, ist die Bestellung nicht quittiert.
// Der Kern leitet das Merkmal NIE aus `channel` ab (Regel 3) — deshalb wird hier auch die Gegenrichtung
// geprueft: ein KI-Eingang mit `true` wird `true`, ein manueller ohne Feld bleibt `false`. Es entsteht
// kein zusaetzliches `order.acknowledged`; die Quittierung ist Teil der Anlage.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000069';
const NAME = 'Testkunde Direktquittung (erfunden)';
const PHONE = '+49 30 23125 069';

describe('createOrder — acknowledged as a fact from the entry layer', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function baseInput(channel: 'voice' | 'manual'): CreateOrderInput {
    return {
      order_type: 'takeaway',
      channel,
      actor: channel === 'voice' ? 'voice' : STAFF,
      idempotency_key: `ack-create-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: NAME,
      contact_phone: PHONE,
    };
  }

  async function create(input: CreateOrderInput): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input, deps),
    );
    if (!result.ok) throw new Error(`createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function acknowledgedOf(orderId: string): Promise<boolean> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ acknowledged: boolean }>(
        `select acknowledged from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return row.acknowledged;
    });
  }

  async function eventsOf(
    orderId: string,
  ): Promise<ReadonlyArray<{ type: string; payload: unknown }>> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ type: string; payload: unknown }>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('acknowledged: true is stored as true, with only order.created in the log', async () => {
    const orderId = await create({ ...baseInput('manual'), acknowledged: true });
    expect(await acknowledgedOf(orderId)).toBe(true);
    expect((await eventsOf(orderId)).map((e) => e.type)).toEqual(['order.created']);
  });

  it('acknowledged: false is stored as false', async () => {
    const orderId = await create({ ...baseInput('voice'), acknowledged: false });
    expect(await acknowledgedOf(orderId)).toBe(false);
  });

  it('without the field the order is unacknowledged, whatever the channel', async () => {
    const manualWithout = await create(baseInput('manual'));
    const voiceWithout = await create(baseInput('voice'));
    expect(await acknowledgedOf(manualWithout)).toBe(false);
    expect(await acknowledgedOf(voiceWithout)).toBe(false);
    // Gegenrichtung zum Kanal: derselbe Befehl mit KI-Kanal und `true` legt quittiert an.
    const voiceWith = await create({ ...baseInput('voice'), acknowledged: true });
    expect(await acknowledgedOf(voiceWith)).toBe(true);
  });

  it('the order.created payload stays free of personal data when the order is acknowledged', async () => {
    const orderId = await create({ ...baseInput('manual'), acknowledged: true });
    const created = (await eventsOf(orderId)).find((e) => e.type === 'order.created');
    expect(created).toBeDefined();
    const serialized = JSON.stringify(created?.payload);
    expect(serialized).not.toContain(NAME);
    expect(serialized).not.toContain(PHONE);
  });

  it('the order.created payload carries acknowledged: false when the field is missing', async () => {
    const orderId = await create(baseInput('manual'));
    const created = (await eventsOf(orderId)).find((e) => e.type === 'order.created');
    expect(created?.payload).toMatchObject({ acknowledged: false });
  });

  it('the order.created payload carries acknowledged: true when the order is acknowledged', async () => {
    const orderId = await create({ ...baseInput('voice'), acknowledged: true });
    const created = (await eventsOf(orderId)).find((e) => e.type === 'order.created');
    expect(created?.payload).toMatchObject({ acknowledged: true });
  });
});
