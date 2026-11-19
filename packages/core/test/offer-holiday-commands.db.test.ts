// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei Anfragen wirklich
// nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import {
  addOfferHoliday,
  archiveOffer,
  removeOfferHoliday,
  type AddOfferHolidayResult,
  type RemoveOfferHolidayResult,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedDailyPriceOffer,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import type { AddOfferHolidayInput, RemoveOfferHolidayInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Feiertage fuer Angebote eintragen und entfernen (ADR 0065, Variante B), nur der Inhaber, als Laufzeitrolle gegen
// echtes PostgreSQL. Das Datum ist ein Geschaeftstag des Restaurants; eines vor dem laufenden Geschaeftstag wird nicht
// mehr eingetragen. Entfernen archiviert. Die Ereignisse tragen nur Kennung und Datum, nie die Bezeichnung (ADR 0052).
// Die Uhr ist hereingereicht. Erfundene Daten.

// November in Europe/Berlin ist UTC+1, die Tagesgrenze liegt per Vorgabe um 04:00. 2026-11-18 ist ein Mittwoch.
const WEDNESDAY_NOON = new Date('2026-11-18T11:00:00.000Z');
// Donnerstag 00:30 in Berlin: noch Geschaeftstag Mittwoch.
const THURSDAY_0030 = new Date('2026-11-18T23:30:00.000Z');
const TODAY = '2026-11-18';
const YESTERDAY = '2026-11-17';
const LOCK_WAIT_LIMIT_MS = 10_000;

interface Shop {
  readonly tenantId: string;
  readonly owner: string;
  readonly desk: string;
}

type StoredHoliday = {
  id: string;
  holiday_date: string;
  label: string | null;
  created_by: string;
  archived: boolean;
};

type StoredEvent = {
  type: string;
  actor: string;
  payload: unknown;
  idempotency_key: string | null;
};

describe('offer holidays: add and remove', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedShop(label: string): Promise<Shop> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Feiertage ${label} (erfunden)` });
    const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const desk = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    return { tenantId: tenant.id, owner: `user:${owner}`, desk: `user:${desk}` };
  }

  const asOwner = (shop: Shop) => ({ role: 'owner', actor: shop.owner }) as const;

  function add(
    shop: Shop,
    change: Partial<AddOfferHolidayInput> = {},
    now: Date = WEDNESDAY_NOON,
  ): Promise<AddOfferHolidayResult> {
    return withTenant(shop.tenantId, (tx) =>
      addOfferHoliday(
        tx,
        {
          ...asOwner(shop),
          holiday_date: '2026-12-25',
          label: '  Weihnachten  (erfunden) ',
          idempotency_key: `holiday-${randomUUID()}`,
          ...change,
        },
        fixedDeps(now),
      ),
    );
  }

  function remove(
    shop: Shop,
    holidayId: string,
    change: Partial<RemoveOfferHolidayInput> = {},
  ): Promise<RemoveOfferHolidayResult> {
    return withTenant(shop.tenantId, (tx) =>
      removeOfferHoliday(
        tx,
        { ...asOwner(shop), holiday_id: holidayId, ...change },
        fixedDeps(WEDNESDAY_NOON),
      ),
    );
  }

  async function added(shop: Shop, change: Partial<AddOfferHolidayInput> = {}): Promise<string> {
    const result = await add(shop, change);
    if (!result.ok) throw new Error(`test: holiday not added (${result.error})`);
    return result.holidayId;
  }

  async function storedHolidays(shop: Shop): Promise<StoredHoliday[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredHoliday>(
        `select id, holiday_date::text as holiday_date, label, created_by,
                archived_at is not null as archived
           from offer_holidays order by holiday_date, created_at, id`,
      );
      return res.rows;
    });
  }

  async function holidayEvents(shop: Shop): Promise<StoredEvent[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredEvent>(
        `select type, actor, payload, idempotency_key from order_events
          where type like 'offer_holiday.%' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  async function footprint(shop: Shop): Promise<string> {
    return JSON.stringify([await storedHolidays(shop), await holidayEvents(shop)]);
  }

  describe('add', () => {
    it('stores the date with a trimmed label and the owner, and records only id and date', async () => {
      const shop = await seedShop('Eintragen');
      const key = `holiday-${randomUUID()}`;
      const holidayId = await added(shop, { idempotency_key: key });
      expect(await storedHolidays(shop)).toEqual([
        {
          id: holidayId,
          holiday_date: '2026-12-25',
          label: 'Weihnachten (erfunden)',
          created_by: shop.owner.slice('user:'.length),
          archived: false,
        },
      ]);
      const events = await holidayEvents(shop);
      expect(events).toEqual([
        {
          type: 'offer_holiday.added',
          actor: shop.owner,
          payload: { holiday_id: holidayId, holiday_date: '2026-12-25' },
          idempotency_key: key,
        },
      ]);
      expect(JSON.stringify(events)).not.toContain('Weihnachten');
    });

    it('stores a blank label as none', async () => {
      const shop = await seedShop('Ohne Bezeichnung');
      await added(shop, { label: '   ' });
      await added(shop, { holiday_date: '2026-12-26', label: undefined });
      expect((await storedHolidays(shop)).map((h) => h.label)).toEqual([null, null]);
    });

    it('accepts the running business day, also after midnight before the day boundary', async () => {
      const shop = await seedShop('Heute');
      expect(await add(shop, { holiday_date: TODAY })).toMatchObject({ ok: true });
      const other = await seedShop('Heute nachts');
      expect(await add(other, { holiday_date: TODAY }, THURSDAY_0030)).toMatchObject({ ok: true });
    });

    it('accepts a date up to two years after the running business day and rejects a later one', async () => {
      const shop = await seedShop('Zu fern');
      expect(await add(shop, { holiday_date: '2028-11-18' })).toMatchObject({ ok: true });
      const before = await footprint(shop);
      expect(await add(shop, { holiday_date: '2028-11-19' })).toEqual({
        ok: false,
        error: 'date_too_far',
      });
      expect(await footprint(shop)).toBe(before);
    });

    it('rejects a date before the running business day and writes nothing', async () => {
      const shop = await seedShop('Vergangen');
      const before = await footprint(shop);
      expect(await add(shop, { holiday_date: YESTERDAY })).toEqual({
        ok: false,
        error: 'date_in_past',
      });
      expect(await add(shop, { holiday_date: YESTERDAY }, THURSDAY_0030)).toEqual({
        ok: false,
        error: 'date_in_past',
      });
      expect(await footprint(shop)).toBe(before);
    });

    it('rejects a second active entry on the same date and allows it again once removed', async () => {
      const shop = await seedShop('Doppelt');
      const first = await added(shop);
      const before = await footprint(shop);
      expect(await add(shop, { label: 'Anders (erfunden)' })).toEqual({
        ok: false,
        error: 'holiday_exists',
      });
      expect(await footprint(shop)).toBe(before);
      expect(await remove(shop, first)).toEqual({ ok: true, changed: true });
      expect(await add(shop)).toMatchObject({ ok: true });
    });

    it('lets only the owner add (forbidden for the counter) and checks the input', async () => {
      const shop = await seedShop('Rechte');
      const before = await footprint(shop);
      expect(await add(shop, { role: 'annahme', actor: shop.desk })).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect(await add(shop, { holiday_date: '2026-13-01' })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await add(shop, { label: 'x'.repeat(61) })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await footprint(shop)).toBe(before);
    });
  });

  describe('idempotency', () => {
    it('answers a repeat with the same key with the first entry, also after the day has passed', async () => {
      const shop = await seedShop('Wiederholung');
      const key = `holiday-${randomUUID()}`;
      const first = await add(shop, { holiday_date: TODAY, idempotency_key: key });
      const again = await add(shop, { holiday_date: TODAY, idempotency_key: key });
      const later = await add(
        shop,
        { holiday_date: TODAY, idempotency_key: key },
        new Date('2026-11-20T11:00:00.000Z'),
      );
      expect(first).toMatchObject({ ok: true });
      expect(again).toEqual(first);
      expect(later).toEqual(first);
      expect(await storedHolidays(shop)).toHaveLength(1);
      expect(await holidayEvents(shop)).toHaveLength(1);
    });

    it('answers the same key after the entry was removed with the first answer and enters nothing', async () => {
      const shop = await seedShop('Nach Entfernen');
      const key = `holiday-${randomUUID()}`;
      const first = await add(shop, { idempotency_key: key });
      if (!first.ok) throw new Error('test: holiday not added');
      expect(await remove(shop, first.holidayId)).toEqual({ ok: true, changed: true });
      expect(await add(shop, { idempotency_key: key })).toEqual(first);
      expect((await storedHolidays(shop)).map((h) => h.archived)).toEqual([true]);
      expect(await holidayEvents(shop)).toHaveLength(2);
    });

    it('rejects the same key with another date', async () => {
      const shop = await seedShop('Schluessel');
      const key = `holiday-${randomUUID()}`;
      await added(shop, { idempotency_key: key });
      const before = await footprint(shop);
      expect(await add(shop, { holiday_date: '2026-12-26', idempotency_key: key })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await footprint(shop)).toBe(before);
    });

    // Die erste Anfrage haelt ihre Transaktion nach dem Eintragen offen, bis die zweite nachweislich an ihr wartet
    // (`pg_blocking_pids`); so laufen beide wirklich gleichzeitig, ohne feste Wartezeit.
    async function race(
      shop: Shop,
      first: Partial<AddOfferHolidayInput>,
      second: Partial<AddOfferHolidayInput>,
    ): Promise<readonly [AddOfferHolidayResult, AddOfferHolidayResult]> {
      let holder = 0;
      let release: () => void = () => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holding: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        holding = resolve;
      });
      const running = withTenant(shop.tenantId, async (tx: Tx) => {
        const pid = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        holder = Number(pid.rows[0]?.pid ?? 0);
        const result = await addOfferHoliday(
          tx,
          { ...asOwner(shop), holiday_date: '2026-12-25', ...first },
          fixedDeps(WEDNESDAY_NOON),
        );
        holding();
        await released;
        return result;
      });
      await held;
      const later = add(shop, second);
      try {
        await untilBlockedBy(holder);
      } finally {
        release();
      }
      return [await running, await later] as const;
    }

    async function untilBlockedBy(holder: number): Promise<void> {
      const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
      while (Date.now() < deadline) {
        const res = await migrator.query<{ n: string }>(
          `select count(*)::text as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
          [holder],
        );
        if (Number(res.rows[0]?.n ?? '0') > 0) return;
        await new Promise((resolve) => setImmediate(resolve));
      }
      throw new Error(`test: no request waits on connection ${holder}`);
    }

    it('answers two concurrent requests with the same key with one entry', async () => {
      const shop = await seedShop('Gleichzeitig');
      const key = `holiday-${randomUUID()}`;
      const [first, second] = await race(shop, { idempotency_key: key }, { idempotency_key: key });
      expect(first).toMatchObject({ ok: true });
      expect(second).toEqual(first);
      expect(await storedHolidays(shop)).toHaveLength(1);
      expect(await holidayEvents(shop)).toHaveLength(1);
    });

    it('answers two concurrent entries for the same date with one entry and a typed rejection', async () => {
      const shop = await seedShop('Gleiches Datum');
      const [first, second] = await race(
        shop,
        { idempotency_key: `holiday-${randomUUID()}` },
        { idempotency_key: `holiday-${randomUUID()}` },
      );
      expect(first).toMatchObject({ ok: true });
      expect(second).toEqual({ ok: false, error: 'holiday_exists' });
      expect(await storedHolidays(shop)).toHaveLength(1);
    });
  });

  describe('remove', () => {
    it('sets the removal time once and never changes or clears it again', async () => {
      const shop = await seedShop('Entfernt bleibt');
      const holidayId = await added(shop);
      const removedAt = async () =>
        runAsTenant(reader, shop.tenantId, async () => {
          const res = await reader.query<{ at: string | null }>(
            `select archived_at::text as at from offer_holidays where id = $1`,
            [holidayId],
          );
          return res.rows[0]?.at ?? null;
        });
      expect(await remove(shop, holidayId)).toEqual({ ok: true, changed: true });
      const first = await removedAt();
      expect(first).not.toBeNull();
      const later = await withTenant(shop.tenantId, (tx) =>
        removeOfferHoliday(
          tx,
          { ...asOwner(shop), holiday_id: holidayId },
          fixedDeps(new Date('2026-11-25T11:00:00.000Z')),
        ),
      );
      expect(later).toEqual({ ok: true, changed: false });
      expect(await removedAt()).toBe(first);
    });

    it('archives the entry once, records id and date, and a second remove changes nothing', async () => {
      const shop = await seedShop('Entfernen');
      const holidayId = await added(shop);
      expect(await remove(shop, holidayId)).toEqual({ ok: true, changed: true });
      expect(await remove(shop, holidayId)).toEqual({ ok: true, changed: false });
      expect((await storedHolidays(shop)).map((h) => h.archived)).toEqual([true]);
      const events = await holidayEvents(shop);
      expect(events.map((e) => [e.type, e.payload])).toEqual([
        ['offer_holiday.added', { holiday_id: holidayId, holiday_date: '2026-12-25' }],
        ['offer_holiday.removed', { holiday_id: holidayId, holiday_date: '2026-12-25' }],
      ]);
      expect(JSON.stringify(events)).not.toContain('Weihnachten');
    });

    it('rejects an unknown entry, the counter and a wrong id', async () => {
      const shop = await seedShop('Entfernen abgelehnt');
      const holidayId = await added(shop);
      const before = await footprint(shop);
      expect(await remove(shop, randomUUID())).toEqual({ ok: false, error: 'not_found' });
      expect(await remove(shop, holidayId, { role: 'annahme', actor: shop.desk })).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect(await remove(shop, 'Weihnachten')).toEqual({ ok: false, error: 'invalid_input' });
      expect(await footprint(shop)).toBe(before);
    });

    it('removes a holiday without touching an offer for holidays, which stays removable', async () => {
      const shop = await seedShop('Ohne Angebot');
      const offerId = await seedDailyPriceOffer(migrator, shop.tenantId, {
        weekdays: [],
        holidays: true,
      });
      const holidayId = await added(shop);
      expect(await remove(shop, holidayId)).toEqual({ ok: true, changed: true });
      expect(
        await withTenant(shop.tenantId, (tx) =>
          archiveOffer(tx, { ...asOwner(shop), offer_id: offerId }, fixedDeps(WEDNESDAY_NOON)),
        ),
      ).toEqual({ ok: true, changed: true });
    });
  });

  describe('two restaurants', () => {
    it('B neither sees, removes nor blocks a holiday of A', async () => {
      const a = await seedShop('Mandant A');
      const b = await seedShop('Mandant B');
      const holidayA = await added(a);
      const beforeA = await footprint(a);
      expect(await remove(b, holidayA)).toEqual({ ok: false, error: 'not_found' });
      expect(await storedHolidays(b)).toEqual([]);
      expect(await footprint(a)).toBe(beforeA);
      expect(await add(b)).toMatchObject({ ok: true });
    });

    it('a key of A is no repeat in B', async () => {
      const a = await seedShop('Schluessel A');
      const b = await seedShop('Schluessel B');
      const key = `holiday-${randomUUID()}`;
      const inA = await add(a, { idempotency_key: key });
      const inB = await add(b, { idempotency_key: key });
      expect(inA).toMatchObject({ ok: true });
      expect(inB).toMatchObject({ ok: true });
      expect(inB).not.toEqual(inA);
    });
  });
});
