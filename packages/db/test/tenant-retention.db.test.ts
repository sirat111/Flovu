import { listTenantIds, listTenantsForRetention, withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Loeschfristen an `tenants` (ADR 0066 Abschnitt 6, Migration 0049): zwei Monatszahlen, Vorgabe 24, nur 1 bis 24 —
// zweites Netz hinter der Pruefung im Kern. Die Laufzeitrolle aendert sie nur am eigenen Restaurant (RLS).
//
// Rundblick der Durchsicht ueber alle Restaurants ohne Rolle mit erhoehten Rechten, nach dem Muster des Verteilers
// (Migration 0035): Nur mit transaktionslokal gesetztem `app.retention_scan = 'on'` und ohne Tenant sind die Zeilen von
// `tenants` lesbar — nur lesbar, nie aenderbar. Ist ein Tenant gesetzt, gilt weiter nur er. Andere Tabellen oeffnet der
// Schalter nicht. 23514 = check_violation. Erfundene Testdaten; andere Testdateien legen weitere Restaurants an, darum
// wird auf Enthalten geprueft, nie auf die ganze Liste.

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return 'cause' in error ? pgCode(error.cause) : undefined;
}

interface Context {
  readonly tenantId?: string;
  readonly scan?: string;
}

// Eine frische `fluvo_app`-Verbindung in einer Transaktion mit den angegebenen Variablen; danach Rollback.
async function inAppContext<T>(ctx: Context, fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    try {
      if (ctx.tenantId !== undefined) {
        await fresh.query(`select set_config('app.tenant_id', $1, true)`, [ctx.tenantId]);
      }
      if (ctx.scan !== undefined) {
        await fresh.query(`select set_config('app.retention_scan', $1, true)`, [ctx.scan]);
      }
      return await fn(fresh);
    } finally {
      await fresh.query('rollback').catch(() => {});
    }
  } finally {
    await fresh.end().catch(() => {});
  }
}

async function tenantIds(c: Client): Promise<string[]> {
  const res = await c.query<{ id: string }>(`select id from tenants`);
  return res.rows.map((row) => row.id);
}

describe('tenant retention settings and the retention scan', () => {
  let migrator: Client;
  let app: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Frist A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Frist B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function monthsOf(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ customer: number; orders: number }>(
        `select customer_entry_retention_months as customer,
                order_customer_data_retention_months as orders
           from tenants where id = $1`,
        [tenantId],
      );
      return res.rows[0];
    });
  }

  it('starts every new restaurant with 24 months for both settings', async () => {
    expect(await monthsOf(tenantA.id)).toEqual({ customer: 24, orders: 24 });
  });

  it.each([0, 25, -3])('rejects %i months in both columns', async (months) => {
    for (const column of ['customer_entry', 'order_customer_data'] as const) {
      const statement =
        column === 'customer_entry'
          ? `update tenants set customer_entry_retention_months = $1 where id = $2`
          : `update tenants set order_customer_data_retention_months = $1 where id = $2`;
      const code = await runAsTenant(migrator, tenantA.id, () =>
        migrator.query(statement, [months, tenantA.id]),
      ).then(
        () => undefined,
        (error: unknown) => pgCode(error),
      );
      expect(code).toBe('23514');
    }
    expect(await monthsOf(tenantA.id)).toEqual({ customer: 24, orders: 24 });
  });

  it('lets the runtime role change both settings of the own restaurant, never of another one', async () => {
    const own = await runAsTenant(app, tenantA.id, () =>
      app.query(
        `update tenants set customer_entry_retention_months = 12,
                            order_customer_data_retention_months = 6 where id = $1`,
        [tenantA.id],
      ),
    );
    expect(own.rowCount).toBe(1);
    const foreign = await runAsTenant(app, tenantA.id, () =>
      app.query(`update tenants set customer_entry_retention_months = 1 where id = $1`, [
        tenantB.id,
      ]),
    );
    expect(foreign.rowCount).toBe(0);
    expect(await monthsOf(tenantA.id)).toEqual({ customer: 12, orders: 6 });
    expect(await monthsOf(tenantB.id)).toEqual({ customer: 24, orders: 24 });
  });

  describe('retention scan policy', () => {
    it('shows every restaurant with the scan switched on and no tenant set', async () => {
      const ids = await inAppContext({ scan: 'on' }, tenantIds);
      expect(ids).toEqual(expect.arrayContaining([tenantA.id, tenantB.id]));
    });

    it('fails without the scan and without a tenant, as before', async () => {
      const code = await inAppContext({}, tenantIds).then(
        () => undefined,
        (error: unknown) => pgCode(error),
      );
      expect(code).toBeDefined();
    });

    it('shows only the own restaurant when a tenant is set, scan or not', async () => {
      expect(await inAppContext({ tenantId: tenantA.id, scan: 'on' }, tenantIds)).toEqual([
        tenantA.id,
      ]);
    });

    it('shows nothing for any other value of the switch', async () => {
      const code = await inAppContext({ scan: 'yes' }, tenantIds).then(
        () => undefined,
        (error: unknown) => pgCode(error),
      );
      expect(code).toBeDefined();
    });

    it('changes nothing in scan mode', async () => {
      const res = await inAppContext({ scan: 'on' }, (c) =>
        c.query(`update tenants set customer_entry_retention_months = 1`),
      );
      expect(res.rowCount).toBe(0);
      expect(await monthsOf(tenantB.id)).toEqual({ customer: 24, orders: 24 });
    });

    it('opens no other table', async () => {
      const code = await inAppContext({ scan: 'on' }, (c) =>
        c.query(`select id from customers`),
      ).then(
        (res) => (res.rowCount === 0 ? 'empty' : 'rows'),
        (error: unknown) => pgCode(error) ?? 'error',
      );
      expect(code).not.toBe('rows');
    });
  });

  describe('listTenantIds', () => {
    // Nur auf Enthalten geprueft: Parallele Tests legen laufend Restaurants an.
    it('lists the restaurants without a tenant context and leaves none behind', async () => {
      const ids = await listTenantIds();
      expect(ids).toEqual(expect.arrayContaining([tenantA.id, tenantB.id]));
      const seen = await withTenant(tenantB.id, async (tx) => {
        const res = await tx.execute<{ id: string }>(sql`select id from tenants`);
        return res.rows.map((row) => row.id);
      });
      expect(seen).toEqual([tenantB.id]);
    });
  });

  describe('listTenantsForRetention', () => {
    it('lists the restaurants without a tenant context and leaves none behind', async () => {
      const ids = await listTenantsForRetention();
      expect(ids).toEqual(expect.arrayContaining([tenantA.id, tenantB.id]));
      // Danach gilt wieder allein der Tenant: Der Schalter verfaellt mit der Transaktion.
      const seen = await withTenant(tenantA.id, async (tx) => {
        const res = await tx.execute<{ id: string }>(sql`select id from tenants`);
        return res.rows.map((row) => row.id);
      });
      expect(seen).toEqual([tenantA.id]);
    });
  });
});
