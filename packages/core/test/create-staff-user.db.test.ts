import { createStaffUser, registerDevice } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateStaffUserInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';
import { searchableFor } from './helpers/control-values.js';

// Kern-Befehl `createStaffUser(tx, input, deps)` (ADR 0026 Teilentscheidung 5). Legt eine Person an
// (IMMER `annahme`, optional mit Start-PIN → hashPin). Rechte-Guard: nur `owner` (sonst `forbidden`).
// Ereignis `staff.created` personenfrei (nur user_id + role — nie display_name, nie PIN).
// ADR 0026 N1: „Es gibt genau einen Inhaber je Restaurant" — die Eingabe traegt deshalb KEINE
// `role`, der Kern setzt `annahme`; ein mitgeschicktes `role` ist ein Fremdfeld → `invalid_input`.
// Idempotenz: Gleicher Schluessel mit gleichem Namen ist dieselbe Person; ein anderer Name oder ein Schluessel
// eines anderen Ereignisses ist `idempotency_key_reused`, ohne etwas zu schreiben. Die Rolle zaehlt vor dem
// Schluessel.

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const NAME = 'Neue Annahme (erfunden)';

let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x9a);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

interface UserRow {
  readonly role: string;
  readonly display_name: string;
  readonly pin_hash: string | null;
  readonly active: boolean;
}

describe('createStaffUser — owner-only, personenfrei event', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function userById(tenantId: string, id: string): Promise<UserRow | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<UserRow>(
        `select role, display_name, pin_hash, active from users where id = $1`,
        [id],
      );
      return res.rows[0];
    });
  }

  async function userCount(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from users`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function createdEvents(
    tenantId: string,
  ): Promise<readonly { order_id: string | null; payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ order_id: string | null; payload: unknown }>(
        `select order_id, payload from order_events where type = 'staff.created'`,
      );
      return res.rows;
    });
  }

  // ADR 0025 Punkt 3: Start-PIN beim Setzen 4–6 Ziffern — sonst `invalid_input`, nichts
  // angelegt.
  it('PIN rule when setting: "12" and "abcd" are invalid_input and create nothing', async () => {
    const tenant = await seedTenant(migrator);
    const before = await userCount(tenant.id);
    for (const badPin of ['12', 'abcd']) {
      const result = await withTenant(tenant.id, (tx) =>
        createStaffUser(
          tx,
          { displayName: NAME, pin: badPin, role_of_caller: 'owner', actor: OWNER_ACTOR },
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
    }
    expect(await userCount(tenant.id)).toBe(before);
    expect(await createdEvents(tenant.id)).toHaveLength(0);
  });

  it('an owner creates an annahme user with a start PIN', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      createStaffUser(
        tx,
        {
          displayName: NAME,
          pin: '1357',
          role_of_caller: 'owner',
          actor: OWNER_ACTOR,
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const user = await userById(tenant.id, result.user_id);
    // Rolle kommt vom Kern, nicht aus der Eingabe (ADR 0026 N1: ein Inhaber je Restaurant).
    expect(user?.role).toBe('annahme');
    expect(user?.display_name).toBe(NAME);
    expect(user?.pin_hash).not.toBeNull();
    expect(user?.active).toBe(true);
  });

  it('writes staff.created without an order and personenfrei (no display_name, no PIN)', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      createStaffUser(
        tx,
        {
          displayName: NAME,
          pin: '1357',
          role_of_caller: 'owner',
          actor: OWNER_ACTOR,
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    const events = await createdEvents(tenant.id);
    expect(events).toHaveLength(1);
    expect(events[0]?.order_id).toBeNull();
    const serialised = JSON.stringify(events);
    expect(serialised.includes(NAME)).toBe(false);
    expect(searchableFor(serialised, '1357')).not.toContain('1357');
  });

  // ADR 0026 N1: ein Inhaber je Restaurant — es gibt keinen Weg, ueber `createStaffUser` einen
  // (zweiten) Inhaber anzulegen. Ein `role` in der Eingabe ist ein Fremdfeld (`.strict()`).
  it('a role in the input (even "owner") is a foreign field: invalid_input, nothing created', async () => {
    const tenant = await seedTenant(migrator);
    const before = await userCount(tenant.id);
    // Typ absichtlich erweitert (kein Cast): so kommt das Fremdfeld durch die Signatur zum Schema.
    const withRole: CreateStaffUserInput & { readonly role: string } = {
      role: 'owner',
      displayName: NAME,
      role_of_caller: 'owner',
      actor: OWNER_ACTOR,
    };
    const result = await withTenant(tenant.id, (tx) => createStaffUser(tx, withRole, deps));
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await userCount(tenant.id)).toBe(before);
  });

  it('a non-owner caller is forbidden and creates nothing', async () => {
    const tenant = await seedTenant(migrator);
    const before = await userCount(tenant.id);
    const result = await withTenant(tenant.id, (tx) =>
      createStaffUser(
        tx,
        {
          displayName: NAME,
          role_of_caller: 'annahme',
          actor: OWNER_ACTOR,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await userCount(tenant.id)).toBe(before);
  });

  it('the same key with the same name is the same person: one user, one event', async () => {
    const tenant = await seedTenant(migrator);
    const input = {
      displayName: NAME,
      pin: '1357',
      idempotency_key: randomUUID(),
      role_of_caller: 'owner' as const,
      actor: OWNER_ACTOR,
    };
    const first = await withTenant(tenant.id, (tx) => createStaffUser(tx, input, deps));
    const again = await withTenant(tenant.id, (tx) => createStaffUser(tx, input, deps));
    expect(first.ok).toBe(true);
    expect(again).toEqual(first);
    expect(await userCount(tenant.id)).toBe(1);
    expect(await createdEvents(tenant.id)).toHaveLength(1);
  });

  it('the same key with another name is idempotency_key_reused and writes nothing', async () => {
    const tenant = await seedTenant(migrator);
    const key = randomUUID();
    const base = { idempotency_key: key, role_of_caller: 'owner' as const, actor: OWNER_ACTOR };
    await withTenant(tenant.id, (tx) => createStaffUser(tx, { ...base, displayName: NAME }, deps));
    const other = await withTenant(tenant.id, (tx) =>
      createStaffUser(tx, { ...base, displayName: 'Andere Person (erfunden)' }, deps),
    );
    expect(other).toEqual({ ok: false, error: 'idempotency_key_reused' });
    expect(await userCount(tenant.id)).toBe(1);
    expect(await createdEvents(tenant.id)).toHaveLength(1);
  });

  it('a key that belongs to another event is idempotency_key_reused', async () => {
    const tenant = await seedTenant(migrator);
    const key = randomUUID();
    const device = await registerDevice(
      { tenantId: tenant.id, kind: 'annahme_tablet', idempotency_key: key },
      deps,
    );
    expect(device.ok).toBe(true);
    const result = await withTenant(tenant.id, (tx) =>
      createStaffUser(
        tx,
        { displayName: NAME, idempotency_key: key, role_of_caller: 'owner', actor: OWNER_ACTOR },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'idempotency_key_reused' });
    expect(await userCount(tenant.id)).toBe(0);
  });

  it('checks the role before the key: annahme with a known key is forbidden', async () => {
    const tenant = await seedTenant(migrator);
    const key = randomUUID();
    await withTenant(tenant.id, (tx) =>
      createStaffUser(
        tx,
        { displayName: NAME, idempotency_key: key, role_of_caller: 'owner', actor: OWNER_ACTOR },
        deps,
      ),
    );
    const result = await withTenant(tenant.id, (tx) =>
      createStaffUser(
        tx,
        { displayName: NAME, idempotency_key: key, role_of_caller: 'annahme', actor: OWNER_ACTOR },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
  });

  it('two-tenant: the same key in B creates its own person', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const input = {
      displayName: NAME,
      idempotency_key: randomUUID(),
      role_of_caller: 'owner' as const,
      actor: OWNER_ACTOR,
    };
    const inA = await withTenant(tenantA.id, (tx) => createStaffUser(tx, input, deps));
    const inB = await withTenant(tenantB.id, (tx) => createStaffUser(tx, input, deps));
    expect(inA.ok && inB.ok).toBe(true);
    if (!inA.ok || !inB.ok) return;
    expect(inB.user_id).not.toBe(inA.user_id);
    expect(await userCount(tenantB.id)).toBe(1);
  });

  it('two-tenant: the new user lands only in A, B is untouched', async () => {
    const tenantA: SeededTenant = await seedTenant(migrator);
    const tenantB: SeededTenant = await seedTenant(migrator);
    const beforeB = await userCount(tenantB.id);
    const result = await withTenant(tenantA.id, (tx) =>
      createStaffUser(tx, { displayName: NAME, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await userById(tenantA.id, result.user_id)).toBeDefined();
    expect(await userById(tenantB.id, result.user_id)).toBeUndefined();
    expect(await userCount(tenantB.id)).toBe(beforeB);
  });
});
