import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Die vorgelesene Zeit (`quoted_minutes`, ADR 0070) entsteht nur aus einem Angebot, das die Telefon-KI vorgelesen hat.
// `POST /api/orders` ist die Annahme von Hand: Sie liest nichts vor, ihr Body kennt das Feld nicht und lehnt es wie
// jedes Fremdfeld mit 400 ab; es wird nichts geschrieben. Eine von Hand angelegte Bestellung traegt nie eine
// vorgelesene Zeit. Erfundene Daten.

describe('POST /api/orders — the manual intake never sets the minutes read out', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedPreviewFixture(migrator, 'Vorgelesene Minuten Route A', TUESDAY_NOON_BERLIN);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Eine Pizza zu 1200 Cent, zum Abholen.
  function pickup(): Record<string, unknown> {
    return {
      order_type: 'pickup',
      idempotency_key: `api-minuten-${randomUUID()}`,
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

  it('rejects quoted_minutes with 400 for the unknown key alone and writes nothing', async () => {
    const before = await writeState(migrator, a.tenantId);
    const res = await post({ ...pickup(), quoted_minutes: 20 });
    expect(res.statusCode).toBe(400);
    expect(res.json).toEqual({
      error: 'invalid_input',
      issues: [{ path: '', code: 'unrecognized_keys' }],
    });
    expect(await writeState(migrator, a.tenantId)).toEqual(before);
  });

  it('an order taken by hand carries no minutes read out', async () => {
    const res = await post(pickup());
    expect(res.statusCode).toBe(201);
    const body = res.json;
    const orderId =
      typeof body === 'object' && body !== null && 'order_id' in body ? body.order_id : undefined;
    if (typeof orderId !== 'string') throw new Error('response without order_id');

    const quoted = await runAsTenant(reader, a.tenantId, async () => {
      const rows = await reader.query<{ quoted_minutes: number | null }>(
        'select quoted_minutes from orders where id = $1',
        [orderId],
      );
      return rows.rows;
    });
    expect(quoted).toEqual([{ quoted_minutes: null }]);
  });
});
