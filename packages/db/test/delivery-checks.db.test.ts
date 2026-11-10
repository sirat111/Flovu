import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { seedDeliveryZone } from './helpers/seed-delivery.js';

// CHECK-Invarianten der Stammdaten-Tabellen (Migration 0003): Wochentag 0–6, Beträge ≥ 0,
// `closures.kind` nur aus der Literal-Liste. Gesät wird als Eigentümer (`fluvo_migrator`) unter
// Tenant-Kontext (FORCE RLS bleibt aktiv). 23514 = check_violation.

async function insertErrorCode(
  migrator: Client,
  tenantId: string,
  run: () => Promise<unknown>,
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, run).then(
    () => undefined,
    (e: unknown) => (e as { code?: string }).code,
  );
}

describe('delivery master-data CHECK constraints (23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let zoneId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Pruef (erfunden)' });
    zoneId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into delivery_zones (id, tenant_id, name, delivery_fee_cents, min_order_cents)
           values ($1, $2, 'Anker-Zone (erfunden)', 250, 1500)`,
        [zoneId, tenant.id],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('delivery_zones.delivery_fee_cents = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into delivery_zones (id, tenant_id, name, delivery_fee_cents) values ($1, $2, 'X', -1)`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });

  // ADR 0053: die PLZ der Zone wie im Schema — mindestens ein Zeichen, das kein Leerraum ist (gleich welcher Art),
  // hoechstens 20 Zeichen; NULL bleibt erlaubt (Altbestand).
  it.each([
    ['blanks only', '   '],
    ['empty', ''],
    ['a tab only', '\t'],
    ['a line break only', '\n'],
    ['a no-break space only', '\u00a0'],
    ['an ideographic space only', '\u3000'],
    ['longer than 20 characters', '9'.repeat(21)],
  ])('delivery_zones.postal_code %s is rejected', async (_label, postalCode) => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into delivery_zones (id, tenant_id, name, postal_code) values ($1, $2, $3, $4)`,
        [randomUUID(), tenant.id, `PLZ-Pruefung ${randomUUID()} (erfunden)`, postalCode],
      ),
    );
    expect(code).toBe('23514');
  });

  it.each([
    ['exactly 20 characters', '9'.repeat(20)],
    ['NULL', null],
  ])('delivery_zones.postal_code with %s is accepted', async (_label, postalCode) => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into delivery_zones (id, tenant_id, name, postal_code) values ($1, $2, $3, $4)`,
        [randomUUID(), tenant.id, `PLZ-Pruefung ${randomUUID()} (erfunden)`, postalCode],
      ),
    );
    expect(code).toBeUndefined();
  });

  it('delivery_zones.min_order_cents = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into delivery_zones (id, tenant_id, name, min_order_cents) values ($1, $2, 'X', -1)`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });

  it('opening_hours.weekday = 7 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
           values ($1, $2, 7, '11:00', '22:00')`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });

  it('opening_hours.weekday = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
           values ($1, $2, -1, '11:00', '22:00')`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });

  it('opening_hours.weekday 0 and 6 are accepted (both ends of the range)', async () => {
    await expect(
      runAsTenant(migrator, tenant.id, async () => {
        await migrator.query(
          `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
             values ($1, $2, 0, '11:00', '22:00')`,
          [randomUUID(), tenant.id],
        );
        await migrator.query(
          `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
             values ($1, $2, 6, '11:00', '22:00')`,
          [randomUUID(), tenant.id],
        );
      }),
    ).resolves.toBeUndefined();
  });

  it('closures.kind outside the literal list is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into closures (id, tenant_id, kind, date_from, date_to)
           values ($1, $2, 'holiday', '2026-10-06', '2026-10-06')`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });

  // Die Sonderzeiten sind AN DIE ART gekoppelt — am DB-Boden, nicht nur in Zod.
  // `sonderzeit` BRAUCHT beide Zeiten; die uebrigen Arten DUERFEN keine haben (CHECK, 23514).
  it('closures sonderzeit WITHOUT special_open is rejected (coupling CHECK)', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into closures (id, tenant_id, kind, date_from, date_to, special_open, special_close)
           values ($1, $2, 'sonderzeit', '2026-10-06', '2026-10-06', null, null)`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });

  it('closures ruhetag WITH special_open set is rejected (coupling CHECK)', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into closures (id, tenant_id, kind, date_from, date_to, special_open, special_close)
           values ($1, $2, 'ruhetag', '2026-10-06', '2026-10-06', '20:00', null)`,
        [randomUUID(), tenant.id],
      ),
    );
    expect(code).toBe('23514');
  });
});

// Der Unique-Index auf `delivery_zone_areas` muss NORMALISIERT eindeutig sein
// (PLZ ohne Leerzeichen, Ortsteil trim + Kleinschreibung) — sonst entstehen genau die mehrdeutigen
// Pflege-Saetze, die `resolveDeliveryZone` erst muehsam entschaerft. Die beiden „zweiten Inserts"
// lehnt der Index mit 23505 (unique_violation) ab. Der Index ist je Tenant: identische Saetze in zwei
// Tenants bleiben ok.
describe('delivery_zone_areas unique index is normalised (23505)', () => {
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let zoneA: string;
  let zoneB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Norm-A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Norm-B (erfunden)' });
    zoneA = await seedDeliveryZone(migrator, tenantA.id, { name: 'Norm-Zone-A (erfunden)' });
    zoneB = await seedDeliveryZone(migrator, tenantB.id, { name: 'Norm-Zone-B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertArea(
    tenantId: string,
    zoneId: string,
    postalCode: string,
    district: string | null,
  ): Promise<string | undefined> {
    return insertErrorCode(migrator, tenantId, () =>
      migrator.query(
        `insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code, district)
           values ($1, $2, $3, $4, $5)`,
        [randomUUID(), tenantId, zoneId, postalCode, district],
      ),
    );
  }

  it('rejects a second district that differs only in case and trailing space (Mitte vs "mitte ")', async () => {
    expect(await insertArea(tenantA.id, zoneA, '99901', 'Mitte')).toBeUndefined();
    // Dieselbe PLZ/Ortsteil normalisiert → zweiter Satz ist ein Duplikat.
    expect(await insertArea(tenantA.id, zoneA, '99901', 'mitte ')).toBe('23505');
  });

  it('rejects a second postal code that differs only in an inner space (99901 vs "999 01")', async () => {
    expect(await insertArea(tenantA.id, zoneA, '99901', null)).toBeUndefined();
    expect(await insertArea(tenantA.id, zoneA, '999 01', null)).toBe('23505');
  });

  it('allows the identical normalised set in two different tenants (index is per tenant)', async () => {
    expect(await insertArea(tenantA.id, zoneA, '99902', 'Mitte')).toBeUndefined();
    expect(await insertArea(tenantB.id, zoneB, '99902', 'Mitte')).toBeUndefined();
  });
});
