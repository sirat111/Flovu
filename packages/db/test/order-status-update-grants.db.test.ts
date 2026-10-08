import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// ANFORDERUNG GEAENDERT, ADR 0022 (AP-023). Dieser Beleg-/Spalten-Grant-Test hiess frueher „nur
// `status` ist aenderbar" (AP-022, ADR 0021). Mit dem Fassungsmodell (FA-11, K5 Runde 57) wird der
// Kopf `orders` zur materialisierten Projektion der gueltigen Fassung: die Laufzeitrolle `fluvo_app`
// darf jetzt eine ERWEITERTE, weiterhin spaltenbeschraenkte Liste aendern — `status`,
// `current_revision`, `order_type`, `subtotal_cents`, `total_cents`, `delivery_fee_cents`,
// `delivery_zone_id`. Die ECHTEN Belegspalten (`order_number`, `business_date`, `created_at`,
// `channel`, `idempotency_key`, `is_test`, `id`, `tenant_id`) bleiben fuer `fluvo_app` unveraenderlich;
// `DELETE` auf `orders`/`order_items` bleibt verboten; `order_items`-Zeilen bleiben unveraenderlich
// (append-only — eine Aenderung FUEGT eine Fassung an). Zusaetzlich: `order_customer_details` gibt neben
// `end_reason_note` nun `note` und die `delivery_*`-Felder frei (Klasse a, DSGVO-loeschbar — kein
// Beleg), `contact_name`/`contact_phone` bleiben unveraenderlich.
//
// ROT AUS DEM RICHTIGEN GRUND: Die erweiterte Grant-Liste kommt erst mit Migration 0006 (Phase 3).
// Bis dahin hat `fluvo_app` auf den neuen Projektionsspalten KEIN UPDATE (has_column_privilege = false)
// und ein Laufzeit-UPDATE scheitert mit 42501 — genau diese Erwartungen sind hier rot.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';

// Projektionsspalten der gueltigen Fassung — ab ADR 0022 per Laufzeitrolle aenderbar.
const ORDERS_UPDATABLE = [
  'status',
  'current_revision',
  'order_type',
  'subtotal_cents',
  'total_cents',
  'delivery_fee_cents',
  'delivery_zone_id',
] as const;
// Echte Belegspalten + Schluessel — bleiben unveraenderlich.
const ORDERS_NOT_UPDATABLE = [
  'order_number',
  'business_date',
  'created_at',
  'channel',
  'idempotency_key',
  'is_test',
  'id',
  'tenant_id',
] as const;

// Klasse-a-Felder der Aenderung (ADR 0022 Punkt 4) — aenderbar, weil kein Beleg (DSGVO-loeschbar).
const DETAILS_UPDATABLE = [
  'end_reason_note',
  'note',
  'delivery_street',
  'delivery_house_number',
  'delivery_postal_code',
  'delivery_city_district',
  'delivery_floor',
] as const;
const DETAILS_NOT_UPDATABLE = ['contact_name', 'contact_phone'] as const;

async function seedBareOrder(migrator: Client, tenantId: string): Promise<string> {
  const orderId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, business_date, channel,
          subtotal_cents, total_cents)
       values ($1, $2, '1', 'pickup', 'received', current_date, 'manual', 795, 795)`,
      [orderId, tenantId],
    );
  });
  return orderId;
}

describe('orders column-level UPDATE grants after ADR 0022 (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function colPriv(table: string, column: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_column_privilege($1, $2, $3, 'UPDATE') as has`,
      [APP_ROLE, `public.${table}`, column],
    );
    return res.rows[0]?.has ?? false;
  }

  it.each(ORDERS_UPDATABLE)(
    'fluvo_app MAY UPDATE orders.%s (projection of the valid revision)',
    async (column) => {
      expect(await colPriv('orders', column)).toBe(true);
    },
  );

  it.each(ORDERS_NOT_UPDATABLE)(
    'fluvo_app may NOT UPDATE beleg column orders.%s',
    async (column) => {
      expect(await colPriv('orders', column)).toBe(false);
    },
  );

  it.each(DETAILS_UPDATABLE)(
    'fluvo_app MAY UPDATE order_customer_details.%s (class a, no beleg)',
    async (column) => {
      expect(await colPriv('order_customer_details', column)).toBe(true);
    },
  );

  it.each(DETAILS_NOT_UPDATABLE)(
    'fluvo_app may NOT UPDATE order_customer_details.%s',
    async (column) => {
      expect(await colPriv('order_customer_details', column)).toBe(false);
    },
  );

  it('fluvo_app may NEVER UPDATE order_items (append-only: an amend INSERTs a new revision)', async () => {
    // Keine einzige Spalte von order_items ist per Laufzeitrolle aenderbar.
    for (const column of [
      'quantity',
      'unit_price_cents',
      'line_total_cents',
      'revision',
      'item_name_snapshot',
    ] as const) {
      expect(await colPriv('order_items', column)).toBe(false);
    }
  });

  it('fluvo_app may NOT DELETE from orders or order_items', async () => {
    for (const table of ['orders', 'order_items'] as const) {
      const res = await migrator.query<{ has: boolean }>(
        `select has_table_privilege($1, $2, 'DELETE') as has`,
        [APP_ROLE, `public.${table}`],
      );
      expect(res.rows[0]?.has ?? false).toBe(false);
    }
  });
});

describe('orders projection columns are updatable at runtime, beleg columns are not (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    orderId = await seedBareOrder(migrator, tenant.id);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('allows UPDATE of total_cents (projection of the valid revision)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set total_cents = 1000 where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
  });

  it('allows UPDATE of order_type (set with the current order type on an amend)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set order_type = 'delivery' where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
  });

  it('allows UPDATE of current_revision', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set current_revision = 2 where id = $1`, [orderId]),
      ),
    ).resolves.toBeDefined();
  });

  it('denies UPDATE of order_number (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set order_number = '999' where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies UPDATE of business_date (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set business_date = current_date where id = $1`, [orderId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on orders (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () => app.query(`delete from orders where id = $1`, [orderId])),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
