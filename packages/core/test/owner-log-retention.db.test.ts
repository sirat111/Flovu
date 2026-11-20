import { readOwnerLog, setRetentionSettings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Eine geaenderte Loeschfrist steht im Protokoll des Inhabers (ADR 0066, „Loeschfrist im Inhaber-Bereich") unter
// „Zeiten und Zonen", mit alten und neuen Monaten je geaenderter Frist und der Person, die sie geaendert hat; eine
// unveraenderte Frist steht als `null` darin. Zwei-Tenant: B sieht die Aenderung von A nie. Erfundene Testdaten.

describe('owner log of retention changes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function ownerOf(label: string) {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Frieda (erfunden)',
    });
    return { tenantId: tenant.id, actor: `user:${ownerId}` };
  }

  it('shows the change under hours and zones with old and new months and the person', async () => {
    const a = await ownerOf('Fristprotokoll A');
    const b = await ownerOf('Fristprotokoll B');
    await withTenant(a.tenantId, (tx) =>
      setRetentionSettings(tx, {
        customer_entry_months: 24,
        order_customer_data_months: 12,
        role: 'owner',
        actor: a.actor,
      }),
    );

    const read = await withTenant(a.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'hours_zones', limit: 50 }),
    );
    expect(read.brokenEventIds).toEqual([]);
    expect(read.page.entries).toHaveLength(1);
    expect(read.page.entries[0]).toMatchObject({
      change: {
        type: 'tenant.retention_changed',
        customer_entry_months: null,
        order_customer_data_months: { from: 24, to: 12 },
      },
    });
    expect(JSON.stringify(read.page.entries[0])).toContain('Frieda (erfunden)');

    const other = await withTenant(b.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(other.page.entries).toEqual([]);
  });
});
