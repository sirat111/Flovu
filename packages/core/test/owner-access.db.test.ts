import { readOwnerAccess } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';

// Was ein Betreiber-Werkzeug wissen muss, bevor es dem Inhaber einen neuen Link ausstellt (ADR 0026): wer der aktive
// Inhaber ist, ob das Restaurant ein Test-Restaurant ist und ob seine Anmeldung gerade gesperrt ist. Nur IDs und
// Ja/Nein, nie Name oder E-Mail. Erfundene Daten.

const NOW = new Date('2026-12-24T09:00:00.000Z');
const deps = { now: () => NOW };

describe('readOwnerAccess', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const read = (tenantId: string) => withTenant(tenantId, (tx) => readOwnerAccess(tx, deps));

  async function lockUser(tenantId: string, userId: string, until: Date): Promise<void> {
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into auth_attempts (tenant_id, subject_kind, subject_id, failed_count, locked_until)
         values ($1, 'user', $2, 5, $3)`,
        [tenantId, userId, until],
      );
    });
  }

  it('names the one active owner of this restaurant and nobody else', async () => {
    const tenant = await seedTenant(migrator);
    const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null, active: false });

    expect(await read(tenant.id)).toEqual({
      owner_ids: [owner],
      is_test: false,
      sign_in_locked: false,
    });
  });

  it('finds no owner where none was invited yet', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });

    expect((await read(tenant.id)).owner_ids).toEqual([]);
  });

  it('never sees the owner of another restaurant', async () => {
    const a = await seedTenant(migrator);
    const b = await seedTenant(migrator);
    const ownerA = await seedUser(migrator, a.id, { role: 'owner', pinHash: null });
    const ownerB = await seedUser(migrator, b.id, { role: 'owner', pinHash: null });
    await lockUser(b.id, ownerB, new Date(NOW.getTime() + 60_000));

    expect(await read(a.id)).toEqual({
      owner_ids: [ownerA],
      is_test: false,
      sign_in_locked: false,
    });
    expect(await read(b.id)).toEqual({ owner_ids: [ownerB], is_test: false, sign_in_locked: true });
  });

  it('reports a running sign-in lock of the owner, not an expired one and not one of staff', async () => {
    const tenant = await seedTenant(migrator);
    const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const staff = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    await lockUser(tenant.id, staff, new Date(NOW.getTime() + 60_000));
    await lockUser(tenant.id, owner, new Date(NOW.getTime() - 1000));
    expect((await read(tenant.id)).sign_in_locked).toBe(false);

    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update auth_attempts set locked_until = $2 where subject_id = $1`, [
        owner,
        new Date(NOW.getTime() + 60_000),
      ]);
    });
    expect((await read(tenant.id)).sign_in_locked).toBe(true);
  });

  it('reports the test mark of the restaurant', async () => {
    const tenant = await seedTenant(migrator);
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update tenants set is_test = true where id = $1`, [tenant.id]);
    });

    expect((await read(tenant.id)).is_test).toBe(true);
  });
});
