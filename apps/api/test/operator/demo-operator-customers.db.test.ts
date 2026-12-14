import { listTenantDirectory, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDemoCustomers,
  DEMO_CUSTOMERS,
  ensureDemoCustomers,
} from '../../demo/demo-operator-customers.js';

// Erfundene Kunden fuer Browser-Tests und Vorfuehrung: angelegt nur in ein leeres Verzeichnis, nie doppelt, und nie
// gegen eine Datenbank ausserhalb dieses Rechners oder im Produktions-Image.
describe('demo customers of the operator area', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('refuses in production and against a database on another machine, before any connection', async () => {
    expect(await ensureDemoCustomers({ ...process.env, NODE_ENV: 'production' })).toEqual({
      ok: false,
      reason: 'production',
    });
    expect(await ensureDemoCustomers({ ...process.env, PGHOST: 'db.example.invalid' })).toEqual({
      ok: false,
      reason: 'remote_database',
    });
  });

  it('creates nothing while the directory already has entries, and only invented names otherwise', async () => {
    const before = await withOperator((tx) => listTenantDirectory(tx));
    const result = await createDemoCustomers(migrator);
    const after = await withOperator((tx) => listTenantDirectory(tx));

    expect(result.ok).toBe(true);
    if (before.entries.length + before.invalidTenantIds.length > 0) {
      expect(result).toEqual({ ok: true, created: 0 });
      expect(after.entries).toHaveLength(before.entries.length);
      return;
    }
    expect(result).toEqual({ ok: true, created: DEMO_CUSTOMERS.length });
    const names = after.entries.map((entry) => entry.name);
    expect(names.filter((name) => name === null)).toHaveLength(1);
    for (const name of names) if (name !== null) expect(name).toMatch(/\(erfunden\)$/);

    expect(await createDemoCustomers(migrator)).toEqual({ ok: true, created: 0 });
    const again = await withOperator((tx) => listTenantDirectory(tx));
    expect(again.entries).toHaveLength(after.entries.length);
  });

  it('carries only invented names', () => {
    for (const customer of DEMO_CUSTOMERS) expect(customer.name).toMatch(/\(erfunden\)$/);
    expect(DEMO_CUSTOMERS.filter((customer) => customer.cleared)).toHaveLength(1);
  });
});
