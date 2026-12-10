import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// `order_quotes` (ADR 0070 Punkt 2): ein Angebot je Zeile, gebunden an Restaurant und Gespraech, mit dem Entwurf in
// der Form der `createOrder`-Eingabe und der Summe. Der Entwurf traegt Name, Adresse und Rufnummer (Klasse a,
// ADR 0016): getrennt je Restaurant per RLS mit FORCE, und `fluvo_app` darf nur lesen, anlegen, ungueltig machen
// (`superseded_at`) und loeschen. Rolle `fluvo_app`, erfundene Daten.

// Genau diese Spalten. Das Gespraech ist eine interne Kennung, keine Rufnummer; eine eigene Spalte fuer Rufnummer,
// Name oder Adresse gaebe es nur mit einem Loeschweg nach ADR 0066, den ADR 0070 bewusst nicht waehlt.
const COLUMNS = [
  'conversation_ref',
  'created_at',
  'draft',
  'expires_at',
  'id',
  // Die vorgelesene Zeit in Minuten; `null`, wenn das Angebot keine Zeit zusagt.
  'promised_minutes',
  'superseded_at',
  'tenant_id',
  'total_cents',
];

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
  contact_name: 'Erika Beispiel (erfunden)',
  contact_phone: '+49 30 23125 311',
};

describe('order_quotes structure and tenant isolation (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let quoteA: string;

  async function insertQuote(
    asTenant: string,
    row: {
      readonly tenantId: string;
      readonly id?: string;
      readonly totalCents?: number;
      readonly createdAt?: string;
      readonly expiresAt?: string;
    },
  ): Promise<string> {
    const id = row.id ?? randomUUID();
    await runAsTenant(app, asTenant, async () => {
      await app.query(
        `insert into order_quotes (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at)
         values ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
        [
          row.tenantId,
          id,
          randomUUID(),
          JSON.stringify(DRAFT),
          row.totalCents ?? 1200,
          row.createdAt ?? CREATED_AT,
          row.expiresAt ?? EXPIRES_AT,
        ],
      );
    });
    return id;
  }

  async function quoteIdsOf(tenantId: string): Promise<string[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ id: string }>('select id from order_quotes');
      return res.rows.map((row) => row.id);
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Angebote A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Angebote B (erfunden)' });
    quoteA = await insertQuote(a.id, { tenantId: a.id });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('has exactly the agreed columns', async () => {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'order_quotes' order by column_name`,
    );
    expect(res.rows.map((row) => row.column_name)).toEqual(COLUMNS);
  });

  it('keeps the draft as given and only promised_minutes and superseded_at may be empty', async () => {
    const res = await migrator.query<{ column_name: string; is_nullable: string }>(
      `select column_name, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'order_quotes' and is_nullable = 'YES'
        order by column_name`,
    );
    expect(res.rows.map((row) => row.column_name)).toEqual(['promised_minutes', 'superseded_at']);

    const draft = await runAsTenant(app, a.id, async () => {
      const rows = await app.query<{ draft: unknown }>(
        'select draft from order_quotes where id = $1',
        [quoteA],
      );
      return rows.rows[0]?.draft;
    });
    expect(draft).toEqual(DRAFT);
  });

  it('A sees its quote, B does not', async () => {
    expect(await quoteIdsOf(a.id)).toContain(quoteA);
    expect(await quoteIdsOf(b.id)).not.toContain(quoteA);
  });

  it('B cannot write a quote for A', async () => {
    await expect(insertQuote(b.id, { tenantId: a.id })).rejects.toMatchObject({ code: '42501' });
  });

  it('B cannot supersede a quote of A: the update hits no row', async () => {
    const updated = await runAsTenant(app, b.id, async () => {
      const res = await app.query('update order_quotes set superseded_at = now() where id = $1', [
        quoteA,
      ]);
      return res.rowCount;
    });
    expect(updated).toBe(0);
    const superseded = await runAsTenant(app, a.id, async () => {
      const res = await app.query<{ superseded_at: Date | null }>(
        'select superseded_at from order_quotes where id = $1',
        [quoteA],
      );
      return res.rows[0]?.superseded_at;
    });
    expect(superseded).toBeNull();
  });

  it('B cannot delete a quote of A: the delete hits no row', async () => {
    const deleted = await runAsTenant(app, b.id, async () => {
      const res = await app.query('delete from order_quotes where id = $1', [quoteA]);
      return res.rowCount;
    });
    expect(deleted).toBe(0);
    expect(await quoteIdsOf(a.id)).toContain(quoteA);
  });

  it('A may supersede and delete its own quote', async () => {
    const own = await insertQuote(a.id, { tenantId: a.id });
    const updated = await runAsTenant(app, a.id, async () => {
      const res = await app.query('update order_quotes set superseded_at = $2 where id = $1', [
        own,
        CREATED_AT,
      ]);
      return res.rowCount;
    });
    expect(updated).toBe(1);
    const deleted = await runAsTenant(app, a.id, async () => {
      const res = await app.query('delete from order_quotes where id = $1', [own]);
      return res.rowCount;
    });
    expect(deleted).toBe(1);
  });

  // Ein Angebot bleibt, wie es gerechnet wurde: Entwurf, Summe, Gespraech und Fristen aendert niemand nachtraeglich.
  it.each([
    ['draft', `'{}'::jsonb`],
    ['total_cents', '1'],
    ['conversation_ref', `'${randomUUID()}'::uuid`],
    ['expires_at', `'2030-01-01T00:00:00Z'::timestamptz`],
    ['created_at', `'2026-01-01T00:00:00Z'::timestamptz`],
    ['tenant_id', `'${randomUUID()}'::uuid`],
    ['id', `'${randomUUID()}'::uuid`],
  ] as const)('fluvo_app may not update %s (42501)', async (column, value) => {
    await expect(
      runAsTenant(app, a.id, async () => {
        // Spaltenname und Wert aus der festen Liste oben, keine Eingabe.
        await app.query(`update order_quotes set ${column} = ${value} where id = $1`, [quoteA]);
      }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects a negative total', async () => {
    await expect(insertQuote(a.id, { tenantId: a.id, totalCents: -1 })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('rejects a quote that expires before it was created', async () => {
    await expect(
      insertQuote(a.id, { tenantId: a.id, createdAt: EXPIRES_AT, expiresAt: CREATED_AT }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('a quote id is unique within a restaurant', async () => {
    const id = await insertQuote(a.id, { tenantId: a.id });
    await expect(insertQuote(a.id, { tenantId: a.id, id })).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('without a tenant on a fresh connection, the policy fails loudly (42704) instead of returning rows', async () => {
    const fresh = await connectApp();
    try {
      await expect(fresh.query('select * from order_quotes')).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });

  it('without a tenant on a used connection, the policy fails loudly (22P02) instead of returning rows', async () => {
    const used = await connectApp();
    try {
      await runAsTenant(used, a.id, async () => {});
      await expect(used.query('select * from order_quotes')).rejects.toMatchObject({
        code: '22P02',
      });
      await expect(used.query('delete from order_quotes')).rejects.toMatchObject({
        code: '22P02',
      });
    } finally {
      await closeQuietly(used);
    }
  });
});
