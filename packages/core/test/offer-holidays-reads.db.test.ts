import {
  addOfferHoliday,
  readOwnerLog,
  readOwnerOffers,
  removeOfferHoliday,
  updateOffer,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedDailyPriceOffer,
  seedMenu,
  seedOfferHoliday,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import type { OwnerOffersResponse } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Feiertage auf der Seite der Angebote und im Protokoll des Inhabers (ADR 0065, Variante B), gegen echtes PostgreSQL
// als `fluvo_app`: Die Seite nennt die kommenden Feiertage ab dem laufenden Geschaeftstag, ohne vergangene und ohne
// entfernte, und weist auf ein Angebot nur fuer Feiertage hin, fuer das keiner mehr kommt. Das Protokoll zeigt Datum und
// die Bezeichnung von heute; im Ereignis steht sie nie. Erfundene Daten.

// November in Europe/Berlin ist UTC+1, die Tagesgrenze liegt per Vorgabe um 04:00. 2026-11-18 ist ein Mittwoch.
const WEDNESDAY_NOON = new Date('2026-11-18T11:00:00.000Z');
const THURSDAY_0030 = new Date('2026-11-18T23:30:00.000Z');

interface Shop {
  readonly tenantId: string;
  readonly owner: string;
}

describe('offer holidays on the owner page and in the owner log', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedShop(label: string): Promise<Shop> {
    const tenant = await seedTenant(migrator, {
      name: `Pizzeria Feiertagsliste ${label} (erfunden)`,
    });
    const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    return { tenantId: tenant.id, owner };
  }

  const read = (shop: Shop, now: Date = WEDNESDAY_NOON): Promise<OwnerOffersResponse> =>
    withTenant(shop.tenantId, (tx) => readOwnerOffers(tx, now));

  // Nur der Hinweis auf fehlende Feiertage; die Angebote hier treffen kein Gericht und tragen deshalb weitere Hinweise.
  const holidayHints = (response: OwnerOffersResponse) =>
    response.incomplete.filter((issue) => issue.problem === 'no_upcoming_holiday');

  const holidayOnly = (shop: Shop) =>
    seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Nur Feiertag (erfunden)',
      weekdays: [],
      holidays: true,
    });

  describe('the coming holidays', () => {
    it('lists the running business day and later ones by date, without past and removed ones', async () => {
      const shop = await seedShop('Liste');
      const later = await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2026-12-26',
        createdBy: shop.owner,
      });
      const today = await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2026-11-18',
        label: 'Heute (erfunden)',
        createdBy: shop.owner,
      });
      await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2026-11-17',
        createdBy: shop.owner,
      });
      await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2026-12-25',
        createdBy: shop.owner,
        archivedAt: '2026-11-10T10:00:00Z',
      });
      const expected = [
        { id: today, holiday_date: '2026-11-18', label: 'Heute (erfunden)' },
        { id: later, holiday_date: '2026-12-26', label: null },
      ];
      expect((await read(shop)).upcoming_holidays).toEqual(expected);
      // 00:30 nach Mittwoch ist noch Mittwoch.
      expect((await read(shop, THURSDAY_0030)).upcoming_holidays).toEqual(expected);
      expect((await read(shop, new Date('2026-11-19T11:00:00.000Z'))).upcoming_holidays).toEqual([
        expected[1],
      ]);
    });

    it('lists entries up to two years after the running business day, never later ones', async () => {
      const shop = await seedShop('Grenze');
      const last = await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2028-11-18',
        createdBy: shop.owner,
      });
      await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2028-11-19',
        createdBy: shop.owner,
      });
      await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2031-01-01',
        createdBy: shop.owner,
      });
      expect((await read(shop)).upcoming_holidays.map((h) => h.id)).toEqual([last]);
    });

    it('keeps the holiday of the running business day west of UTC shortly after midnight', async () => {
      const tenant = await seedTenant(migrator, {
        name: 'Pizzeria Westen (erfunden)',
        timezone: 'America/Los_Angeles',
      });
      const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
      const shop = { tenantId: tenant.id, owner };
      const holiday = await seedOfferHoliday(migrator, tenant.id, {
        date: '2026-11-18',
        createdBy: owner,
      });
      // 2026-11-19 01:30 in Los Angeles (UTC-8), vor der Tagesgrenze 04:00: Geschaeftstag ist der 18., in UTC schon der 19.
      const read19 = await read(shop, new Date('2026-11-19T09:30:00.000Z'));
      expect(read19.upcoming_holidays.map((h) => h.id)).toEqual([holiday]);
    });

    it('is empty without any entry, also without offers', async () => {
      const shop = await seedShop('Leer');
      expect(await read(shop)).toEqual({ offers: [], upcoming_holidays: [], incomplete: [] });
    });
  });

  describe('an offer for holidays only without a coming holiday', () => {
    it('is named when no holiday comes, also when only past ones exist', async () => {
      const shop = await seedShop('Hinweis');
      const offerId = await holidayOnly(shop);
      expect(holidayHints(await read(shop))).toEqual([
        { offer_id: offerId, problem: 'no_upcoming_holiday' },
      ]);
      await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2026-11-01',
        createdBy: shop.owner,
      });
      expect(holidayHints(await read(shop))).toEqual([
        { offer_id: offerId, problem: 'no_upcoming_holiday' },
      ]);
    });

    it('is not named once a holiday comes, nor for an offer with weekdays and holidays', async () => {
      const shop = await seedShop('Kein Hinweis');
      await seedDailyPriceOffer(migrator, shop.tenantId, { weekdays: [0], holidays: true });
      await seedDailyPriceOffer(migrator, shop.tenantId, { weekdays: [1] });
      expect(holidayHints(await read(shop))).toEqual([]);
      await holidayOnly(shop);
      await seedOfferHoliday(migrator, shop.tenantId, {
        date: '2026-12-24',
        createdBy: shop.owner,
      });
      expect(holidayHints(await read(shop))).toEqual([]);
    });
  });

  describe('two restaurants', () => {
    it('B sees no holiday of A, and a holiday of A does not silence the hint in B', async () => {
      const a = await seedShop('Mandant A');
      const b = await seedShop('Mandant B');
      await seedOfferHoliday(migrator, a.tenantId, {
        date: '2026-12-24',
        label: 'Geheim A (erfunden)',
        createdBy: a.owner,
      });
      const offerB = await holidayOnly(b);
      const asB = await read(b);
      expect(asB.upcoming_holidays).toEqual([]);
      expect(holidayHints(asB)).toEqual([{ offer_id: offerB, problem: 'no_upcoming_holiday' }]);
      expect(JSON.stringify(asB)).not.toContain('Geheim A');
    });
  });

  describe('the owner log', () => {
    async function logChanges(shop: Shop) {
      const result = await withTenant(shop.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 20 }),
      );
      expect(result.brokenEventIds).toEqual([]);
      return result.page.entries.map((entry) => entry.change);
    }

    it('shows added and removed holidays with their date and the label of today', async () => {
      const shop = await seedShop('Protokoll');
      const owner = { role: 'owner', actor: `user:${shop.owner}` } as const;
      const deps = fixedDeps(WEDNESDAY_NOON);
      const added = await withTenant(shop.tenantId, (tx) =>
        addOfferHoliday(
          tx,
          {
            ...owner,
            holiday_date: '2026-12-25',
            label: 'Weihnachten (erfunden)',
            idempotency_key: `holiday-${randomUUID()}`,
          },
          deps,
        ),
      );
      if (!added.ok) throw new Error(`test: holiday not added (${added.error})`);
      await withTenant(shop.tenantId, (tx) =>
        removeOfferHoliday(tx, { ...owner, holiday_id: added.holidayId }, deps),
      );
      const changes = await logChanges(shop);
      expect(changes).toEqual([
        {
          type: 'offer_holiday.removed',
          holiday_date: '2026-12-25',
          label: 'Weihnachten (erfunden)',
        },
        {
          type: 'offer_holiday.added',
          holiday_date: '2026-12-25',
          label: 'Weihnachten (erfunden)',
        },
      ]);
      const payloads = await runAsTenant(migrator, shop.tenantId, async () => {
        const res = await migrator.query<{ payload: unknown }>(
          `select payload from order_events where type like 'offer_holiday.%'`,
        );
        return JSON.stringify(res.rows);
      });
      expect(payloads).not.toContain('Weihnachten');
    });

    it('shows a change of the holidays of an offer with before and after', async () => {
      const shop = await seedShop('Protokoll Angebot');
      const menuId = await seedMenu(migrator, shop.tenantId);
      const categoryId = await seedCategory(migrator, shop.tenantId, menuId, { name: 'Pizza' });
      const offerId = await seedDailyPriceOffer(migrator, shop.tenantId, {
        weekdays: [1],
        categoryId,
      });
      const changed = await withTenant(shop.tenantId, (tx) =>
        updateOffer(
          tx,
          {
            role: 'owner',
            actor: `user:${shop.owner}`,
            offer_id: offerId,
            holidays: true,
            idempotency_key: `offer-update-${randomUUID()}`,
          },
          fixedDeps(WEDNESDAY_NOON),
        ),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await logChanges(shop)).toMatchObject([
        { type: 'menu_offer.updated', holidays: { from: false, to: true } },
      ]);
    });
  });
});
