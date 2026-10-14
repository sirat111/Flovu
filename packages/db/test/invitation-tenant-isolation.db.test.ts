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
import { freshToken, seedInvitation, seedUser, sha256Hex } from './helpers/seed-auth.js';

// AP-027, Plan B1 — Zwei-Tenant-Isolation der `invitations`-Tabelle auf DB-Ebene (Rolle `fluvo_app`, RLS
// greift): A sieht nie B (Lesen UND Schreiben), ohne Tenant-Kontext kein Zugriff, `token_hash` ist GLOBAL
// eindeutig (ueber die Tenant-Grenze hinweg — Grundlage des tenant-agnostischen Lookups), und der
// Lookup-Modus liest genau eine Zeile und kann weder INSERT noch UPDATE.
//
// ROT AUS DEM RICHTIGEN GRUND: `invitations` entsteht erst mit Migration 0009 (Phase 3); die Seeds
// scheitern bis dahin mit 42P01 (Tabelle fehlt).

const WEEK_MS = 7 * 24 * 3600 * 1000;

describe('AP-027 invitations are tenant-isolated at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let userA: string;
  let userB: string;
  let invitationB: string;
  const NOW = new Date('2026-10-13T09:00:00.000Z');
  const EXPIRES = new Date(NOW.getTime() + WEEK_MS);

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    userA = await seedUser(migrator, tenantA.id, {
      role: 'owner',
      pinHash: null,
      email: 'inhaber-a@example.invalid',
    });
    userB = await seedUser(migrator, tenantB.id, {
      role: 'owner',
      pinHash: null,
      email: 'inhaber-b@example.invalid',
    });
    await seedInvitation(migrator, tenantA.id, {
      purpose: 'owner_setup',
      userId: userA,
      tokenHash: sha256Hex(freshToken()),
      expiresAt: EXPIRES,
    });
    invitationB = await seedInvitation(migrator, tenantB.id, {
      purpose: 'owner_setup',
      userId: userB,
      tokenHash: sha256Hex(freshToken()),
      expiresAt: EXPIRES,
    });
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('A reads only its own invitations, never B', async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(`select tenant_id from invitations`);
      return res.rows;
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(rows.some((r) => r.tenant_id === tenantB.id)).toBe(false);
  });

  it("A cannot read B's invitation by id (RLS: foreign == invisible)", async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ id: string }>(`select id from invitations where id = $1`, [
        invitationB,
      ]);
      return res.rows;
    });
    expect(rows).toHaveLength(0);
  });

  it('denies inserting an invitation for tenant B while acting as tenant A (RLS WITH CHECK, 42501)', async () => {
    await expect(
      withTenant(tenantA.id, (tx) =>
        tx.execute(
          sql`insert into invitations
                (id, tenant_id, purpose, user_id, token_hash, expires_at, created_at)
              values (${randomUUID()}::uuid, ${tenantB.id}::uuid, 'owner_setup', ${userB}::uuid,
                      ${sha256Hex(freshToken())}, ${EXPIRES}::timestamptz, now())`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it("updating tenant B's invitation (used_at) while acting as tenant A affects 0 rows", async () => {
    const affected = await withTenant(tenantA.id, async (tx) => {
      const res = await tx.execute(
        sql`update invitations set used_at = now() where id = ${invitationB}`,
      );
      return (res as { rowCount: number | null }).rowCount;
    });
    expect(affected).toBe(0);
  });

  it('yields no rows without a tenant context (fresh connection, SQLSTATE 42704)', async () => {
    const fresh = await connectOrFail(newAppClient());
    try {
      await expect(fresh.query(`select count(*) from invitations`)).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await fresh.end().catch(() => {});
    }
  });

  it('enforces GLOBAL uniqueness of invitations.token_hash across tenant boundaries (23505)', async () => {
    const shared = sha256Hex(freshToken());
    await seedInvitation(migrator, tenantA.id, {
      purpose: 'owner_setup',
      userId: userA,
      tokenHash: shared,
      expiresAt: EXPIRES,
    });
    // Dasselbe Token-Hash fuer einen ANDEREN Tenant → verletzt die globale Eindeutigkeit (nicht nur je
    // Tenant), damit der tenant-agnostische Lookup eindeutig bleibt.
    await expect(
      seedInvitation(migrator, tenantB.id, {
        purpose: 'owner_setup',
        userId: userB,
        tokenHash: shared,
        expiresAt: EXPIRES,
      }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  // Lookup-Modus (Migration 0009, wie `devices`): Ist NUR `app.auth_token_hash` gesetzt (kein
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

    it('reads exactly the one invitation row with the given hash (positive control)', async () => {
      const hash = sha256Hex(freshToken());
      const id = await seedInvitation(migrator, tenantA.id, {
        purpose: 'owner_setup',
        userId: userA,
        tokenHash: hash,
        expiresAt: EXPIRES,
      });
      const rows = await inLookupMode(hash, async (c) => {
        const res = await c.query<{ id: string }>(`select id from invitations`);
        return res.rows;
      });
      expect(rows).toEqual([{ id }]);
    });

    it('rejects INSERT into invitations in lookup mode (42704)', async () => {
      const hash = sha256Hex(freshToken());
      await expect(
        inLookupMode(hash, async (c) => {
          await c.query(
            `insert into invitations
               (id, tenant_id, purpose, user_id, token_hash, expires_at, created_at)
             values ($1, $2, 'owner_setup', $3, $4, $5, now())`,
            [randomUUID(), tenantA.id, userA, sha256Hex(freshToken()), EXPIRES],
          );
        }),
      ).rejects.toMatchObject({ code: '42704' });
    });

    it('rejects UPDATE (used_at) of the looked-up invitation in lookup mode (42704)', async () => {
      const hash = sha256Hex(freshToken());
      await seedInvitation(migrator, tenantA.id, {
        purpose: 'owner_setup',
        userId: userA,
        tokenHash: hash,
        expiresAt: EXPIRES,
      });
      await expect(
        inLookupMode(hash, async (c) => {
          await c.query(`update invitations set used_at = now() where token_hash = $1`, [hash]);
        }),
      ).rejects.toMatchObject({ code: '42704' });
    });
  });
});
