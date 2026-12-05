import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { readChangeSincePaper, readReprintCopies } from '@fluvo/module-printing';
import { amendAddress, amendQuantity } from './helpers/changed-bon-fixture.js';
import { placePrintedOrder } from './helpers/printing-fixture.js';
import {
  NOW,
  printedOrder,
  seedReprintRestaurant,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Die Ableitungen des Druck-Moduls, welche Exemplare ein geänderter Bon braucht, direkt aufgerufen in der Transaktion
// eines Restaurants (`withTenant`, Rolle `fluvo_app`): was sich seit dem Papier des Fahrers geändert hat
// (`readChangeSincePaper`), und ob die Küche einen neuen Bon braucht (`readReprintCopies`). Zwei Restaurants: Keines
// sieht Bestellung, Papier oder Fassungen des anderen. Erfundene Testdaten.

const LATER = new Date(NOW.getTime() + 5 * 60_000);

describe('which copies a changed bon needs, read by the printing module', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function sinceAs(f: ReprintRestaurant, orderId: string) {
    return withTenant(f.tenantId, (tx) =>
      readChangeSincePaper(tx, { tenantId: f.tenantId, orderId }),
    );
  }

  function copiesAs(f: ReprintRestaurant, orderId: string) {
    return withTenant(f.tenantId, (tx) =>
      readReprintCopies(tx, { tenantId: f.tenantId, orderId }, 'address'),
    );
  }

  it('only the address since the paper: reason address, the driver copy alone', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amendAddress(f.restaurant, orderId, LATER);

    expect(await sinceAs(f, orderId)).toBe('address');
    expect(await copiesAs(f, orderId)).toBe('driver_only');
  });

  it('the kitchen cooks something else since its paper: both copies', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amendQuantity(f.restaurant, orderId, 2, LATER);

    expect(await copiesAs(f, orderId)).toBe('both');
  });

  it('two restaurants: B reads nothing of the order of A — no change, and to be safe both copies', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'delivery');
    await amendAddress(a.restaurant, orderA, LATER);

    expect(await sinceAs(b, orderA)).toBeNull();
    expect(await copiesAs(b, orderA)).toBe('both');
    expect(await sinceAs(a, orderA)).toBe('address');
  });

  it('two restaurants: B has a bon on paper, A none — the paper of B never counts for A', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderB = await printedOrder(b, 'delivery');
    await amendAddress(b.restaurant, orderB, LATER);
    // Bei A wartet der Erstdruck noch: Nichts liegt auf Papier.
    const orderA = await placePrintedOrder(a.restaurant, 'delivery', NOW);
    await amendAddress(a.restaurant, orderA, LATER);

    expect(await sinceAs(a, orderA)).toBeNull();
    expect(await copiesAs(a, orderA)).toBe('both');
    expect(await sinceAs(b, orderB)).toBe('address');
    expect(await copiesAs(b, orderB)).toBe('driver_only');
  });
});
