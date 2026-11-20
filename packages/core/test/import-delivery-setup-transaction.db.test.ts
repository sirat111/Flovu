import { createDeliveryZone, importDeliverySetup, setPickupTime } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { DeliveryZonesImportPlan } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  HOURS_COUNTS,
  hoursPlan,
  zoneAt,
  ZONES_COUNTS,
  zonesPlan,
} from './helpers/delivery-setup-import.js';

// Die Einrichtung läuft in der Transaktion des Aufrufers (wie `pnpm onboard` sie mit Karte und Stammdaten teilt). Ihr
// SAVEPOINT rollt bei Ablehnung oder Probelauf nur ihren eigenen Teil zurück: Was der Aufrufer davor geschrieben hat,
// bleibt, und die Transaktion bleibt benutzbar. Wirft der Aufrufer danach, ist auch die Einrichtung weg. Gegen echtes
// PostgreSQL als `fluvo_app`, erfundene Orte.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000122';
const owner = { role: 'owner', actor: OWNER } as const;

// Standard der Abholzeit aus Migration 0020; 30 liegt auf dem Abhol-Raster (Schritt 10, höchstens 60).
const DEFAULT_PICKUP = 20;
const OUTER_PICKUP = 30;

// Die dritte Zone liegt nicht auf dem Raster der Lieferzeit (Schritt 15).
function refusedZones(): DeliveryZonesImportPlan {
  return {
    zones: [
      zoneAt(2, 'Musterdorf'),
      zoneAt(3, 'Beispielhausen', { delivery_time_minutes: 30 }),
      zoneAt(4, 'Testhausen Nord', { delivery_time_minutes: 25 }),
    ],
  };
}

describe('importDeliverySetup inside the transaction of its caller', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function restaurant(label: string): Promise<string> {
    const tenant = await seedTenant(migrator, {
      name: `Testpizzeria Transaktion ${label} (erfunden)`,
    });
    return tenant.id;
  }

  async function state(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const zones = await migrator.query<{ name: string }>(
        `select name from delivery_zones where tenant_id = $1 order by name`,
        [tenantId],
      );
      const windows = await migrator.query<{ n: string }>(
        `select count(*) as n from opening_hours where tenant_id = $1`,
        [tenantId],
      );
      const events = await migrator.query<{ type: string }>(
        `select type from order_events where tenant_id = $1 order by type`,
        [tenantId],
      );
      const pickup = await migrator.query<{ pickup_time_minutes: number }>(
        `select pickup_time_minutes from tenants where id = $1`,
        [tenantId],
      );
      return {
        zones: zones.rows.map((r) => r.name),
        windows: Number(windows.rows[0]?.n ?? 0),
        events: events.rows.map((r) => r.type),
        pickup: pickup.rows[0]?.pickup_time_minutes,
      };
    });
  }

  it('keeps what the caller wrote before a refusal, and the transaction goes on', async () => {
    const tenantId = await restaurant('Ablehnung');
    const after = await withTenant(tenantId, async (tx) => {
      const before = await setPickupTime(tx, { ...owner, pickup_time_minutes: OUTER_PICKUP });
      expect(before).toEqual({ ok: true, changed: true });
      const refused = await importDeliverySetup(
        tx,
        { zones: refusedZones(), hours: hoursPlan() },
        deps,
        { apply: true },
      );
      // Ein Befehl in derselben Transaktion nach der Ablehnung: Sie ist nicht abgebrochen.
      const later = await createDeliveryZone(
        tx,
        {
          ...owner,
          name: 'Nachdorf',
          postal_code: '01097',
          delivery_time_minutes: 30,
          delivery_fee_cents: 200,
          min_order_cents: 1000,
        },
        deps,
      );
      return { refused, later: later.ok };
    });

    expect(after).toEqual({
      refused: { ok: false, error: 'off_raster', source: { sheet: 'lieferzonen.csv', row: 4 } },
      later: true,
    });
    expect(await state(tenantId)).toEqual({
      zones: ['Nachdorf'],
      windows: 0,
      events: ['delivery_zone.created', 'pickup_time.changed'],
      pickup: OUTER_PICKUP,
    });
  });

  it('keeps what the caller wrote before a dry run', async () => {
    const tenantId = await restaurant('Probelauf');
    const result = await withTenant(tenantId, async (tx) => {
      await setPickupTime(tx, { ...owner, pickup_time_minutes: OUTER_PICKUP });
      return importDeliverySetup(tx, { zones: zonesPlan(), hours: hoursPlan() }, deps, {
        apply: false,
      });
    });
    expect(result).toEqual({
      ok: true,
      applied: false,
      counts: { ...ZONES_COUNTS, ...HOURS_COUNTS },
    });
    expect(await state(tenantId)).toEqual({
      zones: [],
      windows: 0,
      events: ['pickup_time.changed'],
      pickup: OUTER_PICKUP,
    });
  });

  it('is gone with everything else when the caller throws after it', async () => {
    const tenantId = await restaurant('Aufrufer wirft');
    const failure = new Error('Testaufbau: Der Aufrufer scheitert nach dem Import');
    await expect(
      withTenant(tenantId, async (tx) => {
        await setPickupTime(tx, { ...owner, pickup_time_minutes: OUTER_PICKUP });
        const imported = await importDeliverySetup(
          tx,
          { zones: zonesPlan(), hours: hoursPlan() },
          deps,
          { apply: true },
        );
        expect(imported).toMatchObject({ ok: true, applied: true });
        throw failure;
      }),
    ).rejects.toThrow(failure.message);
    expect(await state(tenantId)).toEqual({
      zones: [],
      windows: 0,
      events: [],
      pickup: DEFAULT_PICKUP,
    });
  });
});
