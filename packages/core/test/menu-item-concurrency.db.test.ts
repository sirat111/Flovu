// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLUVO_PG_POOL_MAX'] = '4';

import { archiveMenuItem, setMenuItemAvailability, updateMenuItem } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Nebenlaeufigkeit (AP-018, Phase 4 Runde 2, BLOCKER): zwei gleichzeitige Aufrufe auf DENSELBEN
// Artikel duerfen das unveraenderliche Log nicht doppelt beschreiben. Der Fix sperrt die Artikelzeile
// am Anfang mit `select … for update`; die zweite Transaktion blockiert dort, bis die erste committet,
// und sieht dann den neuen Zustand → wirkungslos (`changed:false`, kein Ereignis).
//
// Deterministisch OHNE sleep: eine Barriere (ueber einen `tx`-Proxy) laesst beide Befehle ihre ERSTE
// Abfrage (die Sperr-Lese) GEMEINSAM abschicken — so ist das Rennen maximal, aber die Sperre
// serialisiert das Ergebnis. Rot heute (unbedingtes Lesen/Schreiben → zwei Ereignisse), gruen nach Fix.

type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const T1 = new Date('2026-10-06T10:00:00.000Z');
const T2 = new Date('2026-10-07T12:00:00.000Z');

interface Barrier {
  arrive(): Promise<void>;
}
function makeBarrier(parties: number): Barrier {
  let count = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  return {
    arrive() {
      count += 1;
      if (count >= parties) release();
      return gate;
    },
  };
}

// Haengt eine Barriere an die ERSTE `execute`-Abfrage des Befehls (die Sperr-Lese). Alle anderen
// Methoden/Aufrufe werden unveraendert durchgereicht.
function barrieredTx(tx: Tx, barrier: Barrier): Tx {
  let first = true;
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return async (...args: unknown[]) => {
          if (first) {
            first = false;
            await barrier.arrive();
          }
          // execute hat mehrere Overloads; die Argumente werden unveraendert durchgereicht.
          // @ts-expect-error — Spread auf die Overload-Signatur ist fuer den Proxy nicht ausdrueckbar.
          return target.execute(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('menu commands are safe under concurrency (row lock, exactly one event)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function countEvents(type: string, itemId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = $1 and payload->>'item_id' = $2`,
        [type, itemId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  // Archiv- und Verfuegbarkeits-Test belegen das GESAMTERGEBNIS unter Nebenlaeufigkeit (genau ein
  // Ereignis, genau ein changed:true). Dass die Serialisierung wirklich die Zeilensperre ist (und
  // nicht Zufall der Ausfuehrungsreihenfolge), beweist der Preis-Test weiter unten: der Verlierer
  // sieht den COMMITteten Wert des Gewinners (korrekte from/to-Kette), was nur mit `for update` gilt.
  it('two concurrent archives write exactly one event; first timestamp kept', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId);
    await seedVariant(migrator, tenant.id, itemId);
    const barrier = makeBarrier(2);

    const [r1, r2] = await Promise.all([
      withTenant<GuardResult>(tenant.id, (tx) =>
        archiveMenuItem(
          barrieredTx(tx, barrier),
          { item_id: itemId, role: 'owner', actor: OWNER },
          { now: () => T1 },
        ),
      ),
      withTenant<GuardResult>(tenant.id, (tx) =>
        archiveMenuItem(
          barrieredTx(tx, barrier),
          { item_id: itemId, role: 'owner', actor: OWNER },
          { now: () => T2 },
        ),
      ),
    ]);

    const changed = [r1, r2].filter((r) => r.ok && r.changed);
    expect(changed).toHaveLength(1);
    expect(await countEvents('menu_item.archived', itemId)).toBe(1);

    const archivedAt = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ archived_at: Date }>(
        `select archived_at from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0]?.archived_at ?? null;
    });
    if (archivedAt === null) throw new Error('archived_at not set (erfunden)');
    // Der Gewinner (changed:true) bestimmt den Zeitstempel; der andere ueberschreibt ihn NICHT.
    const winnerTime = r1.ok && r1.changed ? T1 : T2;
    expect(new Date(archivedAt).getTime()).toBe(winnerTime.getTime());
  });

  it('two concurrent availability changes to the same value write exactly one event', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId, { available: true });
    await seedVariant(migrator, tenant.id, itemId);
    const barrier = makeBarrier(2);

    const [r1, r2] = await Promise.all([
      withTenant<GuardResult>(tenant.id, (tx) =>
        setMenuItemAvailability(
          barrieredTx(tx, barrier),
          { item_id: itemId, available: false, role: 'annahme', actor: OWNER },
          { now: () => T1 },
        ),
      ),
      withTenant<GuardResult>(tenant.id, (tx) =>
        setMenuItemAvailability(
          barrieredTx(tx, barrier),
          { item_id: itemId, available: false, role: 'annahme', actor: OWNER },
          { now: () => T2 },
        ),
      ),
    ]);

    expect([r1, r2].filter((r) => r.ok && r.changed)).toHaveLength(1);
    expect(await countEvents('menu_item.availability_changed', itemId)).toBe(1);
  });

  it('two concurrent price changes form a correct from/to chain (two events)', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId);
    const variantId = await seedVariant(migrator, tenant.id, itemId, { priceCents: 790 });
    const barrier = makeBarrier(2);

    await Promise.all([
      withTenant<GuardResult>(tenant.id, (tx) =>
        updateMenuItem(
          barrieredTx(tx, barrier),
          {
            role: 'owner',
            actor: OWNER,
            item_id: itemId,
            variant_prices: [{ variant_id: variantId, price_cents: 800 }],
          },
          { now: () => T1 },
        ),
      ),
      withTenant<GuardResult>(tenant.id, (tx) =>
        updateMenuItem(
          barrieredTx(tx, barrier),
          {
            role: 'owner',
            actor: OWNER,
            item_id: itemId,
            variant_prices: [{ variant_id: variantId, price_cents: 900 }],
          },
          { now: () => T2 },
        ),
      ),
    ]);

    const events = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ from: number; to: number }>(
        `select (payload->>'from')::int as from, (payload->>'to')::int as to
           from order_events where type = 'menu_item.price_changed' and payload->>'item_id' = $1
          order by occurred_at, id`,
        [itemId],
      );
      return res.rows.map((r) => ({ from: Number(r.from), to: Number(r.to) }));
    });
    const finalPrice = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ price_cents: string }>(
        `select price_cents from menu_item_variants where id = $1`,
        [variantId],
      );
      return Number(res.rows[0]?.price_cents ?? '-1');
    });

    expect(events).toHaveLength(2);
    // Genau ein Ereignis startet bei 790; sein `to` ist das `from` des anderen; keine Null-Aenderung.
    const firsts = events.filter((e) => e.from === 790);
    expect(firsts).toHaveLength(1);
    const mid = firsts[0]!.to;
    const second = events.find((e) => e.from === mid && e.to !== mid);
    expect(second).toBeDefined();
    expect(new Set([mid, second!.to])).toEqual(new Set([800, 900]));
    expect(finalPrice).toBe(second!.to);
    for (const e of events) expect(e.from).not.toBe(e.to);
  });

  it('two concurrent allergen changes to the same set write exactly one event', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId, { allergens: [] });
    await seedVariant(migrator, tenant.id, itemId);
    const barrier = makeBarrier(2);

    const [r1, r2] = await Promise.all([
      withTenant<GuardResult>(tenant.id, (tx) =>
        updateMenuItem(
          barrieredTx(tx, barrier),
          { role: 'owner', actor: OWNER, item_id: itemId, allergens: ['gluten'] },
          { now: () => T1 },
        ),
      ),
      withTenant<GuardResult>(tenant.id, (tx) =>
        updateMenuItem(
          barrieredTx(tx, barrier),
          { role: 'owner', actor: OWNER, item_id: itemId, allergens: ['gluten'] },
          { now: () => T2 },
        ),
      ),
    ]);

    expect([r1, r2].filter((r) => r.ok && r.changed)).toHaveLength(1);
    expect(await countEvents('menu_item.allergens_changed', itemId)).toBe(1);
  });
});
