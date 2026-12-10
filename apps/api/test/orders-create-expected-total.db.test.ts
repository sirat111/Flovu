import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  clockAt,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// `POST /api/orders` ist die Annahme von Hand. Die erwartete Gesamtsumme gehoert zum Vorlesen am Telefon; wer von
// Hand annimmt, sieht die Summe auf dem Bildschirm. Der Body kennt das Feld nicht und lehnt es wie jedes Fremdfeld
// mit 400 ab — auch mit der richtigen Summe. Es wird nichts geschrieben.

const CONTACT_NAME = 'Erika Beispiel (erfunden)';
const CONTACT_PHONE = '+49 30 23125 207';
const STREET = 'Erfundene Gasse';

describe('POST /api/orders — the manual intake does not take an expected total', () => {
  let migrator: DbClient;
  let a: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Erwartet Route A', TUESDAY_NOON_BERLIN);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine Pizza zu 1200 Cent.
  function pickup(f: PreviewFixture): Record<string, unknown> {
    return {
      order_type: 'pickup',
      idempotency_key: `api-expected-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
    };
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → 2650.
  function delivery(f: PreviewFixture): Record<string, unknown> {
    return {
      order_type: 'delivery',
      idempotency_key: `api-expected-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      delivery_address: { street: STREET, house_number: '1', postal_code: PREVIEW_POSTAL.centre },
    };
  }

  async function post(
    cookie: string,
    payload: Record<string, unknown>,
  ): Promise<{ readonly statusCode: number; readonly json: unknown }> {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie },
        payload,
      });
      return { statusCode: res.statusCode, json: res.json() };
    } finally {
      await app.close();
    }
  }

  // Die Route nennt bei 400 nur Pfad und Code, nie den Schluessel selbst: Ein unbekannter Schluessel steht an der
  // Wurzel. Dass es genau dieses Feld ist, zeigt die Gegenprobe — derselbe Body ohne das Feld legt an.
  it.each([
    ['a pickup with its exact total', () => pickup(a), 1200],
    ['a pickup with another total', () => pickup(a), 999],
    ['a delivery with its exact total', () => delivery(a), 2650],
  ] as const)(
    'rejects %s with 400 for the unknown key alone and writes nothing',
    async (_label, body, expected) => {
      const without = body();
      const before = await writeState(migrator, a.tenantId);
      const res = await post(a.session.cookie, { ...without, expected_total_cents: expected });
      expect(res.statusCode).toBe(400);
      expect(res.json).toEqual({
        error: 'invalid_input',
        issues: [{ path: '', code: 'unrecognized_keys' }],
      });
      expect(await writeState(migrator, a.tenantId)).toEqual(before);

      expect((await post(a.session.cookie, without)).statusCode).toBe(201);
    },
  );
});
