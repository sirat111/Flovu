import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// Die Bestellrouten, die die Pfad-ID selbst pruefen, pruefen zuerst den Body: Ein Body mit fremdem Feld
// antwortet 400, auch wenn die ID ungueltig ist; erst ein gueltiger Body faellt bei ungueltiger ID auf 404.

const ROUTES: ReadonlyArray<{ readonly path: string; readonly body: Record<string, unknown> }> = [
  { path: 'acknowledge', body: {} },
  {
    path: 'delivery-address',
    body: {
      idempotency_key: 'path-id-address',
      street: 'Teststrasse (erfunden)',
      house_number: '1',
    },
  },
  { path: 'note', body: { idempotency_key: 'path-id-note', note: 'Notiz (erfunden)' } },
  { path: 'time', body: { idempotency_key: 'path-id-time', confirmed_minutes: 30 } },
  {
    path: 'amend',
    body: {
      idempotency_key: 'path-id-amend',
      items: [{ item_id: randomUUID(), variant_id: randomUUID(), quantity: 1 }],
    },
  },
];

describe('order routes check the body before the path id', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  for (const route of ROUTES) {
    it(`POST /orders/:id/${route.path}: a foreign body field wins over a malformed id`, async () => {
      const session = await seedSignedInSession(migrator, { role: 'annahme' });
      const app = buildApp();
      try {
        const rejected = await app.inject({
          method: 'POST',
          url: `/api/orders/not-a-uuid/${route.path}`,
          headers: { cookie: session.cookie },
          payload: { ...route.body, role: 'owner' },
        });
        expect(rejected.statusCode).toBe(400);
        expect(rejected.json()).toMatchObject({ error: 'invalid_input' });

        const malformed = await app.inject({
          method: 'POST',
          url: `/api/orders/not-a-uuid/${route.path}`,
          headers: { cookie: session.cookie },
          payload: route.body,
        });
        expect(malformed.statusCode).toBe(404);
        expect(malformed.json()).toEqual({ error: 'not_found' });
      } finally {
        await app.close();
      }
    });
  }
});
