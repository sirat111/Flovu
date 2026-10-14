import { resolveInvitationByToken } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedInvitation, seedUser, sha256Hex } from './helpers/seed-auth.js';

// AP-027, Plan B2: tenant-agnostischer Resolver `resolveInvitationByToken(token)` (ADR 0026
// Teilentscheidung 4, Skill fluvo-multi-tenant). Loest ein Klartext-Token GLOBAL (ueber den
// SHA-256-Hash) zur rohen Einladungszeile auf — oder `null` (unbekannt). Ablauf/Verbrauch wertet erst
// `redeemInvitation` unter `withTenant` aus (nicht der Resolver), damit das Einlösen atomar bleibt.
//
// ROT AUS DEM RICHTIGEN GRUND: `resolveInvitationByToken` ist in Phase 2 ein Stub (wirft `not
// implemented`); die Tabelle `invitations` entsteht erst mit Migration 0009 (Phase 3).

const WEEK_MS = 7 * 24 * 3600 * 1000;
const NOW = new Date('2026-10-13T09:00:00.000Z');
const EXPIRES = new Date(NOW.getTime() + WEEK_MS);

describe('resolveInvitationByToken — global token lookup, tenant-agnostic', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let userA: string;
  let userB: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    userA = await seedUser(migrator, tenantA.id, { role: 'owner', pinHash: null });
    userB = await seedUser(migrator, tenantB.id, { role: 'owner', pinHash: null });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('resolves a valid token to its tenant, invitation, user, purpose and timestamps', async () => {
    const token = freshToken();
    const invitationId = await seedInvitation(migrator, tenantA.id, {
      purpose: 'owner_setup',
      userId: userA,
      tokenHash: sha256Hex(token),
      expiresAt: EXPIRES,
    });
    const resolved = await resolveInvitationByToken(token);
    expect(resolved?.tenant_id).toBe(tenantA.id);
    expect(resolved?.invitation_id).toBe(invitationId);
    expect(resolved?.user_id).toBe(userA);
    expect(resolved?.purpose).toBe('owner_setup');
    expect(resolved?.used_at).toBeNull();
    expect(resolved?.expires_at.getTime()).toBe(EXPIRES.getTime());
  });

  it('returns null for an unknown token', async () => {
    expect(await resolveInvitationByToken(freshToken())).toBeNull();
  });

  it('resolves an already-used invitation too (redeem decides, not the resolver)', async () => {
    const token = freshToken();
    await seedInvitation(migrator, tenantA.id, {
      purpose: 'owner_reset',
      userId: userA,
      tokenHash: sha256Hex(token),
      expiresAt: EXPIRES,
      usedAt: NOW,
    });
    const resolved = await resolveInvitationByToken(token);
    expect(resolved?.purpose).toBe('owner_reset');
    expect(resolved?.used_at?.getTime()).toBe(NOW.getTime());
  });

  it('a token of tenant B resolves to B, never to A (two-tenant)', async () => {
    const tokenB = freshToken();
    const invitationB = await seedInvitation(migrator, tenantB.id, {
      purpose: 'owner_setup',
      userId: userB,
      tokenHash: sha256Hex(tokenB),
      expiresAt: EXPIRES,
    });
    const resolved = await resolveInvitationByToken(tokenB);
    expect(resolved?.tenant_id).toBe(tenantB.id);
    expect(resolved?.tenant_id).not.toBe(tenantA.id);
    expect(resolved?.invitation_id).toBe(invitationB);
  });
});
