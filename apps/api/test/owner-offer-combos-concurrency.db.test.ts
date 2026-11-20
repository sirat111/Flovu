// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen die gehaltene Transaktion des
// Tests und die Anfrage der Route wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createComboOffer, updateComboOffer } from '@fluvo/core';
import type { LightMyRequestResponse } from 'fastify';
import { withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { CreateComboOfferBodySchema, CreateOfferResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { gate, raceSameKey } from './helpers/key-race.js';
import { pizzaEveningBody, seedOfferFixture, type OfferFixture } from './helpers/offer-fixture.js';

// Derselbe Idempotenz-Schluessel im selben Augenblick in zwei Kombi-Anfragen (ADR 0065, Nachtrag 2026-11-19): Die
// spaetere trifft beim Schreiben des Ereignisses auf die fruehere. Die Route meldet das wie bei den Tagespreisen als
// wiederholbaren Konflikt (409 `request_in_progress` mit `Retry-After`), nie als Serverfehler; die Wiederholung
// bekommt danach die Antwort der ersten. Die Reihenfolge erzwingt `raceSameKey` ohne feste Wartezeit. Erfundene
// Testdaten.

const DEPS = { now: () => new Date(), newId: () => randomUUID() };

describe('the same key in two combo requests at once', () => {
  let migrator: DbClient;
  let app: ReturnType<typeof buildApp>;
  let f: OfferFixture;
  let g: OfferFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedOfferFixture(migrator, 'Kombi gleichzeitig');
    g = await seedOfferFixture(migrator, 'Kombi gleichzeitig Nachbar');
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  function race<T>(first: (tx: Tx) => Promise<T>, second: () => Promise<LightMyRequestResponse>) {
    return raceSameKey(migrator, f.tenantId, first, second);
  }

  function postCombo(url: string, body: object) {
    return app.inject({ method: 'POST', url, headers: { cookie: f.owner.cookie }, payload: body });
  }

  async function comboCount(shop: OfferFixture = f): Promise<number> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ n: number }>(
        `select count(*)::int as n from offers where kind = 'combo'`,
      );
      return res.rows[0]?.n ?? -1;
    });
  }

  it('creating: the later request is 409 request_in_progress with Retry-After, its repeat gets the first combo', async () => {
    const body = pizzaEveningBody(f, { name: 'Gleichzeitig Kombi (erfunden)' });
    const input = CreateComboOfferBodySchema.parse(body);
    const before = await comboCount();
    const { first, response } = await race(
      (tx) => createComboOffer(tx, { ...input, role: 'owner', actor: f.owner.actor }, DEPS),
      () => postCombo('/api/offers/combos', body),
    );
    if (!first.ok) throw new Error(`test: first creation failed (${first.error})`);
    expect(response.statusCode).toBe(409);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
    expect(await comboCount()).toBe(before + 1);

    const repeat = await postCombo('/api/offers/combos', body);
    expect(repeat.statusCode).toBe(201);
    expect(CreateOfferResponseSchema.parse(repeat.json()).offerId).toBe(first.offerId);
    expect(await comboCount()).toBe(before + 1);
  });

  it('changing: the later request with the same key is 409 request_in_progress with Retry-After', async () => {
    const created = async () => {
      const res = await postCombo('/api/offers/combos', pizzaEveningBody(f));
      return CreateOfferResponseSchema.parse(res.json()).offerId;
    };
    const one = await created();
    const other = await created();
    const key = `combo-update-${randomUUID()}`;
    const { first, response } = await race(
      (tx) =>
        updateComboOffer(
          tx,
          {
            role: 'owner',
            actor: f.owner.actor,
            offer_id: one,
            price_cents: 2400,
            idempotency_key: key,
          },
          DEPS,
        ),
      () => postCombo(`/api/offers/combos/${other}`, { price_cents: 2300, idempotency_key: key }),
    );
    expect(first).toEqual({ ok: true, changed: true });
    expect(response.statusCode).toBe(409);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
    const prices = await runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ id: string; price_cents: number }>(
        `select id, price_cents from offers where id = any($1::uuid[])`,
        [[one, other]],
      );
      return Object.fromEntries(res.rows.map((r) => [r.id, r.price_cents]));
    });
    expect(prices).toEqual({ [one]: 2400, [other]: 2800 });
  });

  it('two restaurants with the same key at the same moment: two combos, neither waits for the other', async () => {
    const key = `combo-${randomUUID()}`;
    const bodyF = pizzaEveningBody(f, { idempotency_key: key });
    const bodyG = pizzaEveningBody(g, { idempotency_key: key });
    const beforeF = await comboCount(f);
    const beforeG = await comboCount(g);
    const holding = gate();
    const release = gate();
    // Das erste Restaurant haelt seine Transaktion mit dem Schluessel offen; das zweite kommt trotzdem ganz durch.
    const running = withTenant(f.tenantId, async (tx) => {
      const result = await createComboOffer(
        tx,
        { ...CreateComboOfferBodySchema.parse(bodyF), role: 'owner', actor: f.owner.actor },
        DEPS,
      );
      holding.open();
      await release.wait;
      return result;
    });
    await Promise.race([holding.wait, running.then(() => undefined)]);
    let neighbour: LightMyRequestResponse;
    try {
      neighbour = await app.inject({
        method: 'POST',
        url: '/api/offers/combos',
        headers: { cookie: g.owner.cookie },
        payload: bodyG,
      });
    } finally {
      release.open();
    }
    const first = await running;
    if (!first.ok) throw new Error(`test: first creation failed (${first.error})`);
    expect(neighbour.statusCode).toBe(201);
    expect(CreateOfferResponseSchema.parse(neighbour.json()).offerId).not.toBe(first.offerId);
    expect(await comboCount(f)).toBe(beforeF + 1);
    expect(await comboCount(g)).toBe(beforeG + 1);

    // Auch ueber die Route zugleich: keiner der beiden ist ein Konflikt.
    const shared = `combo-${randomUUID()}`;
    const both = await Promise.all([
      postCombo('/api/offers/combos', pizzaEveningBody(f, { idempotency_key: shared })),
      app.inject({
        method: 'POST',
        url: '/api/offers/combos',
        headers: { cookie: g.owner.cookie },
        payload: pizzaEveningBody(g, { idempotency_key: shared }),
      }),
    ]);
    expect(both.map((res) => res.statusCode)).toEqual([201, 201]);
  });
});
