import { setStaffPin } from '@fluvo/core';
import { resolveSession, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  freshToken,
  seedDevice,
  seedSession,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Ein neu gesetzter PIN holt den Zugang zurueck: jede zuvor offene Sitzung der Person endet in derselben
// Transaktion (ADR 0025). Beendet heisst `ended_at` plus Grund `pin_reset`, die Zeile bleibt als Historie.
// Sitzungen anderer Personen und anderer Restaurants bleiben gueltig.

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const NEW_PIN = '2468';

let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x1e);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

interface OpenSession {
  readonly sessionId: string;
  readonly token: string;
}

type SessionEnd = { ended_at: Date | null; end_reason: string | null };

describe('setStaffPin — ends the open sessions of the person', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Je Sitzung ein eigenes Geraet: je Geraet ist hoechstens eine Sitzung aktiv.
  async function openSession(tenantId: string, userId: string): Promise<OpenSession> {
    const deviceId = await seedDevice(migrator, tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const token = freshToken();
    const sessionId = await seedSession(migrator, tenantId, {
      userId,
      deviceId,
      tokenHash: sha256Hex(token),
      createdAt: FIXED_NOW,
      expiresAt: new Date(FIXED_NOW.getTime() + DAY_MS),
    });
    return { sessionId, token };
  }

  async function sessionEnd(tenantId: string, sessionId: string): Promise<SessionEnd | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<SessionEnd>(
        `select ended_at, end_reason from auth_sessions where id = $1`,
        [sessionId],
      );
      return res.rows[0];
    });
  }

  async function resetPin(tenantId: string, userId: string): Promise<void> {
    const result = await withTenant(tenantId, (tx) =>
      setStaffPin(tx, { userId, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(result.ok).toBe(true);
  }

  it('every open session of the person stops resolving, on each device', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const first = await openSession(tenant.id, userId);
    const second = await openSession(tenant.id, userId);
    expect(await resolveSession(first.token, FIXED_NOW)).not.toBeNull();
    expect(await resolveSession(second.token, FIXED_NOW)).not.toBeNull();

    await resetPin(tenant.id, userId);

    expect(await resolveSession(first.token, FIXED_NOW)).toBeNull();
    expect(await resolveSession(second.token, FIXED_NOW)).toBeNull();
  });

  it('keeps the session row and records ended_at (injected clock) and the reason pin_reset', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const session = await openSession(tenant.id, userId);

    await resetPin(tenant.id, userId);

    const row = await sessionEnd(tenant.id, session.sessionId);
    expect(row).toBeDefined();
    expect(row?.ended_at?.toISOString()).toBe(FIXED_NOW.toISOString());
    expect(row?.end_reason).toBe('pin_reset');
  });

  it('leaves an already ended session of the person as it was', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const endedEarlier = new Date(FIXED_NOW.getTime() - 60_000);
    const sessionId = await seedSession(migrator, tenant.id, {
      userId,
      deviceId,
      tokenHash: sha256Hex(freshToken()),
      createdAt: new Date(FIXED_NOW.getTime() - 120_000),
      expiresAt: new Date(FIXED_NOW.getTime() + DAY_MS),
      endedAt: endedEarlier,
      endReason: 'signed_out',
    });
    const open = await openSession(tenant.id, userId);

    await resetPin(tenant.id, userId);

    const row = await sessionEnd(tenant.id, sessionId);
    expect(row?.ended_at?.toISOString()).toBe(endedEarlier.toISOString());
    expect(row?.end_reason).toBe('signed_out');
    expect(await resolveSession(open.token, FIXED_NOW)).toBeNull();
  });

  it('the session of another person in the same restaurant stays valid', async () => {
    const tenant = await seedTenant(migrator);
    const target = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const colleague = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const targetSession = await openSession(tenant.id, target);
    const colleagueSession = await openSession(tenant.id, colleague);
    const ownerSession = await openSession(tenant.id, owner);

    await resetPin(tenant.id, target);

    expect(await resolveSession(targetSession.token, FIXED_NOW)).toBeNull();
    expect(await resolveSession(colleagueSession.token, FIXED_NOW)).not.toBeNull();
    expect(await resolveSession(ownerSession.token, FIXED_NOW)).not.toBeNull();
    const colleagueRow = await sessionEnd(tenant.id, colleagueSession.sessionId);
    expect(colleagueRow).toEqual({ ended_at: null, end_reason: null });
  });

  it('two-tenant: a session in restaurant B stays untouched when A resets a PIN', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const userA = await seedUser(migrator, tenantA.id, { role: 'annahme', pinHash: null });
    const userB = await seedUser(migrator, tenantB.id, { role: 'annahme', pinHash: null });
    const sessionA = await openSession(tenantA.id, userA);
    const sessionB = await openSession(tenantB.id, userB);

    await resetPin(tenantA.id, userA);
    // A nennt die Person aus B: unbekannt, und deren Sitzung bleibt bestehen.
    const foreign = await withTenant(tenantA.id, (tx) =>
      setStaffPin(
        tx,
        { userId: userB, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR },
        deps,
      ),
    );
    expect(foreign).toEqual({ ok: false, error: 'not_found' });

    expect(await resolveSession(sessionA.token, FIXED_NOW)).toBeNull();
    const resolvedB = await resolveSession(sessionB.token, FIXED_NOW);
    expect(resolvedB?.tenant_id).toBe(tenantB.id);
    expect(resolvedB?.user_id).toBe(userB);
    expect(await sessionEnd(tenantB.id, sessionB.sessionId)).toEqual({
      ended_at: null,
      end_reason: null,
    });
  });

  it('a rejected call ends no session', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const session = await openSession(tenant.id, userId);

    const forbidden = await withTenant(tenant.id, (tx) =>
      setStaffPin(
        tx,
        { userId, pin: NEW_PIN, role_of_caller: 'annahme', actor: OWNER_ACTOR },
        deps,
      ),
    );
    expect(forbidden).toEqual({ ok: false, error: 'forbidden' });
    const invalid = await withTenant(tenant.id, (tx) =>
      setStaffPin(tx, { userId, pin: '12', role_of_caller: 'owner', actor: OWNER_ACTOR }, deps),
    );
    expect(invalid).toEqual({ ok: false, error: 'invalid_input' });

    expect(await resolveSession(session.token, FIXED_NOW)).not.toBeNull();
  });
});
