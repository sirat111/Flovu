// Pool-Größe ≥ 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt. Mit nur einer
// Verbindung wuerden die beiden withTenant-Transaktionen seriell laufen und das `select … for update`
// NIE belasten (der Test waere gruen, ohne die Sperre zu pruefen). Interne, nicht
// exportierte Stellschraube; jede db.test-Datei laeuft in einem eigenen Worker-Prozess.
// ACHTUNG ESM: Die `import`-Zeilen unten werden VOR dieser Zuweisung ausgefuehrt (Hoisting). Dass
// die Zuweisung trotzdem greift, liegt allein daran, dass @fluvo/db den Pool LAZY beim ersten
// withTenant baut und die Env erst dort liest (pool.ts) — nicht an der Zeilenposition. Baut ein
// importiertes Modul den Pool kuenftig schon zur Importzeit, laeuft dieser Test still mit Pool 1.
process.env['FLOVU_PG_POOL_MAX'] = '2';

import { advanceOrder } from '@fluvo/core';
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

// Nebenlaeufigkeit: Zwei gleichzeitige advanceOrder auf DIESELBE
// Bestellung mit demselben Ziel duerfen GENAU ein Ereignis erzeugen und einen konsistenten Endzustand
// hinterlassen (SELECT … FOR UPDATE auf die Bestellzeile, dann bedingtes UPDATE). Genau einer gewinnt
// (`changed:true`), der andere ist wirkungslos (`changed:false`) — kein zweites order.delivered.
//
// HINWEIS: Nebenlaeufigkeit ist zeitabhaengig; dieser Test nutzt zwei parallele `withTenant`-
// Transaktionen (Muster event-seq.db.test.ts). Flackert er, bitte als Luecke melden statt die
// Erwartung aufzuweichen.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000050';

describe('advanceOrder under concurrency — exactly one event wins', () => {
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

  function makeReceivedOrder(): Promise<string> {
    return createReceivedOrder(
      {
        tenantId: tenant.id,
        itemId: itemId,
        variantId: variantId,
        actor: STAFF,
        keyPrefix: 'conc',
      },
      deps,
    );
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
