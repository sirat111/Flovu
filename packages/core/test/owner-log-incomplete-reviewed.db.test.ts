import { readOwnerLog, reviewIncompleteOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  BROKEN_NAME,
  BROKEN_PHONE,
  BROKEN_STREET,
  insertBrokenDelivery,
} from './helpers/incomplete-order.js';

// „Gesehen“ im Protokoll des Inhabers (ADR 0052): je Bestellung eine Zeile im Bereich „Bestellungen“, die Bestellung
// nur mit ID und Nummer, die Person mit ihrem Namen, wie `users` ihn beim Lesen führt — gespeichert ist nur die ID.
// Das Gate auf den Inhaber macht die Route. Zwei-Tenant: A liest nie, was B gesehen hat. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const TODAY = '2026-10-06';
const deps = fixedDeps(NOW);

describe('readOwnerLog with reviewed incomplete orders', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function fixture(label: string) {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Sven (erfunden)',
    });
    // Beendet ohne eigenes Ereignis: So ist „gesehen“ das einzige, was das Protokoll zu dieser Bestellung führt.
    const order = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_without_event',
      businessDate: TODAY,
      orderNumber: '0412',
    });
    const reviewed = await withTenant(tenant.id, (tx) =>
      reviewIncompleteOrders(
        tx,
        { order_ids: [order], role: 'owner', actor: `user:${ownerId}` },
        deps,
      ),
    );
    expect(reviewed).toEqual({ ok: true, changed: true });
    return { tenantId: tenant.id, ownerId, order };
  }

  function readLog(tenantId: string, input: Parameters<typeof readOwnerLog>[1]) {
    return withTenant(tenantId, (tx) => readOwnerLog(tx, input));
  }

  it('shows the order by number and the owner by name, in the area of orders', async () => {
    const f = await fixture('Gesehen');

    const read = await readLog(f.tenantId, { area: 'orders', limit: 50 });

    expect(OwnerLogResponseSchema.safeParse(read.page).success).toBe(true);
    expect(read.brokenEventIds).toEqual([]);
    expect(read.page.entries.map(({ id: _id, at: _at, ...rest }) => rest)).toEqual([
      {
        area: 'orders',
        actor: { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' },
        warning_confirmed: false,
        change: { type: 'order.incomplete_reviewed', order: { id: f.order, number: '0412' } },
      },
    ]);
    const text = JSON.stringify(read.page);
    for (const personal of [BROKEN_NAME, BROKEN_STREET, BROKEN_PHONE, f.ownerId]) {
      expect(text).not.toContain(personal);
    }
  });

  it('takes the name as it is now, because only the ID is stored', async () => {
    const f = await fixture('Umbenannt');
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`update users set display_name = $1 where id = $2`, [
        'Sven Neu (erfunden)',
        f.ownerId,
      ]);
    });

    const read = await readLog(f.tenantId, { limit: 50 });

    expect(read.page.entries.map((e) => e.actor.name)).toEqual(['Sven Neu (erfunden)']);
  });

  it('belongs to the owner, not to the section of what the annahme changed', async () => {
    const f = await fixture('Rolle');

    expect((await readLog(f.tenantId, { role: 'owner', limit: 50 })).page.entries).toHaveLength(1);
    expect((await readLog(f.tenantId, { role: 'annahme', limit: 50 })).page.entries).toEqual([]);
    expect((await readLog(f.tenantId, { area: 'menu', limit: 50 })).page.entries).toEqual([]);
  });

  it('two tenants: A never reads what B reviewed', async () => {
    const a = await fixture('A');
    const b = await fixture('B');

    const asA = await readLog(a.tenantId, { limit: 50 });

    expect(asA.page.entries.map((e) => e.change)).toEqual([
      { type: 'order.incomplete_reviewed', order: { id: a.order, number: '0412' } },
    ]);
    expect(JSON.stringify(asA.page)).not.toContain(b.order);
  });
});
