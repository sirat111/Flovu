import { resolveSession } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, seedSession, seedUser, sha256Hex } from './helpers/seed-auth.js';

// AP-026, Plan B3: tenant-agnostischer Resolver `resolveSession(token, now)` (ADR 0025 Punkt 6). Loest
// ein Sitzungs-Token global (ueber den Hash) zu `{tenant_id, user_id, device_id, role}` auf — oder
// `null`, wenn es abgelaufen/beendet/unbekannt ist oder das Geraet widerrufen wurde. `role` stammt aus
// `users` (JOIN), nicht aus der Sitzungszeile.
//
// ROT AUS DEM RICHTIGEN GRUND: `resolveSession` ist in Phase 2 ein Stub (wirft `not implemented`); die
// Auth-Tabellen entstehen erst mit der AP-026-Migration (Phase 3).

const NOW = new Date('2026-10-13T12:00:00.000Z');

async function session(
  migrator: Awaited<ReturnType<typeof connectOrFail>>,
  tenantId: string,
  opts: {
    readonly role: 'owner' | 'annahme';
    readonly token: string;
    readonly createdAt?: Date;
    readonly expiresAt?: Date;
    readonly endedAt?: Date | null;
    readonly revokedDevice?: boolean;
  },
): Promise<{ userId: string; deviceId: string }> {
  const userId = await seedUser(migrator, tenantId, {
    role: opts.role,
    pinHash: 'scrypt$test$erfundener-hash',
  });
  const deviceId = await seedDevice(migrator, tenantId, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(freshToken()),
    revokedAt: opts.revokedDevice ? new Date('2026-10-12T00:00:00.000Z') : null,
  });
  await seedSession(migrator, tenantId, {
    userId,
    deviceId,
    tokenHash: sha256Hex(opts.token),
    createdAt: opts.createdAt ?? new Date('2026-10-13T06:00:00.000Z'),
    expiresAt: opts.expiresAt ?? new Date('2026-10-14T06:00:00.000Z'),
    endedAt: opts.endedAt ?? null,
  });
  return { userId, deviceId };
}

describe('resolveSession — global session lookup, tenant-agnostic', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('resolves an active session to tenant, user, device and role', async () => {
    const token = freshToken();
    const { userId, deviceId } = await session(migrator, tenantA.id, { role: 'annahme', token });
    expect(await resolveSession(token, NOW)).toEqual({
      tenant_id: tenantA.id,
      user_id: userId,
      device_id: deviceId,
      role: 'annahme',
    });
  });

  it('returns null for an expired session (expires_at before now)', async () => {
    const token = freshToken();
    await session(migrator, tenantA.id, {
      role: 'annahme',
      token,
      createdAt: new Date('2026-10-12T06:00:00.000Z'),
      expiresAt: new Date('2026-10-13T06:00:00.000Z'), // vor NOW
    });
    expect(await resolveSession(token, NOW)).toBeNull();
  });

  it('returns null for an ended session', async () => {
    const token = freshToken();
    await session(migrator, tenantA.id, {
      role: 'annahme',
      token,
      endedAt: new Date('2026-10-13T11:00:00.000Z'),
    });
    expect(await resolveSession(token, NOW)).toBeNull();
  });

  it('returns null when the device was revoked', async () => {
    const token = freshToken();
    await session(migrator, tenantA.id, { role: 'annahme', token, revokedDevice: true });
    expect(await resolveSession(token, NOW)).toBeNull();
  });

  it('returns null for an unknown token', async () => {
    expect(await resolveSession(freshToken(), NOW)).toBeNull();
  });

  it('resolves a tenant B session to B, never to A (two-tenant)', async () => {
    const token = freshToken();
    const { userId } = await session(migrator, tenantB.id, { role: 'owner', token });
    const resolved = await resolveSession(token, NOW);
    expect(resolved?.tenant_id).toBe(tenantB.id);
    expect(resolved?.tenant_id).not.toBe(tenantA.id);
    expect(resolved?.user_id).toBe(userId);
    expect(resolved?.role).toBe('owner');
  });
});
