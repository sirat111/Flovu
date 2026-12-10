import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Regeln von `order_quotes`, die die Datenbank selbst haelt (ADR 0070 Punkt 2), als Laufzeitrolle `fluvo_app`:
//  - je Restaurant und Gespraech hoechstens ein gueltiges Angebot (`superseded_at is null`),
//  - ein Angebot gilt hoechstens zehn Minuten ab seiner Anlage,
//  - ungueltig gemacht wird es nie vor seiner Anlage, und ungueltig bleibt es: Zuruecksetzen scheitert,
//  - der Entwurf ist ein JSON-Objekt, kein Text, keine Liste, keine Zahl.
// Ein ungueltig gemachtes Angebot bleibt lesbar (die Anlage antwortet darauf `quote_superseded`) und loeschbar.
// Erfundene Daten.

const CREATED_AT = '2026-10-06T10:00:00.000Z';
const TEN_MINUTES_LATER = '2026-10-06T10:10:00.000Z';
const TEN_MINUTES_AND_ONE_SECOND_LATER = '2026-10-06T10:10:01.000Z';
const ONE_MINUTE_EARLIER = '2026-10-06T09:59:00.000Z';
const ONE_MINUTE_LATER = '2026-10-06T10:01:00.000Z';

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

describe('order_quotes rules (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;

  interface QuoteRow {
    readonly conversation: string;
    readonly expiresAt?: string;
    readonly supersededAt?: string | null;
    // Der Entwurf als JSON-Text; ohne Angabe ein schlichter Abhol-Entwurf.
    readonly draftJson?: string;
  }

  async function insertQuote(tenantId: string, row: QuoteRow): Promise<string> {
    const id = randomUUID();
    await runAsTenant(app, tenantId, async () => {
      await app.query(
        `insert into order_quotes
           (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at, superseded_at)
         values ($1, $2, $3, $4::jsonb, 1200, $5, $6, $7)`,
        [
          tenantId,
          id,
          row.conversation,
          row.draftJson ?? JSON.stringify(DRAFT),
          CREATED_AT,
          row.expiresAt ?? TEN_MINUTES_LATER,
          row.supersededAt ?? null,
        ],
      );
    });
    return id;
  }

  async function supersededAtOf(tenantId: string, id: string): Promise<Date | null | undefined> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ superseded_at: Date | null }>(
        'select superseded_at from order_quotes where id = $1',
        [id],
      );
      return res.rows[0]?.superseded_at;
    });
  }

  async function supersede(tenantId: string, id: string, at: string): Promise<number | null> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query('update order_quotes set superseded_at = $2 where id = $1', [
        id,
        at,
      ]);
      return res.rowCount;
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Angebotsregeln A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Angebotsregeln B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  describe('one valid quote per conversation', () => {
    it('rejects a second valid quote in the same conversation (23505)', async () => {
      const conversation = randomUUID();
      await insertQuote(a.id, { conversation });
      await expect(insertQuote(a.id, { conversation })).rejects.toMatchObject({ code: '23505' });
    });

    it('allows the next valid quote once the first is superseded', async () => {
      const conversation = randomUUID();
      const first = await insertQuote(a.id, { conversation });
      expect(await supersede(a.id, first, ONE_MINUTE_LATER)).toBe(1);
      await expect(insertQuote(a.id, { conversation })).resolves.toEqual(expect.any(String));
    });

    it('allows a superseded quote next to the valid one', async () => {
      const conversation = randomUUID();
      await insertQuote(a.id, { conversation });
      await expect(
        insertQuote(a.id, { conversation, supersededAt: ONE_MINUTE_LATER }),
      ).resolves.toEqual(expect.any(String));
    });

    it('allows valid quotes of other conversations and of the same conversation in another restaurant', async () => {
      const conversation = randomUUID();
      await insertQuote(a.id, { conversation });
      await expect(insertQuote(a.id, { conversation: randomUUID() })).resolves.toEqual(
        expect.any(String),
      );
      await expect(insertQuote(b.id, { conversation })).resolves.toEqual(expect.any(String));
    });
  });

  describe('time limits', () => {
    it('allows a quote that expires exactly ten minutes after it was created', async () => {
      await expect(
        insertQuote(a.id, { conversation: randomUUID(), expiresAt: TEN_MINUTES_LATER }),
      ).resolves.toEqual(expect.any(String));
    });

    it('rejects a quote that lives longer than ten minutes (23514)', async () => {
      await expect(
        insertQuote(a.id, {
          conversation: randomUUID(),
          expiresAt: TEN_MINUTES_AND_ONE_SECOND_LATER,
        }),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('rejects a quote superseded before it was created (23514)', async () => {
      await expect(
        insertQuote(a.id, { conversation: randomUUID(), supersededAt: ONE_MINUTE_EARLIER }),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('rejects superseding a quote at a time before it was created (23514)', async () => {
      const id = await insertQuote(a.id, { conversation: randomUUID() });
      await expect(supersede(a.id, id, ONE_MINUTE_EARLIER)).rejects.toMatchObject({
        code: '23514',
      });
    });
  });

  describe('the draft', () => {
    it.each([
      ['a JSON string', '"text"'],
      ['a JSON array', '[{"order_type":"pickup"}]'],
      ['a JSON number', '42'],
      ['JSON null', 'null'],
    ] as const)('rejects %s as the draft (23514)', async (_label, draftJson) => {
      await expect(
        insertQuote(a.id, { conversation: randomUUID(), draftJson }),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('takes a JSON object', async () => {
      await expect(
        insertQuote(a.id, { conversation: randomUUID(), draftJson: JSON.stringify(DRAFT) }),
      ).resolves.toEqual(expect.any(String));
    });
  });

  describe('a superseded quote', () => {
    it('cannot be made valid again', async () => {
      const id = await insertQuote(a.id, {
        conversation: randomUUID(),
        supersededAt: ONE_MINUTE_LATER,
      });

      // Ob die Policy die Zeile ausblendet (keine Zeile getroffen) oder den neuen Stand ablehnt (42501): Gueltig wird
      // das Angebot nie wieder.
      const outcome = await runAsTenant(app, a.id, async () => {
        const res = await app.query('update order_quotes set superseded_at = null where id = $1', [
          id,
        ]);
        return res.rowCount;
      }).catch((error: unknown) =>
        typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : error,
      );

      expect([0, '42501']).toContain(outcome);
      expect(await supersededAtOf(a.id, id)).toEqual(new Date(ONE_MINUTE_LATER));
    });

    it('stays readable and deletable', async () => {
      const id = await insertQuote(a.id, {
        conversation: randomUUID(),
        supersededAt: ONE_MINUTE_LATER,
      });
      expect(await supersededAtOf(a.id, id)).toEqual(new Date(ONE_MINUTE_LATER));
      const deleted = await runAsTenant(app, a.id, async () => {
        const res = await app.query('delete from order_quotes where id = $1', [id]);
        return res.rowCount;
      });
      expect(deleted).toBe(1);
    });

    it('a valid quote can still be superseded', async () => {
      const id = await insertQuote(a.id, { conversation: randomUUID() });
      expect(await supersede(a.id, id, ONE_MINUTE_LATER)).toBe(1);
      expect(await supersededAtOf(a.id, id)).toEqual(new Date(ONE_MINUTE_LATER));
    });
  });
});
