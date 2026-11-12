import { redeemInvitation, signIn } from '@fluvo/core';
import { resolveSession } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  type SeededTenant,
  freshToken,
  seedDevice,
  seedInvitation,
  seedSession,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Das Einloesen einer Einladung setzt den Inhaber-Code neu (ADR 0026). Damit ein uebernommener Zugang
// wirklich zurueckgeholt ist, enden dabei alle zuvor offenen Sitzungen des Inhabers: `ended_at` plus
// Grund `pin_reset`, die Zeile bleibt. Bei der ersten Einladung gibt es noch keine Sitzung.

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE = new Date(FIXED_NOW.getTime() + 7 * DAY_MS);
const PIN = '4242';

// Eigenes Fuellbyte: Geraete-Token sind global eindeutig, die Test-Datenbank teilen sich alle Dateien.
let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x1d);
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

describe('redeemInvitation — ends the open sessions of the owner', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedOwner(tenant: SeededTenant): Promise<string> {
    return seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
  }

  async function invite(
    tenantId: string,
    userId: string,
    purpose: 'owner_setup' | 'owner_reset',
    expiresAt: Date = FUTURE,
  ): Promise<string> {
    const token = freshToken();
    await seedInvitation(migrator, tenantId, {
      purpose,
      userId,
      tokenHash: sha256Hex(token),
      expiresAt,
    });
    return token;
  }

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

  async function sessionCount(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from auth_sessions`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('reset: every open session of the owner stops resolving and keeps its row with ended_at and reason', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedOwner(tenant);
    const phone = await openSession(tenant.id, ownerId);
    const tablet = await openSession(tenant.id, ownerId);
    const token = await invite(tenant.id, ownerId, 'owner_reset');
    expect(await resolveSession(phone.token, FIXED_NOW)).not.toBeNull();

    const result = await redeemInvitation({ token, pin: PIN }, deps);
    expect(result.ok).toBe(true);

    expect(await resolveSession(phone.token, FIXED_NOW)).toBeNull();
    expect(await resolveSession(tablet.token, FIXED_NOW)).toBeNull();
    for (const session of [phone, tablet]) {
      const row = await sessionEnd(tenant.id, session.sessionId);
      expect(row?.ended_at?.toISOString()).toBe(FIXED_NOW.toISOString());
      expect(row?.end_reason).toBe('pin_reset');
    }
  });

  it('reset: the session of a staff person in the same restaurant stays valid', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedOwner(tenant);
    const staffId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const ownerSession = await openSession(tenant.id, ownerId);
    const staffSession = await openSession(tenant.id, staffId);
    const token = await invite(tenant.id, ownerId, 'owner_reset');

    const result = await redeemInvitation({ token, pin: PIN }, deps);
    expect(result.ok).toBe(true);

    expect(await resolveSession(ownerSession.token, FIXED_NOW)).toBeNull();
    expect(await resolveSession(staffSession.token, FIXED_NOW)).not.toBeNull();
    expect(await sessionEnd(tenant.id, staffSession.sessionId)).toEqual({
      ended_at: null,
      end_reason: null,
    });
  });

  it('two-tenant: a reset in restaurant A leaves the owner session in restaurant B untouched', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const ownerA = await seedOwner(tenantA);
    const ownerB = await seedOwner(tenantB);
    const sessionA = await openSession(tenantA.id, ownerA);
    const sessionB = await openSession(tenantB.id, ownerB);
    const token = await invite(tenantA.id, ownerA, 'owner_reset');

    const result = await redeemInvitation({ token, pin: PIN }, deps);
    expect(result.ok).toBe(true);

    expect(await resolveSession(sessionA.token, FIXED_NOW)).toBeNull();
    const resolvedB = await resolveSession(sessionB.token, FIXED_NOW);
    expect(resolvedB?.tenant_id).toBe(tenantB.id);
    expect(resolvedB?.user_id).toBe(ownerB);
    expect(await sessionEnd(tenantB.id, sessionB.sessionId)).toEqual({
      ended_at: null,
      end_reason: null,
    });
  });

  it('a rejected redemption ends no session', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedOwner(tenant);
    const session = await openSession(tenant.id, ownerId);
    const expiredToken = await invite(
      tenant.id,
      ownerId,
      'owner_reset',
      new Date(FIXED_NOW.getTime() - 1000),
    );

    const result = await redeemInvitation({ token: expiredToken, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invitation_invalid' });

    expect(await resolveSession(session.token, FIXED_NOW)).not.toBeNull();
  });

  it('first invitation: redeems with no session present, and the sign-in afterwards yields a valid session', async () => {
    const tenant = await seedTenant(migrator);
    const ownerId = await seedOwner(tenant);
    const token = await invite(tenant.id, ownerId, 'owner_setup');

    const result = await redeemInvitation({ token, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await sessionCount(tenant.id)).toBe(0);

    const signed = await signIn(
      { deviceToken: result.device_token, userId: result.user_id, pin: PIN },
      deps,
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    const resolved = await resolveSession(signed.session_token, FIXED_NOW);
    expect(resolved?.user_id).toBe(ownerId);
  });
});
