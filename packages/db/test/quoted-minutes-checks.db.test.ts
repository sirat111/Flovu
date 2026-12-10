import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Die vorgelesene Zeit (ADR 0070): Das Angebot haelt die zugesagten Minuten (`order_quotes.promised_minutes`), die
// Bestellung aus dem Angebot dieselben als `orders.quoted_minutes`. Beide sind leer, wenn nichts zugesagt wurde, und nie
// null oder negativ. Die Laufzeitrolle `fluvo_app` schreibt sie nur beim Anlegen; geaendert wird die Zeit einer
// Bestellung ueber `confirmed_minutes`, nie ueber die vorgelesene. Erfundene Daten.

const CREATED_AT = '2026-10-06T10:00:00.000Z';
const EXPIRES_AT = '2026-10-06T10:10:00.000Z';

const DRAFT = {
  order_type: 'pickup',
  items: [
    {
      item_id: '11111111-1111-4111-8111-111111111111',
      variant_id: '22222222-2222-4222-8222-222222222222',
      quantity: 1,
    },
  ],
};

describe('quoted and promised minutes at the bottom of the database (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;

  async function insertOrder(tenantId: string, quotedMinutes: number | null): Promise<string> {
    const id = randomUUID();
    await runAsTenant(app, tenantId, async () => {
      await app.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision, business_date, channel,
            subtotal_cents, total_cents, quoted_minutes)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'voice', 1200, 1200, $4)`,
        [id, tenantId, `minuten-${id}`, quotedMinutes],
      );
    });
    return id;
  }

  async function insertQuote(tenantId: string, promisedMinutes: number | null): Promise<string> {
    const id = randomUUID();
    await runAsTenant(app, tenantId, async () => {
      await app.query(
        `insert into order_quotes
           (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at, promised_minutes)
         values ($1, $2, $3, $4::jsonb, 1200, $5, $6, $7)`,
        [
          tenantId,
          id,
          randomUUID(),
          JSON.stringify(DRAFT),
          CREATED_AT,
          EXPIRES_AT,
          promisedMinutes,
        ],
      );
    });
    return id;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Minuten A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Minuten B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  describe('orders.quoted_minutes', () => {
    it('is an optional integer column', async () => {
      const res = await migrator.query<{ data_type: string; is_nullable: string }>(
        `select data_type, is_nullable from information_schema.columns
          where table_schema = 'public' and table_name = 'orders' and column_name = 'quoted_minutes'`,
      );
      expect(res.rows).toEqual([{ data_type: 'integer', is_nullable: 'YES' }]);
    });

    it('is empty for an order written without it', async () => {
      const orderId = await seedOrder(migrator, a.id, randomUUID());
      const value = await runAsTenant(app, a.id, async () => {
        const res = await app.query<{ quoted_minutes: number | null }>(
          'select quoted_minutes from orders where id = $1',
          [orderId],
        );
        return res.rows[0]?.quoted_minutes;
      });
      expect(value).toBeNull();
    });

    it('accepts a positive number of minutes and none', async () => {
      await expect(insertOrder(a.id, 35)).resolves.toEqual(expect.any(String));
      await expect(insertOrder(a.id, null)).resolves.toEqual(expect.any(String));
    });

    it.each([0, -5])('rejects %i minutes (23514)', async (minutes) => {
      await expect(insertOrder(a.id, minutes)).rejects.toMatchObject({ code: '23514' });
    });

    it('fluvo_app cannot change the quoted minutes of an order (42501)', async () => {
      const orderId = await insertOrder(a.id, 35);
      await expect(
        runAsTenant(app, a.id, () =>
          app.query('update orders set quoted_minutes = 50 where id = $1', [orderId]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('B does not see the quoted minutes of an order of A', async () => {
      const orderId = await insertOrder(a.id, 35);
      const seenByB = await runAsTenant(app, b.id, async () => {
        const res = await app.query('select quoted_minutes from orders where id = $1', [orderId]);
        return res.rows;
      });
      expect(seenByB).toEqual([]);
    });
  });

  describe('order_quotes.promised_minutes', () => {
    it('is an optional integer column', async () => {
      const res = await migrator.query<{ data_type: string; is_nullable: string }>(
        `select data_type, is_nullable from information_schema.columns
          where table_schema = 'public' and table_name = 'order_quotes'
            and column_name = 'promised_minutes'`,
      );
      expect(res.rows).toEqual([{ data_type: 'integer', is_nullable: 'YES' }]);
    });

    it('accepts a positive number of minutes and none', async () => {
      await expect(insertQuote(a.id, 35)).resolves.toEqual(expect.any(String));
      await expect(insertQuote(a.id, null)).resolves.toEqual(expect.any(String));
    });

    it.each([0, -5])('rejects %i minutes (23514)', async (minutes) => {
      await expect(insertQuote(a.id, minutes)).rejects.toMatchObject({ code: '23514' });
    });

    it('fluvo_app cannot change the promised minutes of a quote (42501)', async () => {
      const quoteId = await insertQuote(a.id, 35);
      await expect(
        runAsTenant(app, a.id, () =>
          app.query('update order_quotes set promised_minutes = 50 where id = $1', [quoteId]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('A reads the promised minutes of its quote, B does not see them', async () => {
      const quoteId = await insertQuote(a.id, 35);
      const readAs = (tenantId: string) =>
        runAsTenant(app, tenantId, async () => {
          const res = await app.query<{ promised_minutes: number | null }>(
            'select promised_minutes from order_quotes where id = $1',
            [quoteId],
          );
          return res.rows;
        });
      expect(await readAs(a.id)).toEqual([{ promised_minutes: 35 }]);
      expect(await readAs(b.id)).toEqual([]);
    });
  });
});
