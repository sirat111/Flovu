import { registerDevice } from '@fluvo/core';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';

// Betreiber-Bootstrap `registerDevice(input, deps)` — registriert ein Geraet, gibt das
// Token GENAU EINMAL im Klartext zurueck und legt NUR dessen SHA-256-Hash ab (ADR 0025 Punkt 2). Zufall
// (`randomBytes`) wird hereingereicht → deterministisch testbar.

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
// 32 feste Bytes → deterministisches Token. Base64url-Kodierung wie in der Umsetzung erwartet.
const FIXED_32 = Buffer.alloc(32, 0xab);
const deps = {
  now: () => FIXED_NOW,
  randomBytes: (size: number) => Buffer.alloc(size, 0xab),
};

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface DeviceRow {
  readonly id: string;
  readonly kind: string;
  readonly token_hash: string;
}

describe('registerDevice — one-time plaintext token, only a hash is stored', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function deviceRows(tenantId: string): Promise<readonly DeviceRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<DeviceRow>(
        `select id, kind, token_hash from devices order by created_at`,
      );
      return res.rows;
    });
  }

  async function rawRows(tenantId: string): Promise<readonly Record<string, unknown>[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<Record<string, unknown>>(`select * from devices`);
      return res.rows;
    });
  }

  it('returns a base64url plaintext token (32 bytes) exactly once', async () => {
    const tenant = await seedTenant(migrator);
    const result = await registerDevice(
      { tenantId: tenant.id, kind: 'annahme_tablet', label: 'Tresen-Tablet (erfunden)' },
      deps,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token).toBe(FIXED_32.toString('base64url'));
    expect(typeof result.device_id).toBe('string');
  });

  it('stores only the SHA-256 hash of the token, never the plaintext', async () => {
    const tenant = await seedTenant(migrator);
    // Eigene feste Zufallsquelle: token_hash ist GLOBAL unique — mit den 0xab-Bytes aus Test 1 kollidierte
    // dieses Gerät sonst mit dem dort registrierten (Widerspruch zwischen den Tests, 2026-10-13 behoben).
    const result = await registerDevice(
      { tenantId: tenant.id, kind: 'owner_phone' },
      { ...deps, randomBytes: (size: number) => Buffer.alloc(size, 0xcd) },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const rows = await deviceRows(tenant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(result.device_id);
    expect(rows[0]?.kind).toBe('owner_phone');
    expect(rows[0]?.token_hash).toBe(sha256Hex(result.token));

    // Der Klartext taucht in KEINER Spalte auf (Regel 8): keine Zelle enthaelt das Token.
    const raw = await rawRows(tenant.id);
    const serialised = JSON.stringify(raw);
    expect(serialised.includes(result.token)).toBe(false);
  });

  it('rejects a schema-invalid input with invalid_input (never throws)', async () => {
    const tenant = await seedTenant(migrator);
    const result = await registerDevice(
      // Unbekannte Geraeteart → .strict/enum-Verstoss.
      { tenantId: tenant.id, kind: 'printer' as unknown as 'annahme_tablet' },
      deps,
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
  });
});
