// Pool-Groesse >= 2 ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt — sonst liefen die
// beiden Einlöse-Versuche seriell und das Rennen um `used_at` waere nie belastet.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { redeemInvitation } from '@fluvo/core';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';
import { freshToken, seedInvitation, seedUser } from '../../db/test/helpers/seed-auth.js';

// AP-027, Plan B2: Nebenlaeufigkeit — zwei gleichzeitige Einlösungen DESSELBEN Tokens duerfen GENAU EINE
// Bestellung/… ergeben: eine gewinnt (ok), die andere wird generisch abgelehnt. Das bedingte
// `UPDATE invitations SET used_at WHERE used_at IS NULL … RETURNING` serialisiert das (nur ein Update
// trifft eine Zeile). Zeitabhaengig; flackert er, als Luecke melden statt die Erwartung aufzuweichen.
//
// ROT AUS DEM RICHTIGEN GRUND: `redeemInvitation` ist in Phase 2 ein Stub (wirft `not implemented`); die
// Tabelle `invitations` entsteht erst mit Migration 0009 (Phase 3).

const FIXED_NOW = new Date('2026-10-13T12:00:00.000Z');
const FUTURE = new Date(FIXED_NOW.getTime() + 7 * 24 * 3600 * 1000);
const PIN = '4242';

let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x3c);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

describe('redeemInvitation — concurrent redemptions: exactly one wins', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('two simultaneous redemptions of one token: one ok, one rejected, one device', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const token = freshToken();
    await seedInvitation(migrator, tenant.id, {
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(token),
      expiresAt: FUTURE,
    });

    const results = await Promise.all([
      redeemInvitation({ token, pin: PIN }, deps),
      redeemInvitation({ token, pin: PIN }, deps),
    ]);
    const ok = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toEqual({ ok: false, reason: 'invitation_invalid' });

    // Genau ein Gerät durch das eine erfolgreiche Einlösen.
    const deviceCount = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from devices`);
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(deviceCount).toBe(1);
  });
});
