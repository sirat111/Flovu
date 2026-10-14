import { deactivateUser, hashPin, signIn } from '@fluvo/core';
import { resolveSession, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';
import {
  freshToken,
  seedDevice,
  seedSession,
  seedUser,
  sha256Hex,
} from '../../db/test/helpers/seed-auth.js';

// AP-027, Plan B3: Kern-Befehl `deactivateUser(tx, input, deps)` (ADR 0026 Teilentscheidung 5). Setzt
// `active=false` (nie loeschen). Nur `owner` (sonst `forbidden`); fremde ID (RLS) → `not_found`; doppelt
// → `changed:false`. GUARD: der Inhaber kann NIE deaktiviert werden → `last_owner`. Nach der
// Deaktivierung ist `signIn` `invalid_credentials` und `resolveSession` `null`. Ereignis
// `staff.deactivated` personenfrei.
//
// Umformuliert im Review AP-027 (Anforderung geaendert — Sirat 2026-10-13: „Es gibt genau einen Inhaber je
// Restaurant"): vorher „ein owner darf deaktiviert werden, solange ein zweiter aktiver owner bleibt";
// jetzt gibt es keinen zweiten Inhaber (DB: `users_tenant_single_owner_uq`), der Inhaber ist immer der
// letzte → `last_owner` ohne Ausnahme. Ein Inhaberwechsel ist ein Betreiber-Vorgang (Folge-AP).
//
// ROT AUS DEM RICHTIGEN GRUND: `deactivateUser` ist in Phase 2 ein Stub (wirft `not implemented`).

const FIXED_NOW = new Date('2026-10-13T09:00:00.000Z');
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const PIN = '1357';

let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x4d);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

describe('deactivateUser — owner-only, last-owner guard, idempotent', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function isActive(tenantId: string, userId: string): Promise<boolean | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ active: boolean }>(
        `select active from users where id = $1`,
        [userId],
      );
      return res.rows[0]?.active;
    });
  }

  async function deactivatedEvents(tenantId: string): Promise<readonly { payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ payload: unknown }>(
        `select payload from order_events where type = 'staff.deactivated'`,
      );
      return res.rows;
    });
  }

  it('an owner deactivates an annahme user (changed), writing a personenfrei event', async () => {
    const tenant = await seedTenant(migrator);
    // Ein aktiver owner bleibt (damit der last_owner-Guard nicht greift).
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });

    const result = await withTenant(tenant.id, (tx) =>
      deactivateUser(tx, { userId, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result).toEqual({ ok: true, user_id: userId, changed: true });
    expect(await isActive(tenant.id, userId)).toBe(false);
    const events = await deactivatedEvents(tenant.id);
    expect(events).toHaveLength(1);
  });

  it('a second deactivation is a no-op (changed:false)', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    await withTenant(tenant.id, (tx) =>
      deactivateUser(tx, { userId, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    const again = await withTenant(tenant.id, (tx) =>
      deactivateUser(tx, { userId, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(again).toEqual({ ok: true, user_id: userId, changed: false });
  });

  it('after deactivation signIn is invalid_credentials and resolveSession is null', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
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
      deactivateUser(tx, { userId, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );

    const signed = await signIn({ deviceToken, userId, pin: PIN }, deps);
    expect(signed).toEqual({ ok: false, reason: 'invalid_credentials' });
    expect(await resolveSession(sessionToken, FIXED_NOW)).toBeNull();
  });

  it('a non-owner caller is forbidden and changes nothing', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await withTenant(tenant.id, (tx) =>
      deactivateUser(tx, { userId, role_of_caller: 'annahme', actor: OWNER_ACTOR }, deps),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await isActive(tenant.id, userId)).toBe(true);
  });

  it('two-tenant: a user of B is not_found for A and stays active', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const userB = await seedUser(migrator, tenantB.id, { role: 'annahme', pinHash: null });
    const result = await withTenant(tenantA.id, (tx) =>
      deactivateUser(tx, { userId: userB, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await isActive(tenantB.id, userB)).toBe(true);
  });

  it('refuses to deactivate the owner (last_owner) — the owner is always the last one', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const result = await withTenant(tenant.id, (tx) =>
      deactivateUser(tx, { userId: ownerId, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result).toEqual({ ok: false, error: 'last_owner' });
    expect(await isActive(tenant.id, ownerId)).toBe(true);
    expect(await deactivatedEvents(tenant.id)).toHaveLength(0);
  });

  // Umformuliert (vorher: „allows deactivating one owner while another active owner remains"). Sirat
  // 2026-10-13: ein Inhaber je Restaurant — einen zweiten aktiven owner gibt es nicht (die DB weist ihn
  // mit 23505 ab, s. auth-tables-rls-grants.db.test.ts). Der Inhaber bleibt auch dann unantastbar, wenn
  // weitere Personen (annahme) im Tenant existieren.
  it('refuses to deactivate the owner even when other (annahme) users exist', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await withTenant(tenant.id, (tx) =>
      deactivateUser(tx, { userId: ownerId, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result).toEqual({ ok: false, error: 'last_owner' });
    expect(await isActive(tenant.id, ownerId)).toBe(true);
  });
});
