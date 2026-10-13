// Pool-Groesse >= 2 ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt — sonst liefen die
// beiden Anmeldeversuche seriell und das Rennen um den Fehlversuchs-Zaehler waere nie belastet.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { hashPin, signIn } from '@fluvo/core';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';
import { freshToken, seedDevice, seedUser, sha256Hex } from '../../db/test/helpers/seed-auth.js';

// AP-026, Plan B3: Nebenlaeufigkeit — zwei gleichzeitige Fehlversuche derselben Person muessen BEIDE
// zaehlen (kein verlorenes Update auf dem Zaehler). Zeitabhaengig; flackert er, als Luecke melden statt
// die Erwartung aufzuweichen.
//
// ROT AUS DEM RICHTIGEN GRUND: `signIn`/`hashPin` sind in Phase 2 Stubs (werfen `not implemented`); die
// Auth-Tabellen entstehen erst mit der AP-026-Migration (Phase 3).

const PIN = '1357';
const WRONG = '2468';
// Signatur um IdSource erweitert, Review AP-026 R1 (C1): `signIn` reicht `newId` an `beginShift` durch
// (ADR 0020 „ID-Erzeuger hereingereicht") statt selbst `randomUUID` zu ziehen.
// Zufall je Aufruf VERSCHIEDEN: zwei gleichzeitige Erfolge brauchen zwei verschiedene Sitzungs-Token
// (`token_hash` ist global eindeutig).
let randomCounter = 1;
const deps = {
  now: () => new Date('2026-10-13T12:00:00.000Z'),
  newId: () => randomUUID(),
  randomBytes: (size: number) => {
    const buf = Buffer.alloc(size, 0x5a);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

describe('signIn — concurrent failed attempts both count', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('two simultaneous wrong PINs raise the user failure count to 2', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const pinHash = await hashPin(PIN, deps);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash });

    await Promise.all([
      signIn({ deviceToken, userId, pin: WRONG }, deps),
      signIn({ deviceToken, userId, pin: WRONG }, deps),
    ]);

    const count = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ failed_count: string | number }>(
        `select failed_count from auth_attempts where subject_kind = 'user' and subject_id = $1`,
        [userId],
      );
      return Number(res.rows[0]?.failed_count ?? '0');
    });
    // Kein verlorenes Update: beide Fehlversuche sind gezaehlt.
    expect(count).toBe(2);
  });

  // Review AP-026 R1 (T2): Zwei GLEICHZEITIGE Erfolge verschiedener Personen am selben Geraet duerfen
  // nicht am partiellen Unique `auth_sessions_device_active_uq` scheitern (23505 → 500). Das `FOR UPDATE`
  // auf der Geraetezeile serialisiert beide; der zweite sieht die Sitzung des ersten und ersetzt sie.
  it('two simultaneous successful sign-ins at one device: no throw, exactly one active session, one replaced', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const m1 = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: await hashPin(PIN, deps),
    });
    const m2 = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: await hashPin(PIN, deps),
    });

    const results = await Promise.all([
      signIn({ deviceToken, userId: m1, pin: PIN }, deps),
      signIn({ deviceToken, userId: m2, pin: PIN }, deps),
    ]);
    for (const r of results) expect(r.ok).toBe(true);

    const sessions = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ ended_at: Date | null; end_reason: string | null }>(
        `select ended_at, end_reason from auth_sessions where device_id = $1`,
        [deviceId],
      );
      return res.rows;
    });
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.ended_at === null)).toHaveLength(1);
    expect(sessions.filter((s) => s.end_reason === 'replaced')).toHaveLength(1);
  });
});
