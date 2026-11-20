import {
  archiveDeliveryZone,
  importDeliverySetup,
  readDeliveryZones,
  readOpeningHours,
  type ImportDeliverySetupResult,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { DeliveryZonesImportPlan, OpeningHoursImportPlan } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  HOURS_COUNTS,
  hoursPlan,
  NO_HOURS_COUNTS,
  NO_ZONES_COUNTS,
  OPEN_WEEKDAYS,
  week,
  windowAt,
  zoneAt,
  ZONES_COUNTS,
  zonesPlan,
} from './helpers/delivery-setup-import.js';

// Einrichtung von Lieferzonen und Öffnungszeiten aus dem Kunden-Ordner gegen echtes PostgreSQL als `fluvo_app`: nur
// in ein Restaurant ohne aktive Zone und ohne aktives Fenster, nur über die Kern-Befehle der Pflege (`createDeliveryZone`,
// `setOpeningDay`), mit deren Regeln und Einzelereignissen, Akteur `system`. Alles oder nichts in einem SAVEPOINT;
// der Probelauf hinterlässt nichts. Fehlt eine Datei (`null`), bleibt ihr Teil unberührt. Erfundene Orte.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000121';

const TABLES = ['delivery_zones', 'opening_hours', 'order_events', 'event_dispatch'] as const;
const nothing = Object.fromEntries(TABLES.map((t) => [t, 0]));

const FULL_COUNTS = { ...ZONES_COUNTS, ...HOURS_COUNTS };
const ZERO_COUNTS = { ...NO_ZONES_COUNTS, ...NO_HOURS_COUNTS };

interface EventRow {
  readonly type: string;
  readonly order_id: string | null;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
}

interface Plan {
  readonly zones: DeliveryZonesImportPlan | null;
  readonly hours: OpeningHoursImportPlan | null;
}

describe('importDeliverySetup', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function restaurant(label: string): Promise<string> {
    const tenant = await seedTenant(migrator, {
      name: `Testpizzeria Einrichtung ${label} (erfunden)`,
    });
    return tenant.id;
  }

  function run(tenantId: string, plan: Plan, apply: boolean): Promise<ImportDeliverySetupResult> {
    return withTenant(tenantId, (tx) => importDeliverySetup(tx, plan, deps, { apply }));
  }

  // Alle Zeilen des Restaurants, auch archivierte.
  async function rowCounts(tenantId: string): Promise<Record<string, number>> {
    return runAsTenant(migrator, tenantId, async () => {
      const counts: Record<string, number> = {};
      for (const table of TABLES) {
        const res = await migrator.query<{ n: string }>(
          `select count(*) as n from ${table} where tenant_id = $1`,
          [tenantId],
        );
        counts[table] = Number(res.rows[0]?.n ?? 0);
      }
      return counts;
    });
  }

  async function query<T extends object>(tenantId: string, text: string, params: unknown[] = []) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<T>(text, [tenantId, ...params]);
      return res.rows;
    });
  }

  function eventsOf(tenantId: string): Promise<EventRow[]> {
    return query<EventRow>(
      tenantId,
      'select type, order_id, actor, payload from order_events where tenant_id = $1 order by occurred_at, id',
    );
  }

  function typeCounts(events: readonly EventRow[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
    return counts;
  }

  function activeZones(tenantId: string) {
    return query<{
      id: string;
      name: string;
      postal_code: string | null;
      min_order_cents: number | null;
      delivery_fee_cents: number | null;
      delivery_time_minutes: number | null;
    }>(
      tenantId,
      `select id, name, postal_code, min_order_cents, delivery_fee_cents, delivery_time_minutes
         from delivery_zones where tenant_id = $1 and archived_at is null order by name`,
    );
  }

  function activeWindows(tenantId: string) {
    return query<{ weekday: number; open: string; close: string }>(
      tenantId,
      `select weekday, to_char(open_time, 'HH24:MI') as open, to_char(close_time, 'HH24:MI') as close
         from opening_hours where tenant_id = $1 and archived_at is null order by weekday, open_time`,
    );
  }

  describe('a full plan', () => {
    let tenantId: string;
    let result: ImportDeliverySetupResult;

    beforeAll(async () => {
      tenantId = await restaurant('Voll');
      result = await run(tenantId, { zones: zonesPlan(), hours: hoursPlan() }, true);
    });

    it('reports the counts of what it wrote', () => {
      expect(result).toEqual({ ok: true, applied: true, counts: FULL_COUNTS });
    });

    it('writes every zone with its postal code, amounts in cents and delivery time', async () => {
      expect((await activeZones(tenantId)).map(({ id: _id, ...zone }) => zone)).toEqual([
        {
          name: 'Beispielhausen',
          postal_code: '01069',
          min_order_cents: 2000,
          delivery_fee_cents: 0,
          delivery_time_minutes: null,
        },
        {
          name: 'Musterdorf',
          postal_code: '01067',
          min_order_cents: 1500,
          delivery_fee_cents: 250,
          delivery_time_minutes: 45,
        },
        {
          name: 'Testhausen Nord',
          postal_code: '01067',
          min_order_cents: 1200,
          delivery_fee_cents: 150,
          delivery_time_minutes: 30,
        },
      ]);
    });

    it('writes the windows of every open day and none for a day of rest', async () => {
      expect(await activeWindows(tenantId)).toEqual([
        { weekday: 1, open: '11:00', close: '14:00' },
        { weekday: 1, open: '17:00', close: '22:00' },
        { weekday: 2, open: '17:00', close: '23:30' },
        { weekday: 4, open: '11:00', close: '22:00' },
        { weekday: 5, open: '17:00', close: '01:00' },
        { weekday: 6, open: '12:00', close: '00:00' },
      ]);
    });

    it('is what the maintenance pages of the owner read', async () => {
      const zones = await withTenant(tenantId, (tx) => readDeliveryZones(tx));
      expect(zones.zones.map((z) => z.name).sort()).toEqual([
        'Beispielhausen',
        'Musterdorf',
        'Testhausen Nord',
      ]);
      const hours = await withTenant(tenantId, (tx) => readOpeningHours(tx, deps.now()));
      expect(hours.week.map((d) => d.windows.length)).toEqual([0, 2, 1, 0, 1, 1, 1]);
    });

    it('writes the same events as maintenance by hand, all by the system, and no summary', async () => {
      const events = await eventsOf(tenantId);
      expect(typeCounts(events)).toEqual({
        'delivery_zone.created': 3,
        'opening_hours.changed': 5,
      });
      expect(events.every((e) => e.actor === 'system' && e.order_id === null)).toBe(true);
      // Jedes Ereignis geht über denselben Schreibweg und damit in die Outbox.
      expect((await rowCounts(tenantId)).event_dispatch).toBe(events.length);
    });

    it('records one zone event per zone, without its name', async () => {
      const zones = await activeZones(tenantId);
      const logged = (await eventsOf(tenantId)).filter((e) => e.type === 'delivery_zone.created');
      expect(logged.map((e) => e.payload).sort(byZone)).toEqual(
        zones
          .map((z) => ({
            zone_id: z.id,
            postal_code: z.postal_code,
            delivery_time_minutes: z.delivery_time_minutes,
            delivery_fee_cents: z.delivery_fee_cents,
            min_order_cents: z.min_order_cents,
          }))
          .sort(byZone),
      );
      for (const e of logged) {
        for (const name of ['Musterdorf', 'Beispielhausen', 'Testhausen']) {
          expect(JSON.stringify(e.payload)).not.toContain(name);
        }
      }
    });

    it('records one change per open day, from no windows to the planned ones', async () => {
      const logged = (await eventsOf(tenantId)).filter((e) => e.type === 'opening_hours.changed');
      expect(logged.map((e) => e.payload['weekday']).sort()).toEqual([...OPEN_WEEKDAYS]);
      expect(logged.find((e) => e.payload['weekday'] === 1)?.payload).toEqual({
        weekday: 1,
        from: [],
        to: [
          { open: '11:00', close: '14:00' },
          { open: '17:00', close: '22:00' },
        ],
        confirmed_order_ids: [],
      });
    });

    it('refuses a second import into the filled restaurant', async () => {
      const before = await rowCounts(tenantId);
      expect(await run(tenantId, { zones: zonesPlan(), hours: hoursPlan() }, true)).toEqual({
        ok: false,
        error: 'delivery_setup_not_empty',
      });
      expect(await rowCounts(tenantId)).toEqual(before);
    });
  });

  it('leaves nothing behind after a dry run and reports the same counts', async () => {
    const tenantId = await restaurant('Probelauf');
    expect(await run(tenantId, { zones: zonesPlan(), hours: hoursPlan() }, false)).toEqual({
      ok: true,
      applied: false,
      counts: FULL_COUNTS,
    });
    expect(await rowCounts(tenantId)).toEqual(nothing);
    // Das Restaurant bleibt leer und nimmt danach den echten Import an.
    expect((await run(tenantId, { zones: zonesPlan(), hours: hoursPlan() }, true)).ok).toBe(true);
  });

  describe('a refusal by a core command', () => {
    // Raster der Lieferzeit im Restaurant: Schritt 15, höchstens 120 Minuten (Standard aus Migration 0020).
    function offRasterZones(): DeliveryZonesImportPlan {
      return {
        zones: [
          zoneAt(2, 'Musterdorf'),
          zoneAt(3, 'Beispielhausen', { delivery_time_minutes: 30 }),
          zoneAt(4, 'Testhausen Nord', { delivery_time_minutes: 25 }),
          zoneAt(5, 'Testhausen Süd', { delivery_time_minutes: 60 }),
        ],
      };
    }

    it('rolls back the zones before it and the opening hours, and names the row, in the dry run as well', async () => {
      const tenantId = await restaurant('Abseits Raster');
      for (const apply of [true, false]) {
        expect(await run(tenantId, { zones: offRasterZones(), hours: hoursPlan() }, apply)).toEqual(
          { ok: false, error: 'off_raster', source: { sheet: 'lieferzonen.csv', row: 4 } },
        );
        expect(await rowCounts(tenantId)).toEqual(nothing);
      }
    });

    it('refuses a delivery time above the longest one of the raster', async () => {
      const tenantId = await restaurant('Über Raster');
      const zones = { zones: [zoneAt(2, 'Musterdorf', { delivery_time_minutes: 135 })] };
      expect(await run(tenantId, { zones, hours: null }, true)).toEqual({
        ok: false,
        error: 'off_raster',
        source: { sheet: 'lieferzonen.csv', row: 2 },
      });
      expect(await rowCounts(tenantId)).toEqual(nothing);
    });

    it('rolls back the zones and the days before it when a window holds the end of the business day', async () => {
      const tenantId = await restaurant('Tagesgrenze');
      // Die Form des Plans kennt die Tagesgrenze des Restaurants nicht; erst `setOpeningDay` prüft sie.
      await runAsTenant(migrator, tenantId, async () => {
        await migrator.query(`update tenants set business_day_cutoff = '12:00' where id = $1`, [
          tenantId,
        ]);
      });
      const hours = week({
        1: [windowAt(2, '09:00', '11:00')],
        3: [windowAt(3, '09:00', '11:00'), windowAt(4, '11:30', '14:00')],
      });
      for (const apply of [true, false]) {
        expect(await run(tenantId, { zones: zonesPlan(), hours }, apply)).toEqual({
          ok: false,
          error: 'invalid_windows',
          source: { sheet: 'oeffnungszeiten.csv', row: 4 },
        });
        expect(await rowCounts(tenantId)).toEqual(nothing);
      }
    });
  });

  describe('a restaurant that is not empty', () => {
    it('refuses while an active zone exists, for either part of the plan', async () => {
      const tenantId = await restaurant('Zone vorhanden');
      await seedDeliveryZone(migrator, tenantId, { name: 'Altdorf', postalCode: '01099' });
      const before = await rowCounts(tenantId);
      for (const plan of [
        { zones: zonesPlan(), hours: hoursPlan() },
        { zones: null, hours: hoursPlan() },
        { zones: zonesPlan(), hours: null },
      ]) {
        for (const apply of [true, false]) {
          expect(await run(tenantId, plan, apply)).toEqual({
            ok: false,
            error: 'delivery_setup_not_empty',
          });
        }
      }
      expect(await rowCounts(tenantId)).toEqual(before);
      expect(before).toEqual({ ...nothing, delivery_zones: 1 });
    });

    it('refuses while an active window exists, for either part of the plan', async () => {
      const tenantId = await restaurant('Fenster vorhanden');
      await seedOpeningHours(migrator, tenantId, {
        weekday: 3,
        openTime: '11:00',
        closeTime: '14:00',
      });
      const before = await rowCounts(tenantId);
      for (const plan of [
        { zones: zonesPlan(), hours: hoursPlan() },
        { zones: zonesPlan(), hours: null },
        { zones: null, hours: hoursPlan() },
      ]) {
        expect(await run(tenantId, plan, true)).toEqual({
          ok: false,
          error: 'delivery_setup_not_empty',
        });
      }
      expect(await rowCounts(tenantId)).toEqual(before);
      expect(before).toEqual({ ...nothing, opening_hours: 1 });
    });

    it('does not count an archived zone, and its name is free again', async () => {
      const tenantId = await restaurant('Zone archiviert');
      const zoneId = await seedDeliveryZone(migrator, tenantId, {
        name: 'Musterdorf',
        postalCode: '01067',
      });
      const archived = await withTenant(tenantId, (tx) =>
        archiveDeliveryZone(tx, { role: 'owner', actor: OWNER, zone_id: zoneId }, deps),
      );
      expect(archived).toEqual({ ok: true, changed: true });

      expect(await run(tenantId, { zones: zonesPlan(), hours: hoursPlan() }, true)).toEqual({
        ok: true,
        applied: true,
        counts: FULL_COUNTS,
      });
      expect((await activeZones(tenantId)).map((z) => z.name)).toEqual([
        'Beispielhausen',
        'Musterdorf',
        'Testhausen Nord',
      ]);
      expect((await activeZones(tenantId)).map((z) => z.id)).not.toContain(zoneId);
    });

    it('does not count an archived window', async () => {
      const tenantId = await restaurant('Fenster archiviert');
      await seedOpeningHours(migrator, tenantId, {
        weekday: 3,
        openTime: '11:00',
        closeTime: '14:00',
      });
      await runAsTenant(migrator, tenantId, () =>
        migrator.query(`update opening_hours set archived_at = now() where tenant_id = $1`, [
          tenantId,
        ]),
      );
      expect(await run(tenantId, { zones: zonesPlan(), hours: hoursPlan() }, true)).toEqual({
        ok: true,
        applied: true,
        counts: FULL_COUNTS,
      });
      expect(await activeWindows(tenantId)).toHaveLength(HOURS_COUNTS.windows);
    });
  });

  describe('a missing file', () => {
    it('with only opening hours writes only the opening hours', async () => {
      const tenantId = await restaurant('Nur Zeiten');
      expect(await run(tenantId, { zones: null, hours: hoursPlan() }, true)).toEqual({
        ok: true,
        applied: true,
        counts: { ...NO_ZONES_COUNTS, ...HOURS_COUNTS },
      });
      expect(await activeZones(tenantId)).toEqual([]);
      expect(await activeWindows(tenantId)).toHaveLength(HOURS_COUNTS.windows);
      expect(typeCounts(await eventsOf(tenantId))).toEqual({ 'opening_hours.changed': 5 });
    });

    it('with only zones writes only the zones', async () => {
      const tenantId = await restaurant('Nur Zonen');
      expect(await run(tenantId, { zones: zonesPlan(), hours: null }, true)).toEqual({
        ok: true,
        applied: true,
        counts: { ...ZONES_COUNTS, ...NO_HOURS_COUNTS },
      });
      expect(await activeZones(tenantId)).toHaveLength(ZONES_COUNTS.zones);
      expect(await activeWindows(tenantId)).toEqual([]);
      expect(typeCounts(await eventsOf(tenantId))).toEqual({ 'delivery_zone.created': 3 });
    });

    it('with neither writes nothing and does not look at what the restaurant has', async () => {
      const empty = await restaurant('Nichts leer');
      const filled = await restaurant('Nichts gefüllt');
      await seedDeliveryZone(migrator, filled, { name: 'Altdorf', postalCode: '01099' });
      await seedOpeningHours(migrator, filled, {
        weekday: 3,
        openTime: '11:00',
        closeTime: '14:00',
      });
      for (const tenantId of [empty, filled]) {
        const before = await rowCounts(tenantId);
        for (const apply of [true, false]) {
          const result = await run(tenantId, { zones: null, hours: null }, apply);
          expect(result).toMatchObject({ ok: true, counts: ZERO_COUNTS });
        }
        expect(await rowCounts(tenantId)).toEqual(before);
      }
    });

    it('counts a file without open days as no open days', async () => {
      const tenantId = await restaurant('Nur Ruhetage');
      expect(await run(tenantId, { zones: null, hours: week({}) }, true)).toEqual({
        ok: true,
        applied: true,
        counts: ZERO_COUNTS,
      });
      expect(await rowCounts(tenantId)).toEqual(nothing);
    });
  });

  describe('a plan that does not fit its form', () => {
    it('throws for six days instead of seven and writes nothing', async () => {
      const tenantId = await restaurant('Sechs Tage');
      const hours = { days: hoursPlan().days.slice(1) };
      await expect(run(tenantId, { zones: zonesPlan(), hours }, true)).rejects.toThrow();
      expect(await rowCounts(tenantId)).toEqual(nothing);
    });

    it('throws for a negative amount and writes nothing', async () => {
      const tenantId = await restaurant('Negativ');
      const zones = {
        zones: [zoneAt(2, 'Musterdorf'), zoneAt(3, 'Beispielhausen', { min_order_cents: -100 })],
      };
      await expect(run(tenantId, { zones, hours: hoursPlan() }, true)).rejects.toThrow();
      expect(await rowCounts(tenantId)).toEqual(nothing);
    });
  });

  describe('two restaurants', () => {
    it('an import into A does not see the zone of the same name in B and leaves B unchanged', async () => {
      const a = await restaurant('A');
      const b = await restaurant('B');
      const bZone = await seedDeliveryZone(migrator, b, {
        name: 'Musterdorf',
        postalCode: '01067',
      });
      await seedOpeningHours(migrator, b, { weekday: 1, openTime: '11:00', closeTime: '14:00' });
      const readB = () =>
        withTenant(b, async (tx) => ({
          zones: (await readDeliveryZones(tx)).zones,
          week: (await readOpeningHours(tx, deps.now())).week,
          events: (await tx.execute<{ tenant_id: string }>(sql`select tenant_id from order_events`))
            .rows,
        }));
      const bBefore = { read: await readB(), rows: await rowCounts(b) };

      expect(await run(a, { zones: zonesPlan(), hours: hoursPlan() }, true)).toEqual({
        ok: true,
        applied: true,
        counts: FULL_COUNTS,
      });

      expect({ read: await readB(), rows: await rowCounts(b) }).toEqual(bBefore);
      expect(bBefore.read.zones.map((z) => z.id)).toEqual([bZone]);
      expect(bBefore.read.events).toEqual([]);

      const aEvents = await withTenant(
        a,
        async (tx) =>
          (await tx.execute<{ tenant_id: string }>(sql`select tenant_id from order_events`)).rows,
      );
      expect(aEvents).toHaveLength(ZONES_COUNTS.zones + OPEN_WEEKDAYS.length);
      expect(aEvents.every((e) => e.tenant_id === a)).toBe(true);
      const aZones = await withTenant(a, async (tx) => (await readDeliveryZones(tx)).zones);
      expect(aZones.map((z) => z.id)).not.toContain(bZone);
    });
  });
});

function byZone(x: Record<string, unknown>, y: Record<string, unknown>): number {
  return String(x['zone_id']).localeCompare(String(y['zone_id']));
}
