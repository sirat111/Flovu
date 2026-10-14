// Pool-Größe ≥ 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt. Mit nur einer
// Verbindung wuerden die beiden withTenant-Transaktionen seriell laufen und das `select … for update`
// NIE belasten (der Test waere gruen, ohne die Sperre zu pruefen — Befund Phase 4). Interne, nicht
// exportierte Stellschraube; jede db.test-Datei laeuft in einem eigenen Worker-Prozess.
// ACHTUNG ESM: Die `import`-Zeilen unten werden VOR dieser Zuweisung ausgefuehrt (Hoisting). Dass
// die Zuweisung trotzdem greift, liegt allein daran, dass @fluvo/db den Pool LAZY beim ersten
// withTenant baut und die Env erst dort liest (pool.ts) — nicht an der Zeilenposition. Baut ein
// importiertes Modul den Pool kuenftig schon zur Importzeit, laeuft dieser Test still mit Pool 1.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { advanceOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-022, Plan B4 / Risiko (1) Nebenlaeufigkeit: Zwei gleichzeitige advanceOrder auf DIESELBE
// Bestellung mit demselben Ziel duerfen GENAU ein Ereignis erzeugen und einen konsistenten Endzustand
// hinterlassen (SELECT … FOR UPDATE auf die Bestellzeile, dann bedingtes UPDATE). Genau einer gewinnt
// (`changed:true`), der andere ist wirkungslos (`changed:false`) — kein zweites order.delivered.
// Rot aus dem richtigen Grund, solange advanceOrder fehlt.
//
// HINWEIS: Nebenlaeufigkeit ist zeitabhaengig; dieser Test nutzt zwei parallele `withTenant`-
// Transaktionen (Muster event-seq.db.test.ts). Flackert er in Phase 3, bitte im Bericht als Luecke
// melden statt die Erwartung aufzuweichen.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000050';

describe('advanceOrder under concurrency — exactly one event wins', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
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
          actor: STAFF,
          idempotency_key: `conc-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  it('two parallel advances to delivered yield one event and a consistent end state', async () => {
    const orderId = await makeReceivedOrder();
    const both = await Promise.all([
      withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' },
          deps,
        ),
      ),
      withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' },
          deps,
        ),
      ),
    ]);

    // Beide melden Erfolg (kein Fehler), aber genau einer hat tatsaechlich geaendert.
    const changedCount = both.filter(
      (r) => typeof r === 'object' && r !== null && 'changed' in r && r.changed === true,
    ).length;
    expect(changedCount).toBe(1);

    const status = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status;
    });
    expect(status).toBe('delivered');

    const events = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.delivered'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(events).toBe(1);
  });
});
