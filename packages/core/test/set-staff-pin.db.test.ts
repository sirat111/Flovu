import { setStaffPin, signIn } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';
import { freshToken, seedDevice, seedUser, sha256Hex } from '../../db/test/helpers/seed-auth.js';

// AP-027, Plan B3: Kern-Befehl `setStaffPin(tx, input, deps)` (ADR 0026 Teilentscheidung 5). Setzt den
// PIN einer `annahme`-Person neu (hashPin). Rechte-Guard: nur `owner` (sonst `forbidden`). Fremde/
// unbekannte Person (RLS) → `not_found`. Ereignis `staff.pin_set` personenfrei (nur user_id — nie PIN).
//
// Ergaenzt im Review AP-027 (Sirat 2026-10-13: ein Inhaber je Restaurant): das ZIEL muss `annahme` sein —
// der Inhaber-Code wird nur ueber die Betreiber-Einladung `owner_reset` gesetzt, nie ueber `setStaffPin`
// (auch nicht der eigene) → `forbidden`.
//
// ROT AUS DEM RICHTIGEN GRUND: `setStaffPin` ist in Phase 2 ein Stub (wirft `not implemented`).

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const NEW_PIN = '2468';

let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x6a);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

describe('setStaffPin — owner-only PIN reset', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function pinHashOf(tenantId: string, userId: string): Promise<string | null> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ pin_hash: string | null }>(
        `select pin_hash from users where id = $1`,
        [userId],
      );
      return res.rows[0]?.pin_hash ?? null;
    });
  }

  async function pinSetEvents(tenantId: string): Promise<readonly { payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ payload: unknown }>(
        `select payload from order_events where type = 'staff.pin_set'`,
      );
      return res.rows;
    });
  }

  // ADR 0025 Punkt 3 (Review-Runde 2): beim Setzen 4–6 Ziffern — sonst `invalid_input`, pin_hash bleibt.
  it('PIN rule when setting: "12" and "abcd" are invalid_input and change nothing', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    for (const badPin of ['12', 'abcd']) {
      const result = await withTenant(tenant.id, (tx) =>
        setStaffPin(tx, { userId, pin: badPin, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
    }
    expect(await pinHashOf(tenant.id, userId)).toBeNull();
    expect(await pinSetEvents(tenant.id)).toHaveLength(0);
  });

  it('an owner resets the PIN so the person can sign in with the new code', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });

    const result = await withTenant(tenant.id, (tx) =>
      setStaffPin(tx, { userId, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result.ok).toBe(true);
    expect(await pinHashOf(tenant.id, userId)).not.toBeNull();

    const signed = await signIn({ deviceToken, userId, pin: NEW_PIN }, deps);
    expect(signed.ok).toBe(true);
  });

  it('writes staff.pin_set personenfrei (no PIN in payload)', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    await withTenant(tenant.id, (tx) =>
      setStaffPin(tx, { userId, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    const events = await pinSetEvents(tenant.id);
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events).includes(NEW_PIN)).toBe(false);
  });

  it('a non-owner caller is forbidden and changes nothing', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await withTenant(tenant.id, (tx) =>
      setStaffPin(
        tx,
        { userId, pin: NEW_PIN, role_of_caller: 'annahme', actor: OWNER_ACTOR },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await pinHashOf(tenant.id, userId)).toBeNull();
  });

  // Sirat 2026-10-13: ein Inhaber je Restaurant — sein Code wird nur per Betreiber-Einladung gesetzt.
  it('an owner cannot set the owner code (own or any owner) via setStaffPin: forbidden, unchanged', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const result = await withTenant(tenant.id, (tx) =>
      setStaffPin(
        tx,
        { userId: ownerId, pin: NEW_PIN, role_of_caller: 'owner', actor: `user:${ownerId}` },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await pinHashOf(tenant.id, ownerId)).toBeNull();
    expect(await pinSetEvents(tenant.id)).toHaveLength(0);
  });

  it('two-tenant: a user of B is not_found for A and stays unchanged', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const userB = await seedUser(migrator, tenantB.id, { role: 'annahme', pinHash: null });
    const result = await withTenant(tenantA.id, (tx) =>
      setStaffPin(
        tx,
        { userId: userB, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await pinHashOf(tenantB.id, userB)).toBeNull();
  });
});
