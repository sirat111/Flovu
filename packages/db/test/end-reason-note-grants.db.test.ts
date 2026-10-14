import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasColumnUpdatePrivilege } from './helpers/grants.js';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Migration 0005: Der eigene Grund-Freitext
// (nur bei Kategorie `sonstiges`, Klasse a, ≤ 200) liegt in `order_customer_details.end_reason_note`.
// Die Laufzeitrolle darf GENAU diese Spalte per UPDATE setzen — spaltenbeschraenktes
// `GRANT UPDATE (end_reason_note)`. Die uebrigen Klasse-a-Felder (z. B. `contact_name`) bleiben
// unveraenderlich (append-only Beleg; Loeschung laeuft als ganze Zeile ueber den Betreiber-Pfad).

async function seedOrderWithDetails(
  migrator: Client,
  tenantId: string,
): Promise<{ orderId: string }> {
  const orderId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, business_date, channel,
          subtotal_cents, total_cents)
       values ($1, $2, '1', 'pickup', 'received', current_date, 'manual', 795, 795)`,
      [orderId, tenantId],
    );
    await migrator.query(
      `insert into order_customer_details (order_id, tenant_id, contact_name)
       values ($1, $2, 'Testkunde (erfunden)')`,
      [orderId, tenantId],
    );
  });
  return { orderId };
}

describe('order_customer_details.end_reason_note column and grant', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('end_reason_note column exists', async () => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.columns
        where table_schema = 'public' and table_name = 'order_customer_details'
          and column_name = 'end_reason_note'`,
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  function colPriv(column: string): Promise<boolean> {
    return hasColumnUpdatePrivilege(migrator, 'order_customer_details', column);
  }

  it('fluvo_app may UPDATE end_reason_note', async () => {
    expect(await colPriv('end_reason_note')).toBe(true);
  });

  it('fluvo_app may NOT UPDATE contact_name', async () => {
    expect(await colPriv('contact_name')).toBe(false);
  });
});

describe('end_reason_note is updatable at runtime, contact_name is not (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    ({ orderId } = await seedOrderWithDetails(migrator, tenant.id));
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('allows UPDATE of end_reason_note', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update order_customer_details set end_reason_note = $2 where order_id = $1`, [
          orderId,
          'Kunde war nicht da (erfunden)',
        ]),
      ),
    ).resolves.toBeDefined();
  });

  it('denies UPDATE of contact_name (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update order_customer_details set contact_name = $2 where order_id = $1`, [
          orderId,
          'Geaendert (erfunden)',
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
