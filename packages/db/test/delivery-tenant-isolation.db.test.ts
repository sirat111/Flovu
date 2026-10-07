import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Zwei-Tenant-Test je neuer Stammdaten-Tabelle (Pflicht, Skill fluvo-multi-tenant) gegen echtes
// PostgreSQL als `fluvo_app`: A sieht nie Daten von B — Lesen UND Schreiben. `fluvo_app` darf diese
// Tabellen nur LESEN; der Schreibversuch scheitert ohnehin mit 42501 (Grants). Zusätzlich: dieselbe
// PLZ darf in beiden Tenants einer je eigenen Zone gehören (der Unique-Index ist je Tenant). Gesät
// wird als Eigentümer (`fluvo_migrator`) unter Tenant-Kontext (FORCE RLS). Rot aus dem richtigen Grund,
// solange Migration 0003 die Tabellen/RLS fehlen.

describe('delivery master-data tenant isolation (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let zoneA: string;
  let zoneB: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    zoneA = randomUUID();
    zoneB = randomUUID();

    async function seedSide(tenantId: string, zoneId: string): Promise<void> {
      await runAsTenant(migrator, tenantId, async () => {
        await migrator.query(
          `insert into delivery_zones (id, tenant_id, name, delivery_fee_cents, min_order_cents)
             values ($1, $2, 'Nord (erfunden)', 250, 1500)`,
          [zoneId, tenantId],
        );
        // Beide Tenants pflegen bewusst DIESELBE PLZ 99901.
        await migrator.query(
          `insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code, district)
             values ($1, $2, $3, '99901', null)`,
          [randomUUID(), tenantId, zoneId],
        );
        await migrator.query(
          `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
             values ($1, $2, 2, '11:00', '22:00')`,
          [randomUUID(), tenantId],
        );
        await migrator.query(
          `insert into closures (id, tenant_id, kind, date_from, date_to)
             values ($1, $2, 'ruhetag', '2026-12-24', '2026-12-24')`,
          [randomUUID(), tenantId],
        );
      });
    }
    await seedSide(tenantA.id, zoneA);
    await seedSide(tenantB.id, zoneB);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('two tenants may hold the same postal code, each in its own zone', () => {
    expect(zoneA).not.toBe(zoneB);
  });

  const COUNT = {
    delivery_zones: 'select count(*)::int as n from delivery_zones',
    delivery_zone_areas: 'select count(*)::int as n from delivery_zone_areas',
    opening_hours: 'select count(*)::int as n from opening_hours',
    closures: 'select count(*)::int as n from closures',
  } as const;

  it.each(Object.entries(COUNT))(
    'tenant A sees only its own rows in %s, never tenant B',
    async (_table, query) => {
      const a = await runAsTenant(app, tenantA.id, async () => {
        const res = await app.query<{ n: number }>(query);
        return res.rows[0]?.n ?? -1;
      });
      const b = await runAsTenant(app, tenantB.id, async () => {
        const res = await app.query<{ n: number }>(query);
        return res.rows[0]?.n ?? -1;
      });
      // Jede Seite sieht genau ihre eigene Zeile (je eine pro Tabelle).
      expect(a).toBe(1);
      expect(b).toBe(1);
    },
  );

  it("A cannot read B's zone by id (single-row lookup returns nothing)", async () => {
    const found = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(`select id from delivery_zones where id = $1`, [zoneB]);
      return res.rowCount;
    });
    expect(found).toBe(0);
  });

  it('A cannot insert any delivery row for tenant B (read-only grants → 42501)', async () => {
    const attempts: ReadonlyArray<readonly [string, string, readonly unknown[]]> = [
      [
        'delivery_zones',
        `insert into delivery_zones (id, tenant_id, name) values ($1, $2, 'Schmuggel (erfunden)')`,
        [randomUUID(), tenantB.id],
      ],
      [
        'delivery_zone_areas',
        `insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code) values ($1, $2, $3, '99901')`,
        [randomUUID(), tenantB.id, zoneB],
      ],
      [
        'opening_hours',
        `insert into opening_hours (id, tenant_id, weekday, open_time, close_time) values ($1, $2, 2, '11:00', '22:00')`,
        [randomUUID(), tenantB.id],
      ],
      [
        'closures',
        `insert into closures (id, tenant_id, kind, date_from, date_to) values ($1, $2, 'ruhetag', '2026-12-24', '2026-12-24')`,
        [randomUUID(), tenantB.id],
      ],
    ];
    for (const [, query, params] of attempts) {
      await expect(
        runAsTenant(app, tenantA.id, () => app.query(query, params as unknown[])),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  // Nachbesserung Phase 2 (Lueckenschluss, gruen erwartet): eine Bestellung darf keine FREMDE Zone
  // tragen. `fluvo_app` hat zwar INSERT auf `orders` (Belege sind append-only), aber der
  // zusammengesetzte FK `(tenant_id, delivery_zone_id) → delivery_zones` und RLS verhindern den Leak.
  async function insertOrderCode(
    actingTenantId: string,
    rowTenantId: string,
    zoneId: string,
  ): Promise<string | undefined> {
    return runAsTenant(app, actingTenantId, () =>
      app.query(
        `insert into orders
           (tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, delivery_zone_id)
         values ($1, $2, 'delivery', 'received', '2026-10-06', 'voice', 1500, 1750, $3)`,
        [rowTenantId, `T-${randomUUID().slice(0, 8)}`, zoneId],
      ),
    ).then(
      () => undefined,
      (e: unknown) => (e as { code?: string }).code,
    );
  }

  it("A cannot create an order in its own tenant that references B's zone (23503 FK or 42501 RLS)", async () => {
    const code = await insertOrderCode(tenantA.id, tenantA.id, zoneB);
    expect(['23503', '42501']).toContain(code);
  });

  it('A cannot create an order carrying tenant_id = B (42501 RLS)', async () => {
    const code = await insertOrderCode(tenantA.id, tenantB.id, zoneB);
    expect(code).toBe('42501');
  });
});
