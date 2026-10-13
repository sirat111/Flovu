import { resolveDeviceByToken } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';

// AP-026, Plan B2: tenant-agnostischer Resolver `resolveDeviceByToken(token)` (ADR 0025 Punkt 2, Skill
// fluvo-multi-tenant). Loest ein Klartext-Token GLOBAL (ueber den SHA-256-Hash) zu `{tenant_id,
// device_id, kind}` auf — oder `null` (unbekannt/widerrufen). Grundlage, dass die Anmeldung den Tenant
// aus dem Geraet ableitet, OHNE Existenz-Auskunft nach aussen.
//
// ROT AUS DEM RICHTIGEN GRUND: `resolveDeviceByToken` ist in Phase 2 ein Stub (wirft `not implemented`);
// die Tabelle `devices` entsteht erst mit der AP-026-Migration (Phase 3).

describe('resolveDeviceByToken — global token lookup, tenant-agnostic', () => {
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

  it('resolves a valid token to its tenant, device and kind', async () => {
    const token = freshToken();
    const deviceId = await seedDevice(migrator, tenantA.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(token),
    });
    const resolved = await resolveDeviceByToken(token);
    expect(resolved).toEqual({
      tenant_id: tenantA.id,
      device_id: deviceId,
      kind: 'annahme_tablet',
    });
  });

  it('returns null for an unknown token', async () => {
    expect(await resolveDeviceByToken(freshToken())).toBeNull();
  });

  it('returns null for a revoked device', async () => {
    const token = freshToken();
    await seedDevice(migrator, tenantA.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(token),
      revokedAt: new Date('2026-10-12T00:00:00.000Z'),
    });
    expect(await resolveDeviceByToken(token)).toBeNull();
  });

  it('a token of tenant B resolves to B, never to A (two-tenant)', async () => {
    const tokenB = freshToken();
    const deviceB = await seedDevice(migrator, tenantB.id, {
      kind: 'owner_phone',
      tokenHash: sha256Hex(tokenB),
    });
    const resolved = await resolveDeviceByToken(tokenB);
    expect(resolved?.tenant_id).toBe(tenantB.id);
    expect(resolved?.tenant_id).not.toBe(tenantA.id);
    expect(resolved?.device_id).toBe(deviceB);
  });
});
