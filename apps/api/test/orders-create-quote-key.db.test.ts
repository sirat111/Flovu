import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Der Schluessel `quote:<Angebots-ID>` gehoert der Anlage aus einem Angebot (ADR 0070): Ueber ihn findet eine
// Wiederholung die schon angelegte Bestellung. Die Annahme von Hand darf ihn nicht belegen, sonst saehe die Anlage aus
// dem Angebot eine fremde Bestellung als ihre an. `POST /api/orders` lehnt einen solchen Schluessel mit 400 ab und
// schreibt nichts; ein gewoehnlicher Schluessel legt an. Erfundene Daten.

describe('POST /api/orders — the quote key prefix is reserved', () => {
  let migrator: DbClient;
  let a: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Angebotsschluessel Route A', TUESDAY_NOON_BERLIN);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine Pizza zu 1200 Cent, zum Abholen.
  function pickup(idempotencyKey: string): Record<string, unknown> {
    return {
      order_type: 'pickup',
      idempotency_key: idempotencyKey,
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
    };
  }

  async function post(
    payload: Record<string, unknown>,
  ): Promise<{ readonly statusCode: number; readonly json: unknown }> {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: a.session.cookie },
        payload,
      });
      return { statusCode: res.statusCode, json: res.json() };
    } finally {
      await app.close();
    }
  }

  it.each([
    ['with a quote id', () => `quote:${randomUUID()}`],
    ['with anything after it', () => `quote:von-hand-${randomUUID()}`],
  ] as const)(
    'rejects a key starting with quote: %s with 400 and writes nothing',
    async (_label, key) => {
      const before = await writeState(migrator, a.tenantId);
      const res = await post(pickup(key()));
      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({ error: 'invalid_input' });
      expect(await writeState(migrator, a.tenantId)).toEqual(before);
    },
  );

  it.each([
    ['an ordinary key', () => `von-hand-${randomUUID()}`],
    ['a key that only contains quote: later', () => `von-hand-quote:${randomUUID()}`],
  ] as const)('creates the order with %s', async (_label, key) => {
    expect((await post(pickup(key()))).statusCode).toBe(201);
  });
});
