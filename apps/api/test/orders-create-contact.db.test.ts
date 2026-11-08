import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { CreateOrderResultSchema, InvalidInputResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  countOrders,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// `POST /orders` mit Kundenangaben: Rand-Leerraum an Name, Rufnummer und Notiz wird abgeschnitten
// gespeichert; nur Leerraum ist keine Angabe und ergibt 400 mit dem Feldpfad (nie dem Wert), ohne dass
// eine Bestellung entsteht. Gelesen wird als Laufzeitrolle `fluvo_app` unter gesetztem Tenant (RLS).
// Erfundene Testdaten.

describe('POST /orders — Kundenangaben', () => {
  let migrator: DbClient;
  let appClient: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    appClient = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(appClient);
    await closeQuietly(migrator);
  });

  async function itemFor(tenantId: string): Promise<{ itemId: string; variantId: string }> {
    const tree = await seedMenuTree(migrator, tenantId);
    return seedOrderableItem(migrator, tenantId, tree.categoryId);
  }

  it('speichert Name, Rufnummer und Notiz ohne Rand-Leerraum', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'pickup',
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: '  Testkunde Rand (erfunden)  ',
          contact_phone: ' +49 30 23125 121 ',
          note: '\nKlingel defekt (erfunden)\n',
        },
      });
      expect(res.statusCode).toBe(201);
      const result = CreateOrderResultSchema.parse(res.json());
      if (!result.ok) throw new Error('test setup: Bestellung nicht angelegt');
      const orderId = result.order_id;

      const rows = await runAsTenant(appClient, session.tenantId, async () => {
        const r = await appClient.query<{
          contact_name: string | null;
          contact_phone: string | null;
          note: string | null;
        }>(
          `select contact_name, contact_phone, note from order_customer_details where order_id = $1`,
          [orderId],
        );
        return r.rows;
      });
      expect(rows).toEqual([
        {
          contact_name: 'Testkunde Rand (erfunden)',
          contact_phone: '+49 30 23125 121',
          note: 'Klingel defekt (erfunden)',
        },
      ]);
    } finally {
      await app.close();
    }
  });

  for (const field of ['contact_name', 'contact_phone', 'note'] as const) {
    it(`lehnt ${field} aus reinem Leerraum mit 400 und Feldpfad ab, ohne anzulegen`, async () => {
      const session = await seedSignedInSession(migrator, { role: 'annahme' });
      const { itemId, variantId } = await itemFor(session.tenantId);
      const app = buildApp();
      try {
        const before = await countOrders(migrator, session.tenantId);
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: session.cookie },
          payload: {
            order_type: 'pickup',
            idempotency_key: `api-${randomUUID()}`,
            items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
            [field]: '   ',
          },
        });
        expect(res.statusCode).toBe(400);
        const parsed = InvalidInputResponseSchema.parse(res.json());
        expect(parsed.issues?.map((issue) => issue.path)).toContain(field);
        expect(await countOrders(migrator, session.tenantId)).toBe(before);
      } finally {
        await app.close();
      }
    });
  }

  // Ein Nullbyte kann die Datenbank nicht speichern; es muss am Eingang scheitern, nicht als 500.
  for (const field of ['contact_name', 'contact_phone', 'note'] as const) {
    it(`lehnt ein Nullbyte in ${field} mit 400 und Feldpfad ab, ohne anzulegen`, async () => {
      const session = await seedSignedInSession(migrator, { role: 'annahme' });
      const { itemId, variantId } = await itemFor(session.tenantId);
      const app = buildApp();
      try {
        const before = await countOrders(migrator, session.tenantId);
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: session.cookie },
          payload: {
            order_type: 'pickup',
            idempotency_key: `api-${randomUUID()}`,
            items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
            [field]: 'Hof\u0000links',
          },
        });
        expect(res.statusCode).toBe(400);
        const parsed = InvalidInputResponseSchema.parse(res.json());
        expect(parsed.issues?.map((issue) => issue.path)).toContain(field);
        expect(await countOrders(migrator, session.tenantId)).toBe(before);
      } finally {
        await app.close();
      }
    });
  }

  it('lehnt ein Nullbyte in einer Positionsnotiz mit 400 und Feldpfad ab, ohne anzulegen', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const app = buildApp();
    try {
      const before = await countOrders(migrator, session.tenantId);
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'pickup',
          idempotency_key: `api-${randomUUID()}`,
          items: [
            { item_id: itemId, variant_id: variantId, quantity: 1 },
            { item_id: itemId, variant_id: variantId, quantity: 1, note: 'scharf\u0000' },
          ],
        },
      });
      expect(res.statusCode).toBe(400);
      const parsed = InvalidInputResponseSchema.parse(res.json());
      expect(parsed.issues).toContainEqual({ path: 'items.1.note', code: 'invalid_format' });
      expect(await countOrders(migrator, session.tenantId)).toBe(before);
    } finally {
      await app.close();
    }
  });
});
