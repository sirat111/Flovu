import { randomUUID } from 'node:crypto';
import { withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, seedSession, seedUser, sha256Hex } from './helpers/seed-auth.js';

// AP-026, Plan B1 — Zwei-Tenant-Isolation der vier Auth-Tabellen auf DB-Ebene (Rolle `fluvo_app`, RLS
// greift): A sieht nie B (Lesen UND Schreiben), ohne Tenant-Kontext kein Zugriff, und `token_hash` ist
// GLOBAL eindeutig (ueber die Tenant-Grenze hinweg — Grundlage des tenant-agnostischen Lookups).
//
// ROT AUS DEM RICHTIGEN GRUND: Die Tabellen entstehen erst mit der AP-026-Migration (Phase 3); die
// Seeds scheitern bis dahin mit 42P01 (Tabelle fehlt).

describe('AP-026 auth tables are tenant-isolated at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let userA: string;
  let userB: string;
  let deviceA: string;
  let deviceB: string;
  const PIN_HASH = 'scrypt$test$erfundener-hash';

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    userA = await seedUser(migrator, tenantA.id, { role: 'annahme', pinHash: PIN_HASH });
    userB = await seedUser(migrator, tenantB.id, { role: 'annahme', pinHash: PIN_HASH });
    deviceA = await seedDevice(migrator, tenantA.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    deviceB = await seedDevice(migrator, tenantB.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const now = new Date('2026-10-13T09:00:00.000Z');
    const in24h = new Date(now.getTime() + 24 * 3600 * 1000);
    await seedSession(migrator, tenantA.id, {
      userId: userA,
      deviceId: deviceA,
      tokenHash: sha256Hex(freshToken()),
      createdAt: now,
      expiresAt: in24h,
    });
    await seedSession(migrator, tenantB.id, {
      userId: userB,
      deviceId: deviceB,
      tokenHash: sha256Hex(freshToken()),
      createdAt: now,
      expiresAt: in24h,
    });
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('A reads only its own users/devices/sessions, never B', async () => {
    const seen = await runAsTenant(app, tenantA.id, async () => {
      const u = await app.query<{ tenant_id: string }>(`select tenant_id from users`);
      const d = await app.query<{ tenant_id: string }>(`select tenant_id from devices`);
      const s = await app.query<{ tenant_id: string }>(`select tenant_id from auth_sessions`);
      return { u: u.rows, d: d.rows, s: s.rows };
    });
    for (const rows of [seen.u, seen.d, seen.s]) {
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
      expect(rows.some((r) => r.tenant_id === tenantB.id)).toBe(false);
    }
  });

  it("A cannot read B's user by id (RLS: foreign == invisible)", async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ id: string }>(`select id from users where id = $1`, [userB]);
      return res.rows;
    });
    expect(rows).toHaveLength(0);
  });

  it('denies inserting a device for tenant B while acting as tenant A (RLS WITH CHECK, 42501)', async () => {
    await expect(
      withTenant(tenantA.id, (tx) =>
        tx.execute(
          sql`insert into devices (id, tenant_id, kind, token_hash, created_at)
              values (${randomUUID()}::uuid, ${tenantB.id}::uuid, 'annahme_tablet', ${sha256Hex(
                freshToken(),
              )}, now())`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it("updating tenant B's device (revoke) while acting as tenant A affects 0 rows", async () => {
    const affected = await withTenant(tenantA.id, async (tx) => {
      const res = await tx.execute(
        sql`update devices set revoked_at = now() where id = ${deviceB}`,
      );
      return (res as { rowCount: number | null }).rowCount;
    });
    expect(affected).toBe(0);
  });

  it('yields no rows without a tenant context (fresh connection, SQLSTATE 42704)', async () => {
    const fresh = await connectOrFail(newAppClient());
    try {
      await expect(fresh.query(`select count(*) from users`)).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await fresh.end().catch(() => {});
    }
  });

  it('enforces GLOBAL uniqueness of devices.token_hash across tenant boundaries (23505)', async () => {
    const shared = sha256Hex(freshToken());
    await seedDevice(migrator, tenantA.id, { kind: 'annahme_tablet', tokenHash: shared });
    // Dasselbe Token-Hash fuer einen ANDEREN Tenant → verletzt die globale Eindeutigkeit (nicht nur je
    // Tenant), damit der tenant-agnostische Lookup eindeutig bleibt.
    await expect(
      seedDevice(migrator, tenantB.id, { kind: 'annahme_tablet', tokenHash: shared }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  // Lookup-Modus (Migration 0008, Review AP-026 R1): Ist NUR `app.auth_token_hash` gesetzt (kein
  // `app.tenant_id`), darf GENAU die eine Token-Zeile gelesen werden — Schreiben verlangt weiterhin den
  // Tenant. Der WITH-CHECK-Zweig der Policy liest `app.tenant_id` ohne `missing_ok` → ohne Tenant
  // scheitert jeder INSERT/UPDATE laut mit 42704 (unbekannter Konfigurationsparameter), nie still.
  describe('lookup mode (app.auth_token_hash set, app.tenant_id unset) is read-only', () => {
    async function inLookupMode<T>(hash: string, fn: (c: Client) => Promise<T>): Promise<T> {
      const fresh = await connectOrFail(newAppClient());
      try {
        await fresh.query('begin');
        try {
          await fresh.query(`select set_config('app.auth_token_hash', $1, true)`, [hash]);
          return await fn(fresh);
        } finally {
          await fresh.query('rollback').catch(() => {});
        }
      } finally {
        await fresh.end().catch(() => {});
      }
    }

    it('reads exactly the one device row with the given hash (positive control)', async () => {
      const hash = sha256Hex(freshToken());
      const id = await seedDevice(migrator, tenantA.id, {
        kind: 'annahme_tablet',
        tokenHash: hash,
      });
      const rows = await inLookupMode(hash, async (c) => {
        const res = await c.query<{ id: string }>(`select id from devices`);
        return res.rows;
      });
      expect(rows).toEqual([{ id }]);
    });

    it('rejects INSERT into devices in lookup mode (42704)', async () => {
      const hash = sha256Hex(freshToken());
      await expect(
        inLookupMode(hash, async (c) => {
          await c.query(
            `insert into devices (id, tenant_id, kind, token_hash, created_at)
             values ($1, $2, 'annahme_tablet', $3, now())`,
            [randomUUID(), tenantA.id, sha256Hex(freshToken())],
          );
        }),
      ).rejects.toMatchObject({ code: '42704' });
    });

    it('rejects UPDATE (revoke) of the looked-up device in lookup mode (42704)', async () => {
      const hash = sha256Hex(freshToken());
      await seedDevice(migrator, tenantA.id, { kind: 'annahme_tablet', tokenHash: hash });
      await expect(
        inLookupMode(hash, async (c) => {
          await c.query(`update devices set revoked_at = now() where token_hash = $1`, [hash]);
        }),
      ).rejects.toMatchObject({ code: '42704' });
    });

    it('rejects INSERT into auth_sessions in lookup mode (42704)', async () => {
      const hash = sha256Hex(freshToken());
      await expect(
        inLookupMode(hash, async (c) => {
          await c.query(
            `insert into auth_sessions (tenant_id, user_id, device_id, token_hash, created_at, expires_at)
             values ($1, $2, $3, $4, now(), now() + interval '1 day')`,
            [tenantA.id, userA, deviceA, sha256Hex(freshToken())],
          );
        }),
      ).rejects.toMatchObject({ code: '42704' });
    });

    it('rejects UPDATE (end) of the looked-up session in lookup mode (42704)', async () => {
      const hash = sha256Hex(freshToken());
      const now = new Date('2026-10-13T11:00:00.000Z');
      // Als bereits BEENDETE Sitzung geseedet: beforeAll haelt die eine aktive Sitzung je Geraet.
      await seedSession(migrator, tenantA.id, {
        userId: userA,
        deviceId: deviceA,
        tokenHash: hash,
        createdAt: now,
        expiresAt: new Date(now.getTime() + 24 * 3600 * 1000),
        endedAt: now,
        endReason: 'signed_out',
      });
      await expect(
        inLookupMode(hash, async (c) => {
          await c.query(`update auth_sessions set end_reason = 'expired' where token_hash = $1`, [
            hash,
          ]);
        }),
      ).rejects.toMatchObject({ code: '42704' });
    });
  });

  it('enforces GLOBAL uniqueness of auth_sessions.token_hash across tenant boundaries (23505)', async () => {
    const shared = sha256Hex(freshToken());
    const now = new Date('2026-10-13T10:00:00.000Z');
    const in24h = new Date(now.getTime() + 24 * 3600 * 1000);
    // Als BEENDETE Sitzung geseedet: beforeAll hält bereits die eine aktive Sitzung je Gerät
    // (partieller Unique auth_sessions_device_active_uq, ADR 0025 P5). Geprüft wird hier nur die
    // globale Eindeutigkeit von token_hash — die gilt unabhängig vom Sitzungszustand.
    await seedSession(migrator, tenantA.id, {
      userId: userA,
      deviceId: deviceA,
      tokenHash: shared,
      createdAt: now,
      expiresAt: in24h,
      endedAt: now,
      endReason: 'signed_out',
    });
    await expect(
      seedSession(migrator, tenantB.id, {
        userId: userB,
        deviceId: deviceB,
        tokenHash: shared,
        createdAt: now,
        expiresAt: in24h,
      }),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
