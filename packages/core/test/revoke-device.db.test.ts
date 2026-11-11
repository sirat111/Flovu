import { hashPin, revokeDevice, signIn } from '@fluvo/core';
import { resolveSession, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  freshToken,
  seedDevice,
  seedSession,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Kern-Befehl `revokeDevice(tx, input, deps)` (ADR 0026 Teilentscheidung 5). Setzt
// `revoked_at=now`. Nur `owner` (sonst `forbidden`); fremde ID (RLS) → `not_found`; doppelt →
// `changed:false`. Nach dem Widerruf liefert `resolveSession` fuer eine Sitzung dieses Geraets `null` und
// `signIn` dort `device_unknown`. Ereignis `device.revoked` personenfrei. Das Geraet der eigenen Sitzung
// laesst sich nicht widerrufen (`own_device`): Wer es sperrt, sperrt sich selbst aus.

const FIXED_NOW = new Date('2026-10-13T09:00:00.000Z');
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const PIN = '1357';
// Das Geraet der fragenden Sitzung; in den uebrigen Faellen ein anderes als das Ziel.
const ASKING_DEVICE = randomUUID();

let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x2e);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

describe('revokeDevice — owner-only, idempotent, kills sessions', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function revokedAt(tenantId: string, deviceId: string): Promise<Date | null | 'missing'> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ revoked_at: Date | null }>(
        `select revoked_at from devices where id = $1`,
        [deviceId],
      );
      if (res.rows[0] === undefined) return 'missing';
      return res.rows[0].revoked_at;
    });
  }

  async function revokedEvents(tenantId: string): Promise<readonly { payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ payload: unknown }>(
        `select payload from order_events where type = 'device.revoked'`,
      );
      return res.rows;
    });
  }

  it('an owner revokes a device (changed), writing a personenfrei event', async () => {
    const tenant = await seedTenant(migrator);
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const result = await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        { deviceId, role_of_caller: 'owner', actor: OWNER_ACTOR, session_device_id: ASKING_DEVICE },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, device_id: deviceId, changed: true });
    expect(await revokedAt(tenant.id, deviceId)).not.toBeNull();
    expect(await revokedEvents(tenant.id)).toHaveLength(1);
  });

  it('a second revoke is a no-op (changed:false)', async () => {
    const tenant = await seedTenant(migrator);
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        { deviceId, role_of_caller: 'owner', actor: OWNER_ACTOR, session_device_id: ASKING_DEVICE },
        deps,
      ),
    );
    const again = await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        { deviceId, role_of_caller: 'owner', actor: OWNER_ACTOR, session_device_id: ASKING_DEVICE },
        deps,
      ),
    );
    expect(again).toEqual({ ok: true, device_id: deviceId, changed: false });
  });

  it('after revoke, resolveSession is null and signIn there is device_unknown', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const pinHash = await hashPin(PIN, deps);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash });
    const sessionToken = freshToken();
    await seedSession(migrator, tenant.id, {
      userId,
      deviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: FIXED_NOW,
      expiresAt: new Date(FIXED_NOW.getTime() + 24 * 3600 * 1000),
    });

    await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        { deviceId, role_of_caller: 'owner', actor: OWNER_ACTOR, session_device_id: ASKING_DEVICE },
        deps,
      ),
    );

    expect(await resolveSession(sessionToken, FIXED_NOW)).toBeNull();
    const signed = await signIn({ deviceToken, userId, pin: PIN }, deps);
    expect(signed).toEqual({ ok: false, reason: 'device_unknown' });
  });

  it('a non-owner caller is forbidden and changes nothing', async () => {
    const tenant = await seedTenant(migrator);
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const result = await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        {
          deviceId,
          role_of_caller: 'annahme',
          actor: OWNER_ACTOR,
          session_device_id: ASKING_DEVICE,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await revokedAt(tenant.id, deviceId)).toBeNull();
  });

  it('refuses to revoke the device of the asking session (own_device), nothing changes', async () => {
    const tenant = await seedTenant(migrator);
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'owner_phone',
      tokenHash: sha256Hex(freshToken()),
    });
    const result = await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        {
          deviceId: deviceId.toUpperCase(),
          role_of_caller: 'owner',
          actor: OWNER_ACTOR,
          session_device_id: deviceId,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'own_device' });
    expect(await revokedAt(tenant.id, deviceId)).toBeNull();
    expect(await revokedEvents(tenant.id)).toHaveLength(0);
  });

  it('two-tenant: a device of B is not_found for A and stays active', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const deviceB = await seedDevice(migrator, tenantB.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const result = await withTenant(tenantA.id, (tx) =>
      revokeDevice(
        tx,
        {
          deviceId: deviceB,
          role_of_caller: 'owner',
          actor: OWNER_ACTOR,
          session_device_id: ASKING_DEVICE,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await revokedAt(tenantB.id, deviceB)).toBeNull();
  });
});
