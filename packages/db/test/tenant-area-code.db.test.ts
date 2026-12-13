import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Ortsvorwahl des Restaurants an `tenants` (E16, Migration 0061): leer nach der Migration, sonst 2 bis 5 Ziffern ohne
// fuehrende Null und ohne Mobilfunk-Vorwahl — zweites Netz hinter `AreaCodeSchema`. Die Laufzeitrolle aendert sie nur
// am eigenen Restaurant (RLS). Dasselbe gilt fuer die Rechte, mit denen das Setzen den Bestand umstellt: Schluessel der
// Kundeneintraege, Schluessel und Verweis in den Kundendaten der Bestellungen — nie bei einem anderen Restaurant, und
// ein Verweis auf den Eintrag eines anderen Restaurants scheitert am zusammengesetzten Fremdschluessel.
// 23514 = check_violation, 23503 = foreign_key_violation. Erfundene Testdaten.

async function setAreaCode(
  client: Client,
  tenantId: string,
  value: string | null,
): Promise<string | undefined> {
  return runAsTenant(client, tenantId, () =>
    client.query(`update tenants set area_code = $1 where id = $2`, [value, tenantId]),
  ).then(
    () => undefined,
    (e: unknown) => (e as { code?: string }).code,
  );
}

async function areaCodeOf(migrator: Client, tenantId: string): Promise<string | null | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ area_code: string | null }>(
      `select area_code from tenants where id = $1`,
      [tenantId],
    );
    return res.rows[0]?.area_code;
  });
}

describe('tenant area code column', () => {
  let migrator: Client;
  let app: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Vorwahl Spalte (erfunden)' });
    other = await seedTenant(migrator, { name: 'Pizzeria Vorwahl Fremd (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('starts every restaurant without an area code', async () => {
    expect(await areaCodeOf(migrator, tenant.id)).toBeNull();
  });

  it('accepts German area codes without the leading zero, and NULL', async () => {
    for (const valid of ['30', '221', '3991', '39999', null]) {
      expect(await setAreaCode(app, tenant.id, valid), String(valid)).toBeUndefined();
    }
  });

  it('rejects a leading zero, a mobile prefix, too few or too many digits and non-digits', async () => {
    for (const invalid of ['030', '151', '3', '123456', '3a', '', ' 30']) {
      expect(await setAreaCode(app, tenant.id, invalid), invalid).toBe('23514');
    }
  });

  it('lets fluvo_app never change the area code of another restaurant', async () => {
    await runAsTenant(app, tenant.id, () =>
      app.query(`update tenants set area_code = '40' where id = $1`, [other.id]),
    );
    expect(await areaCodeOf(migrator, other.id)).toBeNull();
  });
});

describe('rekeying rights stay within the own restaurant', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let orderA: string;
  let orderB: string;
  let customerB: string;

  async function seedCustomer(tenantId: string, phoneKey: string): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, () =>
      migrator.query(
        `insert into customers (id, tenant_id, phone_display, phone_key, consent_logged_at)
         values ($1, $2, '23125 140', $3, now())`,
        [id, tenantId, phoneKey],
      ),
    );
    return id;
  }

  async function seedDetails(tenantId: string, orderId: string): Promise<void> {
    await runAsTenant(migrator, tenantId, () =>
      migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_phone, contact_phone_key)
         values ($1, $2, '23125 140', '23125140')`,
        [orderId, tenantId],
      ),
    );
  }

  async function rowCountAsA(text: string, values: readonly unknown[]): Promise<number | null> {
    return runAsTenant(app, a.id, async () => (await app.query(text, [...values])).rowCount);
  }

  async function errorCodeAsA(
    text: string,
    values: readonly unknown[],
  ): Promise<string | undefined> {
    return runAsTenant(app, a.id, () => app.query(text, [...values])).then(
      () => undefined,
      (e: unknown) => (e as { code?: string }).code,
    );
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Restaurant A Umstellen (erfunden)' });
    b = await seedTenant(migrator, { name: 'Restaurant B Umstellen (erfunden)' });
    orderA = await seedOrder(migrator, a.id, randomUUID());
    orderB = await seedOrder(migrator, b.id, randomUUID());
    await seedDetails(a.id, orderA);
    await seedDetails(b.id, orderB);
    customerB = await seedCustomer(b.id, '23125140');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('never points an own order at the customer entry of another restaurant', async () => {
    expect(
      await errorCodeAsA(`update order_customer_details set customer_id = $1 where order_id = $2`, [
        customerB,
        orderA,
      ]),
    ).toBe('23503');
  });

  it('never changes the key or the link of an order of another restaurant', async () => {
    expect(
      await rowCountAsA(
        `update order_customer_details set contact_phone_key = '493023125140' where order_id = $1`,
        [orderB],
      ),
    ).toBe(0);
    expect(
      await rowCountAsA(
        `update order_customer_details set customer_id = null where order_id = $1`,
        [orderB],
      ),
    ).toBe(0);
  });

  it('never changes the key of a customer entry of another restaurant', async () => {
    expect(
      await rowCountAsA(`update customers set phone_key = '493023125140' where id = $1`, [
        customerB,
      ]),
    ).toBe(0);
    const key = await runAsTenant(migrator, b.id, async () => {
      const res = await migrator.query<{ phone_key: string }>(
        `select phone_key from customers where id = $1`,
        [customerB],
      );
      return res.rows[0]?.phone_key;
    });
    expect(key).toBe('23125140');
  });
});
