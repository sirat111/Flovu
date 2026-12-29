// Pool-Groesse VOR dem ersten `withTenant` setzen, das den Pool erst beim ersten Gebrauch anlegt: Sonst liefen die
// Transaktionen nacheinander und die Sperre (Restaurant, Geschaeftstag) wuerde nie belastet. Drei, weil ein Rennen hier
// Oeffnen, Anlegen und Abschliessen zugleich faehrt.
process.env['FLOVU_PG_POOL_MAX'] = '3';

import {
  cancelOrder,
  closeBusinessDay,
  closingLockKey,
  createOrder,
  reopenBusinessDay,
} from '@fluvo/core';
import { pgError, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { barrieredTx, makeBarrier, type Barrier } from './helpers/barrier.js';
import { fixedDeps } from './helpers/clock.js';

// Rennen um einen wieder geoeffneten Tag (ADR 0082 Punkt 7): Das Oeffnen nimmt denselben exklusiven Advisory-Lock je
// Restaurant und Geschaeftstag wie der Abschluss und wartet dabei auf keine Bestellzeile. Echte, nebenlaeufige
// Transaktionen auf getrennten Verbindungen. Was am Ende gelten muss, gleich in welcher Reihenfolge sie durchkamen:
//
//  - zweimal dasselbe Oeffnen: genau eine Zeile, ein Ereignis;
//  - nie eine Bestellung, die angelegt wurde, waehrend der Tag zu war, und nie ein Storno aus einem Endzustand in einem
//    geschlossenen Tag;
//  - keine Verklemmung (SQLSTATE 40P01): Jeder Befehl kommt mit einem Ergebnis zurueck.
//
// Gewartet wird nie eine feste Zeit, sondern auf das, was die Datenbank in `pg_locks` meldet.

const DAY = '2026-11-07';
const NOW = new Date('2026-11-07T19:00:00.000Z'); // Sa 20:00 Europe/Berlin
const deps = fixedDeps(NOW);
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000e01';
const OWNER = `user:${OWNER_UUID}`;
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000e02';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

// Ein Befehl, der mit einer Ausnahme statt mit einem Ergebnis endet (etwa 40P01), macht den Test rot und nennt seinen
// SQLSTATE, sonst die Meldung.
function noneThrew(settled: readonly PromiseSettledResult<unknown>[]): void {
  const thrown = settled.flatMap((s) => {
    if (s.status === 'fulfilled') return [];
    const reason: unknown = s.reason;
    return [pgError(reason).code ?? (reason instanceof Error ? reason.message : String(reason))];
  });
  expect(thrown, 'commands that threw').toEqual([]);
}

function valueOf<T>(settled: PromiseSettledResult<T>): T {
  if (settled.status === 'rejected') throw new Error('test: command threw, see noneThrew');
  return settled.value;
}

// Ein Versprechen, das der Test von aussen einloest.
function signal(): { readonly done: Promise<void>; readonly fire: () => void } {
  let fire!: () => void;
  const done = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { done, fire };
}

describe('reopening a business day against concurrent commands', () => {
  let migrator: DbClient;
  // Zweite Eigentuemer-Verbindung nur zum Beobachten, waehrend `migrator` eine Transaktion offen haelt.
  let observer: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    observer = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(observer);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Rennen ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, itemId, variantId };
  }

  // Scheitert ein Befehl, bevor er an der Schranke ist, gibt er sie trotzdem frei: Sonst hielten die anderen ihre
  // Verbindung bis zur Frist des Tests, und die folgenden Tests faenden den Pool erschoepft.
  const inTx = <T>(f: Fixture, barrier: Barrier | undefined, run: (tx: Tx) => Promise<T>) =>
    withTenant(f.tenantId, async (tx) => {
      if (barrier === undefined) return run(tx);
      let arrived = false;
      const mine: Barrier = {
        arrive: () => {
          arrived = true;
          return barrier.arrive();
        },
      };
      try {
        return await run(barrieredTx(tx, mine));
      } finally {
        // Nur zum Freigeben der anderen; die Schranke selbst scheitert nie.
        if (!arrived) void barrier.arrive();
      }
    });

  const close = (f: Fixture, barrier?: Barrier) =>
    inTx(f, barrier, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );

  const reopenIn = (tx: Tx, closingId: string) =>
    reopenBusinessDay(
      tx,
      {
        closing_id: closingId,
        reason: 'closed_by_mistake',
        role: 'owner',
        actor: OWNER,
        reopened_by: OWNER_UUID,
      },
      deps,
    );

  const reopen = (f: Fixture, closingId: string, barrier?: Barrier) =>
    inTx(f, barrier, (tx) => reopenIn(tx, closingId));

  const create = (f: Fixture, barrier?: Barrier) =>
    inTx(f, barrier, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `reopen-race-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
        },
        deps,
      ),
    );

  const cancelEnded = (f: Fixture, orderId: string, barrier?: Barrier) =>
    inTx(f, barrier, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'owner', actor: OWNER, reason: 'reklamation' },
        deps,
      ),
    );

  async function closedDay(f: Fixture): Promise<string> {
    const result = await close(f);
    if (!result.ok || !result.changed) throw new Error('test setup: day was not closed');
    return result.closing_id;
  }

  async function seedDelivered(f: Fixture): Promise<string> {
    const orderId = randomUUID();
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'delivered', $4::date, 'manual', 795, 795)`,
        [orderId, f.tenantId, orderId.slice(0, 8), DAY],
      );
    });
    return orderId;
  }

  async function countOf(f: Fixture, query: string): Promise<number> {
    return runAsTenant(observer, f.tenantId, async () => {
      const res = await observer.query<{ n: string }>(query, [DAY]);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  const reopeningRows = (f: Fixture) =>
    countOf(
      f,
      `select count(*)::text as n from business_day_reopenings r
         join business_day_closings c on c.id = r.closing_id and c.tenant_id = r.tenant_id
        where c.business_date = $1::date`,
    );
  const reopenedEvents = (f: Fixture) =>
    countOf(
      f,
      `select count(*)::text as n from order_events
        where type = 'business_day.reopened' and payload->>'business_date' = $1`,
    );
  const closingRows = (f: Fixture) =>
    countOf(
      f,
      `select count(*)::text as n from business_day_closings where business_date = $1::date`,
    );
  const ordersInDay = (f: Fixture) =>
    countOf(f, `select count(*)::text as n from orders where business_date = $1::date`);

  // „Zu“: ein Abschluss des Tages ohne Oeffnung, unmittelbar aus den Tabellen gelesen.
  async function dayIsClosed(f: Fixture): Promise<boolean> {
    const unopened = await countOf(
      f,
      `select count(*)::text as n from business_day_closings c
        where c.business_date = $1::date
          and not exists (
            select 1 from business_day_reopenings r
             where r.tenant_id = c.tenant_id and r.closing_id = c.id
          )`,
    );
    return unopened > 0;
  }

  async function statusOf(f: Fixture, orderId: string): Promise<string> {
    return runAsTenant(observer, f.tenantId, async () => {
      const res = await observer.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status ?? 'missing';
    });
  }

  // Wartet eine Sitzung auf die Sperre des Tages? Der 64-Bit-Schluessel steht in `pg_locks` in zwei Haelften. Endet auch,
  // wenn der Befehl ohne zu warten schon fertig ist. Eine eigene Zeitgrenze gibt es nicht, es gilt die des Tests.
  async function untilSomeoneWaitsForTheDay(f: Fixture, settled: () => boolean): Promise<void> {
    const key = closingLockKey(f.tenantId, DAY);
    for (;;) {
      if (settled()) return;
      const res = await observer.query(
        `select 1 from pg_locks
          where locktype = 'advisory' and not granted
            and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)`,
        [key],
      );
      if (res.rows.length > 0) return;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  // Das Oeffnen ist geschrieben, aber noch nicht festgeschrieben, und haelt die Sperre des Tages, bis `release` kommt.
  // Scheitert es vorher, endet das Warten mit seinem Fehler statt erst an der Frist des Tests.
  async function reopeningHeldOpen(f: Fixture, closingId: string) {
    const held = signal();
    const written = signal();
    const reopening = withTenant(f.tenantId, async (tx) => {
      const result = await reopenIn(tx, closingId);
      written.fire();
      await held.done;
      return result;
    });
    await Promise.race([written.done, reopening.then(() => undefined)]);
    return { reopening, release: held.fire };
  }

  it('two reopenings of the same closing at once: one row, one event, both name the same reopening', async () => {
    const f = await seedFixture('Doppeltipp');
    const closingId = await closedDay(f);
    const barrier = makeBarrier(2);

    const [a, b] = await Promise.allSettled([
      reopen(f, closingId, barrier),
      reopen(f, closingId, barrier),
    ]);
    noneThrew([a, b]);
    const first = valueOf(a);
    const second = valueOf(b);

    expect(first).toMatchObject({ ok: true, closing_id: closingId });
    expect(second).toMatchObject({ ok: true, closing_id: closingId });
    if (!first.ok || !second.ok) return;
    expect([first.changed, second.changed].sort()).toEqual([false, true]);
    expect(second.reopening_id).toBe(first.reopening_id);
    expect(await reopeningRows(f)).toBe(1);
    expect(await reopenedEvents(f)).toBe(1);
    expect(await dayIsClosed(f)).toBe(false);
  });

  it('reopening against closing again: serialized, the results agree with what is stored', async () => {
    const f = await seedFixture('Gegen Abschluss');
    const closingId = await closedDay(f);
    const barrier = makeBarrier(2);

    const [a, b] = await Promise.allSettled([reopen(f, closingId, barrier), close(f, barrier)]);
    noneThrew([a, b]);
    const reopened = valueOf(a);
    const closedAgain = valueOf(b);

    expect(reopened).toMatchObject({ ok: true, closing_id: closingId, changed: true });
    expect(closedAgain).toMatchObject({ ok: true });
    if (!closedAgain.ok) return;
    if (closedAgain.changed) {
      // Erst geoeffnet, dann neu abgeschlossen: zwei Abschluesse, der zweite ist zu.
      expect(closedAgain.closing_id).not.toBe(closingId);
      expect(await closingRows(f)).toBe(2);
      expect(await dayIsClosed(f)).toBe(true);
    } else {
      // Der Abschluss kam, als der Tag noch zu war, und meldete den bestehenden; danach wurde geoeffnet.
      expect(closedAgain.closing_id).toBe(closingId);
      expect(await closingRows(f)).toBe(1);
      expect(await dayIsClosed(f)).toBe(false);
    }
    expect(await reopeningRows(f)).toBe(1);
  });

  it('reopening against cancelling an ended order: never a cancellation in a closed day', async () => {
    const f = await seedFixture('Gegen Storno');
    const orderId = await seedDelivered(f);
    const closingId = await closedDay(f);
    const barrier = makeBarrier(2);

    const [a, b] = await Promise.allSettled([
      reopen(f, closingId, barrier),
      cancelEnded(f, orderId, barrier),
    ]);
    noneThrew([a, b]);
    const reopened = valueOf(a);
    const cancelled = valueOf(b);

    expect(reopened).toMatchObject({ ok: true, changed: true });
    const status = await statusOf(f, orderId);
    if (cancelled.ok) {
      expect(status).toBe('cancelled');
    } else {
      // Der Storno kam vor dem Oeffnen an die Sperre und sah den Tag zu.
      expect(cancelled).toEqual({ ok: false, error: 'day_closed' });
      expect(status).toBe('delivered');
    }
  });

  it('a cancellation that waits for a reopening still in progress goes through once it is committed', async () => {
    const f = await seedFixture('Storno wartet');
    const orderId = await seedDelivered(f);
    const closingId = await closedDay(f);
    const { reopening, release } = await reopeningHeldOpen(f, closingId);

    let settled = false;
    const cancelling = cancelEnded(f, orderId).finally(() => {
      settled = true;
    });
    await untilSomeoneWaitsForTheDay(f, () => settled);
    // Kaeme der Storno ohne die Sperre aus, waere er schon mit `day_closed` zurueck.
    expect(settled).toBe(false);
    release();

    const [a, b] = await Promise.allSettled([reopening, cancelling]);
    noneThrew([a, b]);
    expect(valueOf(a)).toMatchObject({ ok: true, changed: true });
    expect(valueOf(b)).toMatchObject({ ok: true, status: 'cancelled' });
    expect(await statusOf(f, orderId)).toBe('cancelled');
  });

  it('an order that waits for a reopening still in progress goes in once it is committed', async () => {
    const f = await seedFixture('Anlage wartet');
    const closingId = await closedDay(f);
    const { reopening, release } = await reopeningHeldOpen(f, closingId);

    let settled = false;
    const creating = create(f).finally(() => {
      settled = true;
    });
    await untilSomeoneWaitsForTheDay(f, () => settled);
    expect(settled).toBe(false);
    release();

    const [a, b] = await Promise.allSettled([reopening, creating]);
    noneThrew([a, b]);
    expect(valueOf(a)).toMatchObject({ ok: true, changed: true });
    expect(valueOf(b)).toMatchObject({ ok: true, status: 'received' });
    expect(await ordersInDay(f)).toBe(1);
  });

  it('reopening waits on no order row: it completes while an ended order of the day is locked', async () => {
    const f = await seedFixture('Keine Zeile');
    const orderId = await seedDelivered(f);
    const closingId = await closedDay(f);

    // Wie ein Storno, der seine Bestellzeile schon gesperrt hat und noch nicht an der Sperre des Tages steht. Wartete
    // das Oeffnen auf diese Zeile, kaeme es hier nie zurueck.
    const reopened = await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`select id from orders where id = $1 for update`, [orderId]);
      return reopen(f, closingId);
    });

    expect(reopened).toMatchObject({ ok: true, changed: true });
  });

  it.each([1, 2, 3, 4])(
    'reopening, creating and closing at once (round %i): no order in a closed day, no deadlock',
    async (round) => {
      const f = await seedFixture(`Dreifach ${round}`);
      const closingId = await closedDay(f);
      const barrier = makeBarrier(3);

      const [a, b, c] = await Promise.allSettled([
        reopen(f, closingId, barrier),
        create(f, barrier),
        close(f, barrier),
      ]);
      noneThrew([a, b, c]);
      const reopened = valueOf(a);
      const created = valueOf(b);
      const closedAgain = valueOf(c);

      expect(reopened).toMatchObject({ ok: true, changed: true });
      const closedAtEnd = await dayIsClosed(f);
      const orders = await ordersInDay(f);
      if (created.ok) {
        // Die Bestellung kam nach dem Oeffnen und haelt den Tag offen: Ein neuer Abschluss scheiterte an ihr oder kam
        // vor dem Oeffnen und meldete nur den alten.
        expect(closedAtEnd).toBe(false);
        expect(orders).toBe(1);
      } else {
        expect(created).toEqual({ ok: false, error: 'day_closed' });
        expect(orders).toBe(0);
      }
      if (closedAgain.ok) {
        if (closedAgain.changed) expect(closedAtEnd).toBe(true);
      } else {
        expect(closedAgain).toMatchObject({ ok: false, error: 'day_not_closable' });
        expect(created.ok).toBe(true);
      }
      // Nie beides: eine Bestellung und am Ende ein geschlossener Tag.
      expect(created.ok && closedAtEnd).toBe(false);
    },
  );
});
