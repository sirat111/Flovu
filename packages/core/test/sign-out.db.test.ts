import { signOut } from '@fluvo/core';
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

// AP-026, Plan B3: Abmelde-Befehl `signOut(sessionToken)` — beendet die aktive Sitzung mit
// `ended_at` und `end_reason = 'signed_out'`. Ein unbekanntes Token → `session_unknown`.
//
// ROT AUS DEM RICHTIGEN GRUND: `signOut` ist in Phase 2 ein Stub (wirft `not implemented`); die
// Auth-Tabellen entstehen erst mit der AP-026-Migration (Phase 3).

describe('signOut — ends the active session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('sets ended_at and end_reason = signed_out on the active session', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: 'scrypt$test$erfundener-hash',
    });
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const sessionToken = freshToken();
    await seedSession(migrator, tenant.id, {
      userId,
      deviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: new Date('2026-10-13T06:00:00.000Z'),
      expiresAt: new Date('2026-10-14T06:00:00.000Z'),
    });

    const result = await signOut(sessionToken);
    expect(result).toMatchObject({ ok: true });

    const row = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ ended_at: Date | null; end_reason: string | null }>(
        `select ended_at, end_reason from auth_sessions where device_id = $1`,
        [deviceId],
      );
      return res.rows[0];
    });
    expect(row?.ended_at).not.toBeNull();
    expect(row?.end_reason).toBe('signed_out');
  });

  it('returns session_unknown for an unknown token', async () => {
    const result = await signOut(freshToken());
    expect(result).toEqual({ ok: false, reason: 'session_unknown' });
  });
});
