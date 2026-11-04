// Pool-Groesse >= 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt. Mit nur einer
// Verbindung liefen die beiden withTenant-Transaktionen seriell und die Zeilensperre wuerde nie
// belastet (der Test waere gruen, ohne sie zu pruefen). Interne, nicht exportierte Stellschraube; jede
// db.test-Datei laeuft in einem eigenen Worker-Prozess. Die `import`-Zeilen unten werden VOR dieser
// Zuweisung ausgefuehrt (ESM-Hoisting); sie greift nur, weil @fluvo/db den Pool erst beim ersten
// withTenant baut.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { acknowledgeOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReceivedOrder } from './helpers/received-order.js';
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

// Zwei gleichzeitige Quittungen DERSELBEN Bestellung (zwei Tablets, ein Tipp je Tablet) duerfen GENAU
// ein `order.acknowledged` erzeugen. Genau einer meldet `changed:true`, der andere ist wirkungslos
// (`changed:false`), keiner scheitert.
//
// Nebenlaeufigkeit ist zeitabhaengig; flackert dieser Test, bitte als Luecke melden statt die
// Erwartung aufzuweichen.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_ONE = 'user:0a11ce00-0000-4000-8000-000000000681';
const STAFF_TWO = 'user:0a11ce00-0000-4000-8000-000000000682';

describe('acknowledgeOrder under concurrency — exactly one event wins', () => {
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

  it('two parallel acknowledgements yield one event, one changed:true and a set flag', async () => {
    const orderId = await createReceivedOrder(
      { tenantId: tenant.id, itemId, variantId, actor: STAFF_ONE, keyPrefix: 'ack-conc' },
      deps,
    );

    const both = await Promise.all([
      withTenant(tenant.id, (tx) =>
        acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF_ONE }, deps),
      ),
      withTenant(tenant.id, (tx) =>
        acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF_TWO }, deps),
      ),
    ]);

    for (const result of both) expect(result).toMatchObject({ ok: true, acknowledged: true });
    const changedCount = both.filter((r) => r.ok && r.changed).length;
    expect(changedCount).toBe(1);

    const state = await runAsTenant(migrator, tenant.id, async () => {
      const head = await migrator.query<{ acknowledged: boolean; status: string }>(
        `select acknowledged, status from orders where id = $1`,
        [orderId],
      );
      const events = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events
          where order_id = $1 and type = 'order.acknowledged'`,
        [orderId],
      );
      return { head: head.rows[0], acknowledgedEvents: Number(events.rows[0]?.n ?? '0') };
    });
    expect(state.head).toEqual({ acknowledged: true, status: 'received' });
    expect(state.acknowledgedEvents).toBe(1);
  });
});
