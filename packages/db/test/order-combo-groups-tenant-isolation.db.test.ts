import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedComboOffer } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Zwei-Tenant-Test der Kombi-Gruppen am Beleg (Regel 6, Skill fluvo-multi-tenant) gegen echtes PostgreSQL als
// fluvo_app: Restaurant A liest nie eine Gruppe von B, ein Einfuegen unter der tenant_id von B scheitert an der Policy,
// und die zusammengesetzten Fremdschluessel ueber `tenant_id` lassen weder eine Gruppe von A auf eine Bestellung oder
// Kombi von B zeigen noch eine Zeile von A auf eine Gruppe von B — auch nicht bei gleicher Bestell- und Gruppennummer.

interface Side {
  readonly tenant: SeededTenant;
  readonly orderId: string;
  readonly comboOfferId: string;
  readonly groupId: string;
}

describe('order_combo_groups tenant isolation (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let a: Side;
  let b: Side;

  async function seedSide(name: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name });
    const comboOfferId = await seedComboOffer(migrator, tenant.id);
    const orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, '1', 'pickup', 'received', 1, '2026-10-06', 'manual', 2800, 2800, now())`,
        [orderId, tenant.id],
      ),
    );
    const res = await runAsTenant(app, tenant.id, () =>
      app.query<{ id: string }>(
        `insert into order_combo_groups
           (tenant_id, order_id, revision, group_no, offer_id, offer_name_snapshot,
            combo_price_cents, list_price_sum_cents)
         values ($1, $2, 1, 1, $3, 'Pizza-Kombi (erfunden)', 2800, 3300)
         returning id`,
        [tenant.id, orderId, comboOfferId],
      ),
    );
    return { tenant, orderId, comboOfferId, groupId: res.rows[0]?.id ?? '' };
  }

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    a = await seedSide('Pizzeria A (erfunden)');
    b = await seedSide('Pizzeria B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function groupIdsAs(side: Side): Promise<string[]> {
    return runAsTenant(app, side.tenant.id, async () => {
      const res = await app.query<{ id: string }>(`select id from order_combo_groups`);
      return res.rows.map((row) => row.id);
    });
  }

  function insertGroupAs(
    side: Side,
    values: { tenantId: string; orderId: string; offerId: string; groupNo: number },
  ) {
    return runAsTenant(app, side.tenant.id, () =>
      app.query(
        `insert into order_combo_groups
           (tenant_id, order_id, revision, group_no, offer_id, offer_name_snapshot,
            combo_price_cents, list_price_sum_cents)
         values ($1, $2, 1, $3, $4, 'Pizza-Kombi (erfunden)', 2800, 3300)`,
        [values.tenantId, values.orderId, values.groupNo, values.offerId],
      ),
    );
  }

  function insertComboLineAs(side: Side, values: { orderId: string; positionNo: number }) {
    return runAsTenant(app, side.tenant.id, () =>
      app.query(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity, unit_price_cents,
            tax_rate, line_total_cents, list_price_cents, combo_group_no)
         values ($1, $2, 1, $3, 'Pizza Nr. 12 (erfunden)', 1, 1300, 'standard', 1300, 1500, 1)`,
        [side.tenant.id, values.orderId, values.positionNo],
      ),
    );
  }

  it('A sees only its own groups, B only its own', async () => {
    expect(await groupIdsAs(a)).toEqual([a.groupId]);
    expect(await groupIdsAs(b)).toEqual([b.groupId]);
  });

  it('A finds no group of B even when asking for its id', async () => {
    const res = await runAsTenant(app, a.tenant.id, () =>
      app.query(`select id from order_combo_groups where id = $1`, [b.groupId]),
    );
    expect(res.rows).toEqual([]);
  });

  it('rejects a group inserted by A under the tenant id of B (42501)', async () => {
    await expect(
      insertGroupAs(a, {
        tenantId: b.tenant.id,
        orderId: b.orderId,
        offerId: b.comboOfferId,
        groupNo: 2,
      }),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await groupIdsAs(b)).toEqual([b.groupId]);
  });

  it('rejects a group of A on an order of B (23503)', async () => {
    await expect(
      insertGroupAs(a, {
        tenantId: a.tenant.id,
        orderId: b.orderId,
        offerId: a.comboOfferId,
        groupNo: 2,
      }),
    ).rejects.toMatchObject({ code: '23503', constraint: 'order_combo_groups_tenant_order_fk' });
  });

  it('rejects a group of A pointing at the combo of B (23503)', async () => {
    await expect(
      insertGroupAs(a, {
        tenantId: a.tenant.id,
        orderId: a.orderId,
        offerId: b.comboOfferId,
        groupNo: 2,
      }),
    ).rejects.toMatchObject({ code: '23503', constraint: 'order_combo_groups_tenant_offer_fk' });
  });

  // Beide Seiten haben eine Gruppe 1 in Fassung 1. Eine Zeile von A auf der Bestellung von B scheitert schon am
  // Fremdschluessel auf die Bestellung (er greift vor dem auf die Gruppe), erreicht die Gruppe von B also nie.
  it('rejects a line of A on the order of B before it could reach the group of B (23503)', async () => {
    await expect(insertComboLineAs(a, { orderId: b.orderId, positionNo: 1 })).rejects.toMatchObject(
      { code: '23503', constraint: 'order_items_tenant_id_order_id_orders_tenant_id_id_fk' },
    );
  });

  it('rejects a line of A pointing at group 1 when only B has a group 1 on that order (23503)', async () => {
    const lonely = randomUUID();
    await runAsTenant(migrator, a.tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, '2', 'pickup', 'received', 1, '2026-10-06', 'manual', 1300, 1300, now())`,
        [lonely, a.tenant.id],
      ),
    );
    await expect(insertComboLineAs(a, { orderId: lonely, positionNo: 1 })).rejects.toMatchObject({
      code: '23503',
      constraint: 'order_items_tenant_combo_group_fk',
    });
  });

  it('accepts a line of A pointing at its own group', async () => {
    await expect(
      insertComboLineAs(a, { orderId: a.orderId, positionNo: 1 }),
    ).resolves.toBeDefined();
  });

  it('reads no group without a tenant context (fresh connection, 42704)', async () => {
    const fresh = await connectApp();
    try {
      await expect(fresh.query(`select id from order_combo_groups`)).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });
});
