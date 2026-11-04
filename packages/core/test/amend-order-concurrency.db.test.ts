// Pool-Groesse >= 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt — sonst liefen die
// beiden withTenant-Transaktionen seriell und das `select … for update` auf der Bestellzeile wuerde
// nie belastet (Muster advance-order-concurrency.db.test.ts). Jede db.test-Datei laeuft im eigenen
// Worker-Prozess.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { amendOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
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

// Nebenlaeufigkeit (ADR 0022 Punkt 6): Zwei gleichzeitige `amendOrder` auf DIESELBE
// Bestellung (verschiedene Schluessel) duerfen sich nicht ueberschreiben — der `FOR UPDATE`-Riegel
// serialisiert die Fassungsvergabe: GENAU Fassung 2 und Fassung 3 entstehen (keine kollidierende
// doppelte Fassung 2), `orders.current_revision` endet bei 3, `order_revisions` hat drei Zeilen, es
// gibt zwei `order.amended`-Ereignisse. Zeitabhaengig; flackert er, als Luecke melden.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000027';

describe('amendOrder under concurrency — revisions 2 and 3, no collision', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function makeReceivedOrder(): Promise<string> {
    return createReceivedOrder(
      {
        tenantId: tenant.id,
        itemId: itemId,
        variantId: variantId,
        actor: ANNAHME,
        keyPrefix: 'amend-conc',
      },
      deps,
    );
  }

  function amend(orderId: string, quantity: number) {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-conc-op-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity }],
        },
        deps,
      ),
    );
  }

  it('two parallel amends assign revisions 2 and 3 exactly once each', async () => {
    const orderId = await makeReceivedOrder();
    const both = await Promise.all([amend(orderId, 2), amend(orderId, 3)]);

    // Beide erfolgreich und geaendert; die vergebenen Fassungen sind {2, 3}.
    const revisions = both
      .map((r) => (r.ok ? r.revision : -1))
      .slice()
      .sort((a, b) => a - b);
    expect(both.every((r) => r.ok && r.changed === true)).toBe(true);
    expect(revisions).toEqual([2, 3]);

    const head = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ current_revision: number }>(
        `select current_revision from orders where id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.current_revision ?? 0);
    });
    expect(head).toBe(3);

    const revCount = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_revisions where order_id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(revCount).toBe(3);

    const amendedCount = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.amended'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(amendedCount).toBe(2);
  });
});
