import { listPeopleForDevice } from '@fluvo/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedTenant,
  freshToken,
  seedDevice,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Kern-Leser `listPeopleForDevice` (ADR 0025/0036). Loest den Tenant tenant-agnostisch
// aus dem Geraete-Token auf und liefert dann die AKTIVEN Personen genau dieses Restaurants
// (user_id, display_name, role) — nie die eines anderen. Drei Ausgaenge:
//   { ok: true, people: [...] } · { ok: true, people: [] } · { ok: false, reason: 'device_unknown' }.
// Unbekanntes, widerrufenes und Drucker-Geraet sind nach aussen gleich (device_unknown).

interface DeviceScenario {
  readonly tenantId: string;
  readonly deviceToken: string;
}

// Erwartete Zeilenform des Lesers (Vertrag fuer die Bauphase): nur anzeigbare Felder, keine Token.
type PersonRow = {
  readonly user_id: string;
  readonly display_name: string;
  readonly role: string;
};

describe('listPeopleForDevice — active people of the device tenant only', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function deviceWithToken(
    tenantId: string,
    opts: { readonly kind?: 'annahme_tablet' | 'printer'; readonly revoked?: boolean } = {},
  ): Promise<string> {
    const token = freshToken();
    await seedDevice(migrator, tenantId, {
      kind: opts.kind ?? 'annahme_tablet',
      tokenHash: sha256Hex(token),
      revokedAt: opts.revoked ? new Date('2026-10-12T00:00:00.000Z') : null,
    });
    return token;
  }

  async function tenantWithDevice(name: string): Promise<DeviceScenario> {
    const tenant = await seedTenant(migrator, { name });
    const deviceToken = await deviceWithToken(tenant.id);
    return { tenantId: tenant.id, deviceToken };
  }

  it('returns the active people (user_id, display_name, role) of the device tenant', async () => {
    const s = await tenantWithDevice('Test-Pizzeria A (erfunden)');
    const owner = await seedUser(migrator, s.tenantId, {
      role: 'owner',
      pinHash: null,
      displayName: 'Olga Owner (erfunden)',
    });
    const annahme = await seedUser(migrator, s.tenantId, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Anna Annahme (erfunden)',
    });

    const result = await listPeopleForDevice(s.deviceToken);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.people.map((p: PersonRow) => [p.user_id, p]));
    expect(new Set(byId.keys())).toEqual(new Set([owner, annahme]));
    expect(byId.get(owner)).toEqual({
      user_id: owner,
      display_name: 'Olga Owner (erfunden)',
      role: 'owner',
    });
    expect(byId.get(annahme)).toEqual({
      user_id: annahme,
      display_name: 'Anna Annahme (erfunden)',
      role: 'annahme',
    });
  });

  it('excludes a deactivated person', async () => {
    const s = await tenantWithDevice('Test-Pizzeria A (erfunden)');
    const active = await seedUser(migrator, s.tenantId, { role: 'annahme', pinHash: null });
    await seedUser(migrator, s.tenantId, { role: 'annahme', pinHash: null, active: false });

    const result = await listPeopleForDevice(s.deviceToken);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.people.map((p: PersonRow) => p.user_id)).toEqual([active]);
  });

  it('two-tenant: a device of A never sees people of B', async () => {
    const a = await tenantWithDevice('Test-Pizzeria A (erfunden)');
    const b = await tenantWithDevice('Test-Pizzeria B (erfunden)');
    const aUser = await seedUser(migrator, a.tenantId, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Anna A (erfunden)',
    });
    const bUser = await seedUser(migrator, b.tenantId, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Bodo B (erfunden)',
    });

    const result = await listPeopleForDevice(a.deviceToken);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.people.map((p: PersonRow) => p.user_id);
    expect(ids).toContain(aUser);
    expect(ids).not.toContain(bUser);
  });

  it('returns ok with an empty list for a registered device without active people', async () => {
    const s = await tenantWithDevice('Test-Pizzeria A (erfunden)');
    const result = await listPeopleForDevice(s.deviceToken);
    expect(result).toEqual({ ok: true, people: [] });
  });

  it('returns device_unknown for an unknown token', async () => {
    const result = await listPeopleForDevice(freshToken());
    expect(result).toEqual({ ok: false, reason: 'device_unknown' });
  });

  it('returns device_unknown for a revoked device', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceWithToken(tenant.id, { revoked: true });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await listPeopleForDevice(token);
    expect(result).toEqual({ ok: false, reason: 'device_unknown' });
  });

  it('returns device_unknown for a printer device (not a sign-in device)', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceWithToken(tenant.id, { kind: 'printer' });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await listPeopleForDevice(token);
    expect(result).toEqual({ ok: false, reason: 'device_unknown' });
  });
});
