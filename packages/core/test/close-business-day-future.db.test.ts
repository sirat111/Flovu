import { closeBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Abschliessen laesst sich nur der laufende oder ein vergangener Geschaeftstag (FA-16): Ein kuenftiger Tag hat
// noch keine Zahlen, und sein Abschluss wuerde jede spaetere Bestellung dieses Tages sperren (Q50). „Heute" ist
// der Geschaeftstag des Restaurants nach Zeitzone und Tagesgrenze, nicht der Kalendertag der Uhr.

const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000931';
const OWNER = `user:${OWNER_UUID}`;

// Europe/Berlin im November (UTC+1), Tagesgrenze 04:00.
const SUN_EVENING = new Date('2026-11-08T19:00:00.000Z'); // So 20:00, Geschaeftstag Sonntag
const MON_BEFORE_CUTOFF = new Date('2026-11-09T02:00:00.000Z'); // Mo 03:00, noch Geschaeftstag Sonntag

describe('closeBusinessDay and a day that has not begun', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const close = (tenantId: string, businessDate: string, now: Date) =>
    withTenant(tenantId, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: businessDate, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        fixedDeps(now),
      ),
    );

  async function written(tenantId: string): Promise<{ closings: number; events: number }> {
    return runAsTenant(migrator, tenantId, async () => {
      const closings = await migrator.query(`select 1 from business_day_closings`);
      const events = await migrator.query(
        `select 1 from order_events where type = 'business_day.closed'`,
      );
      return { closings: closings.rows.length, events: events.rows.length };
    });
  }

  it('rejects tomorrow with future_day and writes nothing, no event', async () => {
    const tenant = await seedTenant(migrator);
    expect(await close(tenant.id, '2026-11-09', SUN_EVENING)).toEqual({
      ok: false,
      error: 'future_day',
    });
    expect(await written(tenant.id)).toEqual({ closings: 0, events: 0 });
  });

  it('rejects a day far ahead', async () => {
    const tenant = await seedTenant(migrator);
    expect(await close(tenant.id, '2099-01-15', SUN_EVENING)).toEqual({
      ok: false,
      error: 'future_day',
    });
  });

  it('closes today and yesterday', async () => {
    const tenant = await seedTenant(migrator);
    expect(await close(tenant.id, '2026-11-08', SUN_EVENING)).toMatchObject({
      ok: true,
      changed: true,
    });
    expect(await close(tenant.id, '2026-11-07', SUN_EVENING)).toMatchObject({
      ok: true,
      changed: true,
    });
  });

  it('before the day boundary the calendar day is still the future: Monday 03:00 cannot close Monday', async () => {
    const tenant = await seedTenant(migrator);
    expect(await close(tenant.id, '2026-11-09', MON_BEFORE_CUTOFF)).toEqual({
      ok: false,
      error: 'future_day',
    });
    expect(await close(tenant.id, '2026-11-08', MON_BEFORE_CUTOFF)).toMatchObject({ ok: true });
  });

  it('today follows the time zone of the restaurant', async () => {
    // 2026-11-08T19:00Z ist in Auckland (UTC+13) schon Montag 08:00.
    const tenant = await seedTenant(migrator, { timezone: 'Pacific/Auckland' });
    expect(await close(tenant.id, '2026-11-09', SUN_EVENING)).toMatchObject({ ok: true });
    expect(await close(tenant.id, '2026-11-10', SUN_EVENING)).toEqual({
      ok: false,
      error: 'future_day',
    });
  });

  it('the annahme is told forbidden, not whether the day lies ahead', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: '2099-01-15', role: 'annahme', actor: OWNER, closed_by: OWNER_UUID },
        fixedDeps(SUN_EVENING),
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
  });
});
