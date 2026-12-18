import { listStaffDevices, listStaffPeople } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { StaffDevicesResponseSchema, StaffPeopleResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  freshToken,
  seedDevice,
  seedTenant,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Lesewege der Inhaber-Verwaltung (ADR 0025, ADR 0026): Personen mit Name, Rolle, aktiv und ob ein PIN gesetzt
// ist; Geraete mit Art, Name, eingerichtet am, gesperrt am. Nie PIN-Hash oder Token-Hash. Zwei-Tenant: A sieht B
// nie, auch bei gleichem Namen. Erfundene Testdaten.

const SECRET_KEYS = ['pin', 'pin_hash', 'pinHash', 'token', 'token_hash', 'tokenHash', 'email'];

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

describe('staff reads', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists the people of the own restaurant: owner first, active before deactivated, no secrets', async () => {
    const tenant = await seedTenant(migrator);
    const owner = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: 'scrypt$erfunden-owner',
      displayName: 'Inhaber (erfunden)',
      email: 'inhaber@example.invalid',
    });
    const withPin = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: 'scrypt$erfunden-a',
      displayName: 'Anna (erfunden)',
    });
    const withoutPin = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Bert (erfunden)',
    });
    const off = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: 'scrypt$erfunden-c',
      displayName: 'Aaron (erfunden)',
      active: false,
    });

    const res = await withTenant(tenant.id, (tx) => listStaffPeople(tx));

    expect(StaffPeopleResponseSchema.safeParse(res).success).toBe(true);
    expect(res.people).toEqual([
      { id: owner, display_name: 'Inhaber (erfunden)', role: 'owner', active: true, has_pin: true },
      {
        id: withPin,
        display_name: 'Anna (erfunden)',
        role: 'annahme',
        active: true,
        has_pin: true,
      },
      {
        id: withoutPin,
        display_name: 'Bert (erfunden)',
        role: 'annahme',
        active: true,
        has_pin: false,
      },
      {
        id: off,
        display_name: 'Aaron (erfunden)',
        role: 'annahme',
        active: false,
        has_pin: true,
      },
    ]);
    const keys = keysOf(res);
    for (const secret of SECRET_KEYS) expect(keys).not.toContain(secret);
    expect(JSON.stringify(res)).not.toContain('scrypt$');
    expect(JSON.stringify(res)).not.toContain('example.invalid');
  });

  it('two-tenant: A never sees the people of B, even with the same name', async () => {
    const a = await seedTenant(migrator);
    const b = await seedTenant(migrator);
    const ownA = await seedUser(migrator, a.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Gleicher Name (erfunden)',
    });
    const foreign = await seedUser(migrator, b.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Gleicher Name (erfunden)',
    });

    const asA = await withTenant(a.id, (tx) => listStaffPeople(tx));
    expect(asA.people.map((p) => p.id)).toEqual([ownA]);

    // Gegenprobe: B sieht B.
    const asB = await withTenant(b.id, (tx) => listStaffPeople(tx));
    expect(asB.people.map((p) => p.id)).toEqual([foreign]);
  });

  it('lists the login devices: active before revoked, oldest first, marks the asking device, no token', async () => {
    const tenant = await seedTenant(migrator);
    const tokens = [freshToken(), freshToken(), freshToken(), freshToken()];
    const tablet = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(tokens[0] ?? ''),
      label: 'Tablet Tresen (erfunden)',
      createdAt: new Date('2026-10-02T08:00:00.000Z'),
    });
    const phone = await seedDevice(migrator, tenant.id, {
      kind: 'owner_phone',
      tokenHash: sha256Hex(tokens[1] ?? ''),
      createdAt: new Date('2026-10-03T08:00:00.000Z'),
    });
    const revoked = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(tokens[2] ?? ''),
      label: 'Theke alt (erfunden)',
      revokedAt: new Date('2026-10-05T10:00:00.000Z'),
      createdAt: new Date('2026-09-20T08:00:00.000Z'),
    });
    // Ein Drucker meldet sich nie an und gehoert nicht in diese Liste.
    await seedDevice(migrator, tenant.id, {
      kind: 'printer',
      tokenHash: sha256Hex(tokens[3] ?? ''),
    });

    const res = await withTenant(tenant.id, (tx) => listStaffDevices(tx, phone));

    expect(StaffDevicesResponseSchema.safeParse(res).success).toBe(true);
    expect(res.devices).toEqual([
      {
        id: tablet,
        kind: 'annahme_tablet',
        label: 'Tablet Tresen (erfunden)',
        registered_at: '2026-10-02T08:00:00.000Z',
        revoked_at: null,
        current: false,
      },
      {
        id: phone,
        kind: 'owner_phone',
        label: null,
        registered_at: '2026-10-03T08:00:00.000Z',
        revoked_at: null,
        current: true,
      },
      {
        id: revoked,
        kind: 'annahme_tablet',
        label: 'Theke alt (erfunden)',
        registered_at: '2026-09-20T08:00:00.000Z',
        revoked_at: '2026-10-05T10:00:00.000Z',
        current: false,
      },
    ]);
    const keys = keysOf(res);
    for (const secret of SECRET_KEYS) expect(keys).not.toContain(secret);
    for (const token of tokens) {
      expect(JSON.stringify(res)).not.toContain(token);
      expect(JSON.stringify(res)).not.toContain(sha256Hex(token));
    }
  });

  // Der Betreiber im Betrieb hat kein Gerät des Restaurants (ADR 0075 Punkt 2): Kein Gerät gilt dann als das eigene.
  it('marks no device as current without a device of the session', async () => {
    const tenant = await seedTenant(migrator);
    const tablet = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      label: 'Tablet (erfunden)',
    });
    const phone = await seedDevice(migrator, tenant.id, {
      kind: 'owner_phone',
      tokenHash: sha256Hex(freshToken()),
    });

    const res = await withTenant(tenant.id, (tx) => listStaffDevices(tx, null));

    expect(StaffDevicesResponseSchema.safeParse(res).success).toBe(true);
    expect(res.devices.map((d) => d.id).sort()).toEqual([tablet, phone].sort());
    expect(res.devices.every((d) => !d.current)).toBe(true);
  });

  it('two-tenant: A never sees the devices of B', async () => {
    const a = await seedTenant(migrator);
    const b = await seedTenant(migrator);
    const ownA = await seedDevice(migrator, a.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      label: 'Tablet (erfunden)',
    });
    const foreign = await seedDevice(migrator, b.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      label: 'Tablet (erfunden)',
    });

    // Auch mit der ID von B als „eigenes Geraet" bleibt B unsichtbar.
    const asA = await withTenant(a.id, (tx) => listStaffDevices(tx, foreign));
    expect(asA.devices.map((d) => d.id)).toEqual([ownA]);
    expect(asA.devices.every((d) => !d.current)).toBe(true);

    const asB = await withTenant(b.id, (tx) => listStaffDevices(tx, foreign));
    expect(asB.devices.map((d) => d.id)).toEqual([foreign]);
  });
});
