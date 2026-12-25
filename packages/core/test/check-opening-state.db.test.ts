import { checkOpeningState, closeBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { TUESDAY_BEFORE_OPEN_BERLIN } from './helpers/quote-fixture.js';

// Oeffnungszustand fuer eine KI: geoeffnet bis wann (Uhrzeit des Restaurants) oder geschlossen bis wann (UTC, mit der
// Zeitzone des Restaurants zum Sprechen). Die Uhr wird hereingereicht, die Zeitzone kommt aus dem Restaurant, nie vom
// Aufrufer. Ein abgeschlossener Geschaeftstag zaehlt wie geschlossen, denn eine Bestellung naehme er nicht mehr an (Q50).
// Als Laufzeitrolle gegen echtes PostgreSQL. Erfundene Restaurants.

const TUESDAY = 2;

let migrator: DbClient;

async function restaurant(label: string, timezone: string, hours: boolean): Promise<string> {
  const tenant = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)`, timezone });
  if (hours) {
    await seedOpeningHours(migrator, tenant.id, {
      weekday: TUESDAY,
      openTime: '11:00',
      closeTime: '22:00',
    });
  }
  return tenant.id;
}

function state(tenantId: string, now: Date) {
  return withTenant(tenantId, (tx) => checkOpeningState(tx, { now }));
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('checkOpeningState', () => {
  it('says open until the end of the running window', async () => {
    const t = await restaurant('Offen', 'Europe/Berlin', true);
    expect(await state(t, TUESDAY_NOON_BERLIN)).toEqual({
      outcome: 'open',
      next_step: 'proceed',
      open_until: '22:00',
    });
  });

  it('says closed with the next opening in UTC and the zone of the restaurant', async () => {
    const t = await restaurant('Noch zu', 'Europe/Berlin', true);
    expect(await state(t, TUESDAY_BEFORE_OPEN_BERLIN)).toEqual({
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: '2026-10-06T09:00:00.000Z',
      timezone: 'Europe/Berlin',
    });
  });

  it('says closed without a next opening when no hours are maintained', async () => {
    const t = await restaurant('Ohne Zeiten', 'Europe/Berlin', false);
    expect(await state(t, TUESDAY_NOON_BERLIN)).toEqual({
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: null,
      timezone: 'Europe/Berlin',
    });
  });

  it('reads the hours in the time zone of the restaurant', async () => {
    // 06:00 UTC: 08:00 in Berlin (vor dem Fenster), 15:00 in Tokio (im Fenster).
    const berlin = await restaurant('Zeitzone Berlin', 'Europe/Berlin', true);
    const tokyo = await restaurant('Zeitzone Tokio', 'Asia/Tokyo', true);
    expect(await state(berlin, TUESDAY_BEFORE_OPEN_BERLIN)).toMatchObject({ outcome: 'closed' });
    expect(await state(tokyo, TUESDAY_BEFORE_OPEN_BERLIN)).toEqual({
      outcome: 'open',
      next_step: 'proceed',
      open_until: '22:00',
    });
  });
});

describe('checkOpeningState after the day was closed', () => {
  const SATURDAY = 6;
  const SUNDAY = 0;
  const OWNER_ID = '7e57e57e-0000-4000-8000-0000000000e4';
  // Samstag, 2026-10-10, Sommerzeit (UTC+2).
  const SAT_1500 = new Date('2026-10-10T13:00:00.000Z');
  const SAT_2230 = new Date('2026-10-10T20:30:00.000Z');
  const SUN_0130 = new Date('2026-10-10T23:30:00.000Z');
  const SUN_1200 = new Date('2026-10-11T10:00:00.000Z');
  const SUNDAY_OPENING = '2026-10-11T09:00:00.000Z';

  // Samstags mittags und abends bis nach Mitternacht, sonntags ab 11:00; der Geschaeftstag endet um 04:00.
  async function weekend(label: string): Promise<string> {
    const { id } = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)` });
    for (const window of [
      { weekday: SATURDAY, openTime: '11:00', closeTime: '14:00' },
      { weekday: SATURDAY, openTime: '17:00', closeTime: '02:00' },
      { weekday: SUNDAY, openTime: '11:00', closeTime: '22:00' },
    ]) {
      await seedOpeningHours(migrator, id, window);
    }
    return id;
  }

  async function closeSaturday(tenantId: string, now: Date): Promise<void> {
    const closed = await withTenant(tenantId, (tx) =>
      closeBusinessDay(
        tx,
        {
          business_date: '2026-10-10',
          closed_by: OWNER_ID,
          role: 'owner',
          actor: `user:${OWNER_ID}`,
        },
        fixedDeps(now),
      ),
    );
    expect(closed).toMatchObject({ ok: true });
  }

  const closedUntilSunday = {
    outcome: 'closed',
    next_step: 'inform_closed',
    reopens_at: SUNDAY_OPENING,
    timezone: 'Europe/Berlin',
  };

  it('is closed inside the running window, also after midnight, until the next day opens', async () => {
    const t = await weekend('Tag zu');
    expect(await state(t, SAT_2230)).toMatchObject({ outcome: 'open', open_until: '02:00' });
    await closeSaturday(t, SAT_2230);
    expect(await state(t, SAT_2230)).toEqual(closedUntilSunday);
    expect(await state(t, SUN_0130)).toEqual(closedUntilSunday);
    expect(await state(t, SUN_1200)).toMatchObject({ outcome: 'open', open_until: '22:00' });
  });

  it('does not promise the evening window of a day closed in the lunch break', async () => {
    const t = await weekend('Mittags zu');
    expect(await state(t, SAT_1500)).toMatchObject({ reopens_at: '2026-10-10T15:00:00.000Z' });
    await closeSaturday(t, SAT_1500);
    expect(await state(t, SAT_1500)).toEqual(closedUntilSunday);
  });

  it('two restaurants: the closing of A leaves B open', async () => {
    const a = await weekend('Tag zu A');
    const b = await weekend('Tag zu B');
    await closeSaturday(a, SAT_2230);
    expect(await state(a, SAT_2230)).toMatchObject({ outcome: 'closed' });
    expect(await state(b, SAT_2230)).toMatchObject({ outcome: 'open' });
  });
});
