import { resolveDeviceByToken, resolvePrinterByCredentials } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly, type DbClient } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';

// Ausweis eines Druckers ohne Tenant (ADR 0025, Migration 0010): Der Drucker meldet sich per HTTP Basic, Benutzername
// = Geraete-ID, Passwort = Token — so steht das Token nie in der URL (security.md). `resolvePrinterByCredentials`
// findet ueber den Hash des Tokens genau einen nicht widerrufenen Drucker, dessen ID zum Benutzernamen passt, und
// liefert Tenant und Geraet. Fuer alles andere `null`, ohne Auskunft, was nicht passte. Es ist der einzige Lookup, der
// Drucker findet; die Anmelde-Lookups weisen sie weiter ab.

describe('resolvePrinterByCredentials — printer lookup by device id and token, tenant-agnostic', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function printer(
    tenantId: string,
    opts: { readonly revokedAt?: Date } = {},
  ): Promise<{ readonly id: string; readonly token: string }> {
    const token = freshToken();
    const id = await seedDevice(migrator, tenantId, {
      kind: 'printer',
      tokenHash: sha256Hex(token),
      label: 'Drucker Tresen (erfunden)',
      ...(opts.revokedAt === undefined ? {} : { revokedAt: opts.revokedAt }),
    });
    return { id, token };
  }

  it('resolves a printer to exactly its tenant and device', async () => {
    const p = await printer(tenantA.id);
    expect(await resolvePrinterByCredentials(p.id, p.token)).toEqual({
      tenant_id: tenantA.id,
      device_id: p.id,
    });
  });

  it('returns null for an unknown token', async () => {
    const p = await printer(tenantA.id);
    expect(await resolvePrinterByCredentials(p.id, freshToken())).toBeNull();
  });

  it('returns null for a revoked printer', async () => {
    const p = await printer(tenantA.id, { revokedAt: new Date('2026-11-01T00:00:00.000Z') });
    expect(await resolvePrinterByCredentials(p.id, p.token)).toBeNull();
  });

  it('returns null when the token belongs to another printer of the same restaurant', async () => {
    const first = await printer(tenantA.id);
    const second = await printer(tenantA.id);
    expect(await resolvePrinterByCredentials(second.id, first.token)).toBeNull();
  });

  it('returns null for an unknown device id with a valid token', async () => {
    const p = await printer(tenantA.id);
    expect(await resolvePrinterByCredentials(randomUUID(), p.token)).toBeNull();
  });

  it('returns null, without throwing, for a device id that is no uuid', async () => {
    const p = await printer(tenantA.id);
    expect(await resolvePrinterByCredentials('drucker-1', p.token)).toBeNull();
  });

  it('returns null for an empty token', async () => {
    const p = await printer(tenantA.id);
    expect(await resolvePrinterByCredentials(p.id, '')).toBeNull();
  });

  it.each(['annahme_tablet', 'owner_phone'] as const)(
    'never finds a %s, even with its correct id and token',
    async (kind) => {
      const token = freshToken();
      const id = await seedDevice(migrator, tenantA.id, { kind, tokenHash: sha256Hex(token) });
      expect(await resolvePrinterByCredentials(id, token)).toBeNull();
    },
  );

  it('two-tenant: a printer of B resolves to B, and its id with a token of A finds nothing', async () => {
    const a = await printer(tenantA.id);
    const b = await printer(tenantB.id);
    expect(await resolvePrinterByCredentials(b.id, b.token)).toEqual({
      tenant_id: tenantB.id,
      device_id: b.id,
    });
    expect(await resolvePrinterByCredentials(b.id, a.token)).toBeNull();
    expect(await resolvePrinterByCredentials(a.id, b.token)).toBeNull();
  });

  it('a printer token never resolves as a sign-in device', async () => {
    const p = await printer(tenantA.id);
    expect(await resolveDeviceByToken(p.token)).toBeNull();
  });
});
