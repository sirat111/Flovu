// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen drei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { archiveMenuItem, archiveOffer, updateOffer, type UpdateOfferResult } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { UpdateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { untilWaitingOnLock } from './helpers/lock-wait.js';
import {
  createdOffer,
  favouritesInput,
  OFFER_CHANGED_AT,
  offerOwner,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Eine Wiederholung von `updateOffer` mit demselben Schluessel, waehrend die erste noch laeuft und ein dritter Befehl
// das Angebot oder die Karte danach weiter aendert (ADR 0065 Punkt 2), gegen echtes PostgreSQL mit drei Verbindungen.
// Die Lage wird ohne feste Wartezeit erzwungen: Die erste Anfrage haelt ihre Sperren offen; der dritte Befehl wartet
// nachweislich an einer davon (`pg_locks`); die Wiederholung macht ihren ersten Blick in die Datenbank (der Schluessel
// ist noch frei) und wird danach angehalten, wie von einer langsamen Verbindung; erst dann schliessen die erste Anfrage
// und der dritte Befehl ab, und die Wiederholung laeuft weiter gegen den neuen Stand. Erfundene Daten.

const deps = fixedDeps(OFFER_CHANGED_AT);

interface Gate<T = void> {
  readonly wait: Promise<T>;
  readonly open: (value: T) => void;
}

function gate<T = void>(): Gate<T> {
  let open!: (value: T) => void;
  const wait = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function pidOf(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('Testaufbau: keine Verbindungs-ID');
  return Number(pid);
}

// Reicht die erste Abfrage durch und haelt die zweite an, bis `resume` offen ist; alles andere unveraendert.
function pausedAfterFirstStatement(tx: Tx, paused: Gate, resume: Gate): Tx {
  let statements = 0;
  return new Proxy(tx, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property !== 'execute' || typeof value !== 'function') return value;
      return async (...args: unknown[]): Promise<unknown> => {
        statements += 1;
        if (statements === 2) {
          paused.open();
          await resume.wait;
        }
        return Reflect.apply(value, target, args);
      };
    },
  });
}

type Patch = Omit<UpdateOfferInput, 'role' | 'actor' | 'offer_id' | 'idempotency_key'>;

describe('a repeat of a change while the first still runs and a third command follows it', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const withKey = (offerId: string, patch: Patch, key: string) => (tx: Tx) =>
    updateOffer(tx, { ...offerOwner, offer_id: offerId, ...patch, idempotency_key: key }, deps);

  const archive = (offerId: string) => (tx: Tx) =>
    archiveOffer(tx, { ...offerOwner, offer_id: offerId }, deps);

  const takeOff = (itemId: string) => (tx: Tx) =>
    archiveMenuItem(tx, { ...offerOwner, item_id: itemId }, deps);

  // Erste Anfrage bis zum Halten → dritter Befehl bis an die Sperre → Wiederholung bis nach ihrer ersten Abfrage →
  // erste Anfrage und dritter Befehl abschliessen → Wiederholung weiter.
  async function repeatAfterThird<C>(
    shop: OfferShop,
    first: (tx: Tx) => Promise<UpdateOfferResult>,
    third: (tx: Tx) => Promise<C>,
    repeat: (tx: Tx) => Promise<UpdateOfferResult>,
  ): Promise<{ first: UpdateOfferResult; third: C; repeat: UpdateOfferResult }> {
    const held = gate();
    const releaseFirst = gate();
    const running = withTenant(shop.tenantId, async (tx) => {
      const result = await first(tx);
      held.open();
      await releaseFirst.wait;
      return result;
    });
    await Promise.race([held.wait, running.then(() => undefined)]);

    const thirdPid = gate<number>();
    const thirdResult = withTenant(shop.tenantId, async (tx) => {
      thirdPid.open(await pidOf(tx));
      return third(tx);
    });
    thirdResult.catch(() => undefined);
    const paused = gate();
    const resume = gate();
    const repeating = withTenant(shop.tenantId, (tx) =>
      repeat(pausedAfterFirstStatement(tx, paused, resume)),
    );
    repeating.catch(() => undefined);
    try {
      await untilWaitingOnLock(migrator, await thirdPid.wait, 'der dritte Befehl');
      await Promise.race([paused.wait, repeating.then(() => undefined)]);
    } finally {
      releaseFirst.open();
    }
    const firstDone = await running;
    const thirdDone = await thirdResult;
    resume.open();
    return { first: firstDone, third: thirdDone, repeat: await repeating };
  }

  async function updatesUnder(shop: OfferShop, key: string): Promise<number> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ n: number }>(
        `select count(*)::int as n from order_events
          where type = 'menu_offer.updated' and idempotency_key = $1`,
        [key],
      );
      return res.rows[0]?.n ?? 0;
    });
  }

  async function seeded(): Promise<{ shop: OfferShop; offerId: string; patch: Patch }> {
    const shop = await seedOfferShop(migrator, 'Wiederholung');
    const offerId = await createdOffer(shop, favouritesInput(shop));
    return { shop, offerId, patch: { add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] } };
  }

  it('with the same input answers like the first although the offer was removed meanwhile', async () => {
    const { shop, offerId, patch } = await seeded();
    const key = `offer-update-${randomUUID()}`;
    const run = await repeatAfterThird(
      shop,
      withKey(offerId, patch, key),
      archive(offerId),
      withKey(offerId, patch, key),
    );
    expect(run.first).toEqual({ ok: true, changed: true });
    expect(run.third).toEqual({ ok: true, changed: true });
    expect(run.repeat).toEqual({ ok: true, changed: true });
    expect(await updatesUnder(shop, key)).toBe(1);
  });

  it('with the same input answers like the first although the added dish was taken off the menu meanwhile', async () => {
    const { shop, offerId, patch } = await seeded();
    const key = `offer-update-${randomUUID()}`;
    const run = await repeatAfterThird(
      shop,
      withKey(offerId, patch, key),
      takeOff(shop.funghi),
      withKey(offerId, patch, key),
    );
    expect(run.first).toEqual({ ok: true, changed: true });
    expect(run.third).toEqual({ ok: true, changed: true });
    expect(run.repeat).toEqual({ ok: true, changed: true });
    expect(await updatesUnder(shop, key)).toBe(1);
  });

  it('with another input under the same key is rejected as another command, not judged against today', async () => {
    const { shop, offerId, patch } = await seeded();
    const key = `offer-update-${randomUUID()}`;
    const run = await repeatAfterThird(
      shop,
      withKey(offerId, patch, key),
      archive(offerId),
      withKey(offerId, { add_items: [{ item_id: shop.margherita, size_id: shop.s32 }] }, key),
    );
    expect(run.first).toEqual({ ok: true, changed: true });
    expect(run.repeat).toEqual({ ok: false, error: 'idempotency_key_reused' });
    expect(await updatesUnder(shop, key)).toBe(1);
  });

  it('a fresh request under another key still finds the removed offer no more', async () => {
    const { shop, offerId, patch } = await seeded();
    const key = `offer-update-${randomUUID()}`;
    const fresh = `offer-update-${randomUUID()}`;
    const run = await repeatAfterThird(
      shop,
      withKey(offerId, patch, key),
      archive(offerId),
      withKey(offerId, patch, fresh),
    );
    expect(run.first).toEqual({ ok: true, changed: true });
    expect(run.repeat).toEqual({ ok: false, error: 'not_found' });
    expect(await updatesUnder(shop, fresh)).toBe(0);
  });
});
