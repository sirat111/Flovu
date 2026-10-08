// Pool-Groesse >= 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt — sonst liefen die
// beiden withTenant-Transaktionen seriell und das `select … for update` auf der Bestellzeile wuerde
// nie belastet (Muster advance-order-concurrency.db.test.ts). Jede db.test-Datei laeuft im eigenen
// Worker-Prozess.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { amendOrder, createOrder, type CreateOrderResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B4 / Nebenlaeufigkeit (ADR 0022 Punkt 6): Zwei gleichzeitige `amendOrder` auf DIESELBE
// Bestellung (verschiedene Schluessel) duerfen sich nicht ueberschreiben — der `FOR UPDATE`-Riegel
// serialisiert die Fassungsvergabe: GENAU Fassung 2 und Fassung 3 entstehen (keine kollidierende
// doppelte Fassung 2), `orders.current_revision` endet bei 3, `order_revisions` hat drei Zeilen, es
// gibt zwei `order.amended`-Ereignisse. Zeitabhaengig; flackert er, im Bericht als Luecke melden.
//
// ROT AUS DEM RICHTIGEN GRUND, solange `amendOrder` ein Stub ist (wirft „not implemented").

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000027';

describe('amendOrder under concurrency — revisions 2 and 3, no collision', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makeReceivedOrder(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `amend-conc-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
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
          payment_recorded: false,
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
