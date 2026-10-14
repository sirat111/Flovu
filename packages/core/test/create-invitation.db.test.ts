import { createInvitation } from '@fluvo/core';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';
import { seedUser } from '../../db/test/helpers/seed-auth.js';

// AP-027, Plan B2: Kern-Befehl `createInvitation(input, deps)` (ADR 0026 Teilentscheidung 3). Stellt eine
// einmalige, ablaufende Einladung aus; bei `owner_setup` ohne `userId` legt er den Inhaber-`users`-Satz
// an (role owner, pin_hash null, email, active). Token GENAU EINMAL im Klartext, nur SHA-256-Hash
// gespeichert; `expires_at = now + 7 Tage`; Ereignis `invitation.created` (order_id null, Payload nur
// IDs — nie E-Mail, nie Token). Uhr/ID/Zufall hereingereicht → deterministisch.
//
// ROT AUS DEM RICHTIGEN GRUND: `createInvitation` ist in Phase 2 ein Stub (wirft `not implemented`); die
// Tabelle `invitations` entsteht erst mit Migration 0009 (Phase 3).

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
const WEEK_MS = 7 * 24 * 3600 * 1000;
const EMAIL = 'inhaber@example.invalid';

// Je Test eine EIGENE feste Zufallsquelle (Fuellbyte): `token_hash` ist GLOBAL unique, gleiche Bytes
// kollidierten sonst zwischen den Tests.
function depsWith(fill: number): {
  now: () => Date;
  newId: () => string;
  randomBytes: (size: number) => Buffer;
} {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => Buffer.alloc(size, fill),
  };
}

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface InvitationRow {
  readonly id: string;
  readonly purpose: string;
  readonly user_id: string;
  readonly token_hash: string;
  readonly used_at: Date | null;
  readonly expires_at: Date;
  readonly created_at: Date;
}

interface UserRow {
  readonly role: string;
  readonly pin_hash: string | null;
  readonly email: string | null;
  readonly active: boolean;
}

describe('createInvitation — one-time plaintext token, owner user bootstrap, 7-day expiry', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function invitationById(tenantId: string, id: string): Promise<InvitationRow | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<InvitationRow>(
        `select id, purpose, user_id, token_hash, used_at, expires_at, created_at
           from invitations where id = $1`,
        [id],
      );
      return res.rows[0];
    });
  }

  async function rawInvitationRows(tenantId: string): Promise<readonly Record<string, unknown>[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<Record<string, unknown>>(`select * from invitations`);
      return res.rows;
    });
  }

  async function userById(tenantId: string, id: string): Promise<UserRow | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<UserRow>(
        `select role, pin_hash, email, active from users where id = $1`,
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
        `select order_id, payload from order_events where type = 'invitation.created'`,
      );
      return res.rows;
    });
  }

  it('owner_setup without userId creates the owner user and returns the token once', async () => {
    const tenant = await seedTenant(migrator);
    const result = await createInvitation(
      {
        tenantId: tenant.id,
        purpose: 'owner_setup',
        displayName: 'Inhaber (erfunden)',
        email: EMAIL,
      },
      depsWith(0x11),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token).toBe(Buffer.alloc(32, 0x11).toString('base64url'));

    const user = await userById(tenant.id, result.user_id);
    expect(user).toBeDefined();
    expect(user?.role).toBe('owner');
    expect(user?.pin_hash).toBeNull();
    expect(user?.email).toBe(EMAIL);
    expect(user?.active).toBe(true);

    const invitation = await invitationById(tenant.id, result.invitation_id);
    expect(invitation).toBeDefined();
    expect(invitation?.purpose).toBe('owner_setup');
    expect(invitation?.user_id).toBe(result.user_id);
    expect(invitation?.token_hash).toBe(sha256Hex(result.token));
    expect(invitation?.used_at).toBeNull();
  });

  it('sets expires_at to now + 7 days from the injected clock', async () => {
    const tenant = await seedTenant(migrator);
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_setup', email: EMAIL },
      depsWith(0x12),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const invitation = await invitationById(tenant.id, result.invitation_id);
    expect(invitation?.expires_at.getTime()).toBe(FIXED_NOW.getTime() + WEEK_MS);
  });

  it('stores only the SHA-256 hash of the token, never the plaintext', async () => {
    const tenant = await seedTenant(migrator);
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_setup', email: EMAIL },
      depsWith(0x22),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const raw = await rawInvitationRows(tenant.id);
    expect(JSON.stringify(raw).includes(result.token)).toBe(false);
  });

  it('writes invitation.created without an order and with a personenfrei payload (no email/token/name)', async () => {
    const tenant = await seedTenant(migrator);
    const result = await createInvitation(
      {
        tenantId: tenant.id,
        purpose: 'owner_setup',
        displayName: 'Chefin (erfunden)',
        email: EMAIL,
      },
      depsWith(0x33),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const events = await createdEvents(tenant.id);
    expect(events).toHaveLength(1);
    expect(events[0]?.order_id).toBeNull();
    const serialised = JSON.stringify(events);
    expect(serialised.includes(EMAIL)).toBe(false);
    expect(serialised.includes(result.token)).toBe(false);
    expect(serialised.includes('Chefin (erfunden)')).toBe(false);
  });

  // --- Review AP-027: genau ein Inhaber je Restaurant (Sirat, 2026-10-13) ----------------------------

  it('owner_setup without userId is owner_exists once the tenant has an active owner (no second owner)', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const before = await userCount(tenant.id);
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_setup', email: EMAIL },
      depsWith(0x55),
    );
    expect(result).toEqual({ ok: false, error: 'owner_exists' });
    expect(await userCount(tenant.id)).toBe(before);
    expect(await createdEvents(tenant.id)).toHaveLength(0);
  });

  it('owner_setup without userId still works when only a DEACTIVATED owner exists (history)', async () => {
    const tenant = await seedTenant(migrator);
    await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null, active: false });
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_setup', email: EMAIL },
      depsWith(0x56),
    );
    expect(result.ok).toBe(true);
  });

  it('with a userId that is an annahme person (not the owner) → not_found, no invitation', async () => {
    const tenant = await seedTenant(migrator);
    const staffId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_reset', userId: staffId },
      depsWith(0x57),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await rawInvitationRows(tenant.id)).toHaveLength(0);
  });

  it('with a userId of a DEACTIVATED owner → not_found', async () => {
    const tenant = await seedTenant(migrator);
    const formerOwner = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      active: false,
    });
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_reset', userId: formerOwner },
      depsWith(0x58),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  // Review AP-027 TIG-S1: Betreiber-Pfad nennt Tenant B, aber die Person von A.
  it('two-tenant (operator path): tenantId B with a userId from A → not_found, nothing written in A or B', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const ownerA = await seedUser(migrator, tenantA.id, { role: 'owner', pinHash: null });
    const result = await createInvitation(
      { tenantId: tenantB.id, purpose: 'owner_reset', userId: ownerA },
      depsWith(0x59),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await rawInvitationRows(tenantA.id)).toHaveLength(0);
    expect(await rawInvitationRows(tenantB.id)).toHaveLength(0);
  });

  it('an unknown tenant_id is not_found (typed), not an FK error from the depths', async () => {
    const result = await createInvitation(
      { tenantId: randomUUID(), purpose: 'owner_setup', email: EMAIL },
      depsWith(0x5a),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  // Review-Runde 2 (security-reviewer R2, Muster redeem-invitation.db.test.ts Fault-Injection): ein Fehler
  // NACH dem Inhaber-INSERT (hier: die ID-Quelle wirft bei der zweiten ID, der Einladungs-ID) rollt die
  // GANZE Transaktion zurueck — kein `users`-Satz, keine Einladung, kein Ereignis. Der Inhaber-INSERT
  // laeuft zwar im SAVEPOINT, der schuetzt aber nur gegen die Unique-Kollision; alles andere faellt mit
  // der aeusseren Transaktion.
  it('fault injection: a throw after the owner INSERT rolls everything back (no user, no invitation, no event)', async () => {
    const tenant = await seedTenant(migrator);
    const before = await userCount(tenant.id);
    // `randomBytes` laeuft VOR der Transaktion (Token). Deshalb wirft hier `newId` beim ZWEITEN Aufruf:
    // der erste liefert die Inhaber-ID (INSERT geschieht), der zweite die Einladungs-ID → Fehler nach dem
    // Inhaber-INSERT, noch innerhalb von `withTenant`.
    let idCalls = 0;
    const throwingAfterOwner = {
      ...depsWith(0x5b),
      newId: (): string => {
        idCalls += 1;
        if (idCalls > 1) throw new Error('newId: injizierter Testfehler nach dem Inhaber-INSERT');
        return randomUUID();
      },
    };
    await expect(
      createInvitation(
        { tenantId: tenant.id, purpose: 'owner_setup', email: EMAIL },
        throwingAfterOwner,
      ),
    ).rejects.toThrow('injizierter Testfehler');
    expect(idCalls).toBe(2);

    expect(await userCount(tenant.id)).toBe(before);
    expect(await rawInvitationRows(tenant.id)).toHaveLength(0);
    expect(await createdEvents(tenant.id)).toHaveLength(0);

    // Der Tenant ist weiterhin einrichtbar — nichts ist haengen geblieben (kein verwaister Inhaber).
    const retry = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_setup', email: EMAIL },
      depsWith(0x5c),
    );
    expect(retry.ok).toBe(true);
  });

  it('with an existing userId binds to that user and creates no new one', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      email: EMAIL,
    });
    const before = await userCount(tenant.id);
    const result = await createInvitation(
      { tenantId: tenant.id, purpose: 'owner_reset', userId },
      depsWith(0x44),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user_id).toBe(userId);
    expect(await userCount(tenant.id)).toBe(before);
  });
});
