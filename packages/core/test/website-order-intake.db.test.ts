import { closeQuietly, connectMigrator, setLastSeenAt, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { TUESDAY_BEFORE_OPEN_BERLIN } from './helpers/quote-fixture.js';
import {
  largeOrderThreshold,
  limitsWith,
  otherChannelOrder,
  placeWebsiteOrder,
  refusedWithoutTrace,
  removeTablet,
  revokeTablet,
  seedWebsiteShop,
  silenceTablet,
  SILENT_AFTER_MS,
  wakeTablet,
  WEBSITE_PHONE,
  websitePickup,
  WIDE_LIMITS,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Stilles Annahme-Tablet (ADR 0081 Punkt 7): Sieht niemand die Bestellung, nimmt die Website nichts an; meldet sich
// ein Tablet wieder, geht es von selbst weiter. Telefon und Annahme von Hand kennen weder diese Pruefung noch die
// Grenzen der Website (Punkt 6). Je Fall ein frisches Restaurant. Laufzeitrolle, erfundene Daten.

const NOW = TUESDAY_NOON_BERLIN;

describe('createWebsiteOrder — the intake tablet', () => {
  let migrator: DbClient;
  let shop: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  beforeEach(async () => {
    shop = await seedWebsiteShop(migrator, 'Tablet');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const refused = (input = websitePickup(shop), now = NOW) =>
    refusedWithoutTrace(migrator, shop.tenantId, () =>
      placeWebsiteOrder(shop.tenantId, input, WIDE_LIMITS, now),
    );
  const UNREACHABLE = { ok: false, error: 'intake_unreachable' } as const;

  it('takes an order while the tablet showed a sign a moment before two minutes', async () => {
    await setLastSeenAt(
      migrator,
      shop.tenantId,
      shop.tabletId,
      new Date(NOW.getTime() - SILENT_AFTER_MS + 1),
    );
    expect(await placeWebsiteOrder(shop.tenantId, websitePickup(shop))).toMatchObject({
      ok: true,
    });
  });

  it('refuses while the tablet has been silent for two minutes', async () => {
    await silenceTablet(migrator, shop);
    expect(await refused()).toEqual(UNREACHABLE);
  });

  it('refuses when the tablet never showed a sign', async () => {
    await setLastSeenAt(migrator, shop.tenantId, shop.tabletId, null);
    expect(await refused()).toEqual(UNREACHABLE);
  });

  it('refuses when the only tablet is revoked, however fresh its sign', async () => {
    await revokeTablet(migrator, shop);
    expect(await refused()).toEqual(UNREACHABLE);
  });

  it('refuses when the restaurant has no tablet', async () => {
    await removeTablet(migrator, shop);
    expect(await refused()).toEqual(UNREACHABLE);
  });

  it('takes orders again by itself once the tablet shows a sign', async () => {
    await silenceTablet(migrator, shop);
    expect(await refused()).toEqual(UNREACHABLE);
    await wakeTablet(migrator, shop);
    expect(await placeWebsiteOrder(shop.tenantId, websitePickup(shop))).toMatchObject({
      ok: true,
    });
  });

  it('is named before an unusable number, a reached limit and a closed restaurant', async () => {
    await placeWebsiteOrder(shop.tenantId, websitePickup(shop));
    await silenceTablet(migrator, shop);
    expect(await refused(websitePickup(shop, { phone: '+' }))).toEqual(UNREACHABLE);
    const full = refusedWithoutTrace(migrator, shop.tenantId, () =>
      placeWebsiteOrder(shop.tenantId, websitePickup(shop), limitsWith({ max_waiting: 1 })),
    );
    expect(await full).toEqual(UNREACHABLE);
    await silenceTablet(migrator, shop, TUESDAY_BEFORE_OPEN_BERLIN);
    expect(await refused(websitePickup(shop), TUESDAY_BEFORE_OPEN_BERLIN)).toEqual(UNREACHABLE);
  });
});

describe('phone and counter stay as they were', () => {
  let migrator: DbClient;
  let shop: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    shop = await seedWebsiteShop(migrator, 'Telefon und Hand');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('createOrder by voice and by hand ignores tablet, website limits and large total', async () => {
    const tight = limitsWith({ max_waiting: 1, max_open_per_phone: 1, max_total_cents: 100 });
    expect(
      await placeWebsiteOrder(shop.tenantId, websitePickup(shop), limitsWith({ max_waiting: 1 })),
    ).toMatchObject({ ok: true });
    expect(await placeWebsiteOrder(shop.tenantId, websitePickup(shop), tight)).toEqual({
      ok: false,
      error: 'waiting_limit_reached',
    });
    await largeOrderThreshold(shop.tenantId, 5);
    await removeTablet(migrator, shop);
    for (const channel of ['voice', 'manual'] as const) {
      // Zehn Pizzen: 12 000 Cent, ueber dem Startwert der Website, und ueber der Grossbestellung.
      const result = await otherChannelOrder(shop, channel, { pizzas: 10, phone: WEBSITE_PHONE });
      expect(result).toMatchObject({ ok: true, status: 'received' });
    }
  });
});
