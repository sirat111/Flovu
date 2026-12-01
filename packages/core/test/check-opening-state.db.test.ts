import { checkOpeningState } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { TUESDAY_BEFORE_OPEN_BERLIN } from './helpers/quote-fixture.js';

// Oeffnungszustand fuer eine KI: geoeffnet bis wann (Uhrzeit des Restaurants) oder geschlossen bis wann (UTC, mit der
// Zeitzone des Restaurants zum Sprechen). Die Uhr wird hereingereicht, die Zeitzone kommt aus dem Restaurant, nie vom
// Aufrufer. Als Laufzeitrolle gegen echtes PostgreSQL. Erfundene Restaurants.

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
