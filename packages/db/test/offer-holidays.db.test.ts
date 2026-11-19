import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedUser } from './helpers/seed-auth.js';
import { seedDailyPriceOffer, seedOfferHoliday } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Feiertags-Geltung der Angebote (ADR 0065, Variante B) gegen echtes PostgreSQL: Ein Angebot darf ohne Wochentag
// bestehen, wenn es an eingetragenen Feiertagen gilt; die Feiertage traegt der Inhaber je Restaurant als Datum ein.
// Geschrieben wird als Laufzeitrolle `fluvo_app` in einer Tenant-Transaktion, damit Rechte, Policy und CHECKs so
// greifen wie in den Befehlen. Die reinen Katalog-Rechte stehen in grants-matrix.db.test.ts. Erfundene Daten.

describe('offer holidays', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let ownerA: string;
  let ownerB: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Feiertag A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Feiertag B (erfunden)' });
    ownerA = await seedUser(migrator, tenantA.id, { role: 'owner', pinHash: null });
    ownerB = await seedUser(migrator, tenantB.id, { role: 'owner', pinHash: null });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function asApp<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return runAsTenant(app, tenantId, fn);
  }

  function insertOffer(weekdays: string, holidays: boolean) {
    return asApp(tenantA.id, () =>
      app.query<{ id: string; holidays: boolean }>(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types, holidays)
         values ($1, 'daily_price', 'Feiertagspreis (erfunden)', 700, $2::integer[], '{pickup}', $3)
         returning id, holidays`,
        [tenantA.id, weekdays, holidays],
      ),
    );
  }

  function insertHoliday(
    tenantId: string,
    createdBy: string,
    date: string,
    label: string | null = null,
  ) {
    return asApp(tenantId, () =>
      app.query<{ id: string }>(
        `insert into offer_holidays (tenant_id, holiday_date, label, created_by)
         values ($1, $2, $3, $4) returning id`,
        [tenantId, date, label, createdBy],
      ),
    );
  }

  describe('offers.holidays', () => {
    it('accepts an offer without weekdays when it applies on holidays', async () => {
      const res = await insertOffer('{}', true);
      expect(res.rows).toEqual([{ id: expect.any(String), holidays: true }]);
    });

    it('rejects an offer without weekdays and without holidays (23514)', async () => {
      await expect(insertOffer('{}', false)).rejects.toMatchObject({
        code: '23514',
        constraint: 'offers_days_ck',
      });
    });

    it('accepts weekdays together with holidays', async () => {
      expect((await insertOffer('{0}', true)).rowCount).toBe(1);
    });

    it('still rejects an unknown weekday, a weekday twice and two dimensions with holidays (23514)', async () => {
      for (const weekdays of ['{7}', '{2,2}', '{1,null}', '{{1,2},{3,4}}']) {
        await expect(insertOffer(weekdays, true)).rejects.toMatchObject({
          code: '23514',
          constraint: 'offers_weekdays_ck',
        });
      }
    });

    it('is false for an offer written without it, and not null', async () => {
      const offerId = await seedDailyPriceOffer(migrator, tenantA.id);
      const read = await asApp(tenantA.id, () =>
        app.query<{ holidays: boolean }>(`select holidays from offers where id = $1`, [offerId]),
      );
      expect(read.rows).toEqual([{ holidays: false }]);
      const column = await migrator.query<{ is_nullable: string; column_default: string }>(
        `select is_nullable, column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'offers' and column_name = 'holidays'`,
      );
      expect(column.rows).toEqual([{ is_nullable: 'NO', column_default: 'false' }]);
    });

    it('lets fluvo_app switch holidays on and off, but not empty the weekdays without it (23514)', async () => {
      const offerId = await seedDailyPriceOffer(migrator, tenantA.id, { weekdays: [0] });
      const on = await asApp(tenantA.id, () =>
        app.query(`update offers set holidays = true, weekdays = '{}' where id = $1`, [offerId]),
      );
      expect(on.rowCount).toBe(1);
      await expect(
        asApp(tenantA.id, () =>
          app.query(`update offers set holidays = false where id = $1`, [offerId]),
        ),
      ).rejects.toMatchObject({ code: '23514', constraint: 'offers_days_ck' });
    });
  });

  describe('offer_holidays', () => {
    it('lets fluvo_app enter a holiday with and without a label', async () => {
      expect((await insertHoliday(tenantA.id, ownerA, '2026-12-25', 'Weihnachten')).rowCount).toBe(
        1,
      );
      expect((await insertHoliday(tenantA.id, ownerA, '2026-12-26')).rowCount).toBe(1);
    });

    it('rejects a second active entry for the same date, and allows it again once archived (23505)', async () => {
      const first = await insertHoliday(tenantA.id, ownerA, '2027-01-01');
      await expect(insertHoliday(tenantA.id, ownerA, '2027-01-01')).rejects.toMatchObject({
        code: '23505',
      });
      const archived = await asApp(tenantA.id, () =>
        app.query(`update offer_holidays set archived_at = now() where id = $1`, [
          first.rows[0]?.id,
        ]),
      );
      expect(archived.rowCount).toBe(1);
      expect((await insertHoliday(tenantA.id, ownerA, '2027-01-01')).rowCount).toBe(1);
    });

    it('allows the same date in two restaurants', async () => {
      expect((await insertHoliday(tenantA.id, ownerA, '2027-04-05')).rowCount).toBe(1);
      expect((await insertHoliday(tenantB.id, ownerB, '2027-04-05')).rowCount).toBe(1);
    });

    it.each<[string, string]>([
      ['an empty label', ''],
      ['a blank label', '   '],
      ['a label longer than 60 characters', 'x'.repeat(61)],
    ])('rejects %s (23514)', async (_case, label) => {
      await expect(insertHoliday(tenantA.id, ownerA, '2027-05-01', label)).rejects.toMatchObject({
        code: '23514',
        constraint: 'offer_holidays_label_ck',
      });
    });

    it('accepts a label of exactly 60 characters', async () => {
      expect((await insertHoliday(tenantA.id, ownerA, '2027-05-02', 'y'.repeat(60))).rowCount).toBe(
        1,
      );
    });

    it.each<[string, string]>([
      ['id', 'gen_random_uuid()'],
      ['tenant_id', 'tenant_id'],
      ['holiday_date', `'2027-06-02'`],
      ['label', `'Neu (erfunden)'`],
      ['created_by', 'created_by'],
      ['created_at', 'now()'],
    ])(
      'lets fluvo_app not change offer_holidays.%s while archiving stays possible (42501)',
      async (column, value) => {
        const holidayId = await seedOfferHoliday(migrator, tenantA.id, {
          date: '2027-06-01',
          createdBy: ownerA,
          archivedAt: '2026-11-01T10:00:00Z',
        });
        const allowed = await asApp(tenantA.id, () =>
          app.query(`update offer_holidays set archived_at = now() where id = $1`, [holidayId]),
        );
        expect(allowed.rowCount).toBe(1);
        await expect(
          asApp(tenantA.id, () =>
            // Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
            app.query(`update offer_holidays set ${column} = ${value} where id = $1`, [holidayId]),
          ),
        ).rejects.toMatchObject({ code: '42501' });
      },
    );

    it('lets fluvo_app never delete a holiday (42501)', async () => {
      const holidayId = await seedOfferHoliday(migrator, tenantA.id, {
        date: '2027-07-01',
        createdBy: ownerA,
      });
      await expect(
        asApp(tenantA.id, () => app.query(`delete from offer_holidays where id = $1`, [holidayId])),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  describe('two restaurants', () => {
    it('A sees only its own holidays and changes none of B (0 rows)', async () => {
      const a = await seedOfferHoliday(migrator, tenantA.id, { date: '2027-08-15' });
      const b = await seedOfferHoliday(migrator, tenantB.id, { date: '2027-08-15' });
      const seen = await asApp(tenantA.id, async () => {
        const res = await app.query<{ id: string }>(
          `select id from offer_holidays where id = any($1::uuid[])`,
          [[a, b]],
        );
        return res.rows.map((row) => row.id);
      });
      expect(seen).toEqual([a]);
      const changed = await asApp(tenantA.id, () =>
        app.query(`update offer_holidays set archived_at = now() where id = $1`, [b]),
      );
      expect(changed.rowCount).toBe(0);
    });

    it("A cannot enter a holiday under B's tenant_id (RLS policy, 42501)", async () => {
      await expect(
        asApp(tenantA.id, () =>
          app.query(
            `insert into offer_holidays (tenant_id, holiday_date, created_by) values ($1, '2027-10-03', $2)`,
            [tenantB.id, ownerB],
          ),
        ),
      ).rejects.toMatchObject({
        code: '42501',
        message: expect.stringContaining('row-level security policy'),
      });
    });

    it('A cannot name a person of B as the one who entered it (23503)', async () => {
      await expect(insertHoliday(tenantA.id, ownerB, '2027-10-04')).rejects.toMatchObject({
        code: '23503',
      });
    });

    it('a fresh connection without a tenant reads no holiday (42704)', async () => {
      const fresh = await connectApp();
      try {
        await expect(fresh.query(`select id from offer_holidays`)).rejects.toMatchObject({
          code: '42704',
        });
      } finally {
        await closeQuietly(fresh);
      }
    });
  });
});
