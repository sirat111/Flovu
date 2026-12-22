import { hashPin, signIn } from '@fluvo/core';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  freshToken,
  seedDevice,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import { searchableFor } from './helpers/control-values.js';

// Anmelde-Befehl `signIn` (FA-19, ADR 0025 Punkt 3–6/8, ADR 0036). Person antippen + PIN am
// registrierten Geraet; Sitzung OHNE Schicht (ADR 0036 D1); Sperre nach 5 Fehlversuchen je Geraet UND
// Person; Ereignisse personenfrei (nie PIN/Token).
//
// Zeitabhaengige Erwartungen nutzen die hereingereichte Uhr (keine echten Wartezeiten).

const PIN = '1357';
const WRONG = '2468';
const FIVE_MIN_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;

// Hereingereichte Uhr (mutierbar) und eine deterministische, je Aufruf VERSCHIEDENE Zufallsquelle
// (Salt/Session-Token muessen sich unterscheiden).
let nowValue = new Date('2026-10-13T09:00:00.000Z');
let randomCounter = 1;
const deps = {
  now: () => nowValue,
  newId: () => randomUUID(),
  randomBytes: (size: number) => {
    const buf = Buffer.alloc(size);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

interface Scenario {
  readonly tenantId: string;
  readonly deviceToken: string;
  readonly deviceId: string;
  readonly userId: string;
}

describe('signIn — PIN login at a registered device', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  beforeEach(() => {
    nowValue = new Date('2026-10-13T09:00:00.000Z');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function scenario(): Promise<Scenario> {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const pinHash = await hashPin(PIN, deps);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash });
    return { tenantId: tenant.id, deviceToken, deviceId, userId };
  }

  async function sessionsOfDevice(
    tenantId: string,
    deviceId: string,
  ): Promise<readonly { token_hash: string; ended_at: Date | null; end_reason: string | null }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        token_hash: string;
        ended_at: Date | null;
        end_reason: string | null;
      }>(
        `select token_hash, ended_at, end_reason from auth_sessions where device_id = $1 order by created_at`,
        [deviceId],
      );
      return res.rows;
    });
  }

  async function openShiftsOf(
    tenantId: string,
    userId: string,
  ): Promise<readonly { id: string }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string }>(
        `select id from staff_shifts where user_id = $1 and status = 'open'`,
        [userId],
      );
      return res.rows;
    });
  }

  async function attempts(
    tenantId: string,
  ): Promise<readonly { subject_kind: string; failed_count: number; locked_until: Date | null }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        subject_kind: string;
        failed_count: string | number;
        locked_until: Date | null;
      }>(`select subject_kind, failed_count, locked_until from auth_attempts`);
      return res.rows.map((r) => ({
        subject_kind: r.subject_kind,
        failed_count: Number(r.failed_count),
        locked_until: r.locked_until,
      }));
    });
  }

  async function authEventPayloads(
    tenantId: string,
  ): Promise<readonly { type: string; order_id: string | null; payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; order_id: string | null; payload: unknown }>(
        `select type, order_id, payload from order_events
          where type in ('staff.signed_in', 'auth.failed', 'auth.locked')`,
      );
      return res.rows;
    });
  }

  it('FA-19-T1: signs in with the correct PIN, opens a session but no shift (ADR 0036)', async () => {
    const s = await scenario();
    const result = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user_id).toBe(s.userId);
    expect(result.role).toBe('annahme');
    expect(typeof result.session_token).toBe('string');
    // ADR 0036 D1: das Ergebnis traegt kein shift_id mehr.
    expect('shift_id' in result).toBe(false);

    // Genau eine aktive Sitzung am Geraet, Token nur als Hash, 24-h-Deckel.
    const sessions = await sessionsOfDevice(s.tenantId, s.deviceId);
    const active = sessions.filter((row) => row.ended_at === null);
    expect(active).toHaveLength(1);
    expect(active[0]?.token_hash).toBe(sha256Hex(result.session_token));

    // ADR 0036 D1: die Anmeldung oeffnet keine Schicht mehr.
    expect(await openShiftsOf(s.tenantId, s.userId)).toHaveLength(0);

    // Ereignis staff.signed_in im Trail, ohne Bestellbezug und ohne shift_id im Payload.
    const events = await authEventPayloads(s.tenantId);
    const signedIn = events.filter((e) => e.type === 'staff.signed_in');
    expect(signedIn).toHaveLength(1);
    expect(signedIn[0]?.order_id).toBeNull();
    const payload = signedIn[0]?.payload;
    const hasShiftId = typeof payload === 'object' && payload !== null && 'shift_id' in payload;
    expect(hasShiftId).toBe(false);
  });

  it('a second sign-in of the same person still opens no shift (ADR 0036)', async () => {
    const s = await scenario();
    const first = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    const second = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(await openShiftsOf(s.tenantId, s.userId)).toHaveLength(0);
  });

  it('returns the SAME reason (invalid_credentials) for a wrong PIN and for an unknown user', async () => {
    const s = await scenario();
    const wrongPin = await signIn(
      { deviceToken: s.deviceToken, userId: s.userId, pin: WRONG },
      deps,
    );
    const unknownUser = await signIn(
      { deviceToken: s.deviceToken, userId: randomUUID(), pin: PIN },
      deps,
    );
    expect(wrongPin).toEqual({ ok: false, reason: 'invalid_credentials' });
    expect(unknownUser).toEqual({ ok: false, reason: 'invalid_credentials' });
  });

  // Eine aktive Person ohne gesetzten PIN (pin_hash null) ist nicht „nutzbar": der Platzhalter-Hash
  // greift, der Versuch endet als invalid_credentials — nie ein Wurf wegen fehlendem Hash.
  it('an active person without a PIN yields invalid_credentials (no throw)', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const result = await signIn({ deviceToken, userId, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invalid_credentials' });
  });

  it('FA-19-T4: an unknown device token yields device_unknown', async () => {
    const s = await scenario();
    const result = await signIn({ deviceToken: freshToken(), userId: s.userId, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'device_unknown' });
  });

  it('FA-19-T4: a revoked device yields device_unknown', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
      revokedAt: new Date('2026-10-12T00:00:00.000Z'),
    });
    const pinHash = await hashPin(PIN, deps);
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash });
    const result = await signIn({ deviceToken, userId, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'device_unknown' });
  });

  it('FA-19-T11: a person of tenant A at a device of tenant B is rejected like an unknown user', async () => {
    const a = await scenario();
    const b = await scenario();
    // A-Person am B-Geraet: das Geraet loest zu B auf, die A-Person ist in B unsichtbar (RLS) →
    // invalid_credentials (kein Hinweis auf fremden Tenant).
    const result = await signIn({ deviceToken: b.deviceToken, userId: a.userId, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invalid_credentials' });
  });

  it('threshold: 4 wrong attempts do NOT lock — the 5th attempt with the correct PIN still succeeds', async () => {
    const s = await scenario();
    for (let i = 0; i < 4; i += 1) {
      const r = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: WRONG }, deps);
      expect(r).toEqual({ ok: false, reason: 'invalid_credentials' });
    }
    const ok = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(ok.ok).toBe(true);
  });

  it('FA-19-T3: after 5 wrong attempts the account is locked even with the correct PIN', async () => {
    const s = await scenario();
    for (let i = 0; i < 5; i += 1) {
      await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: WRONG }, deps);
    }
    const locked = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(locked).toEqual({ ok: false, reason: 'locked' });

    // Sperre je Geraet UND je Person gesetzt (locked_until in der Zukunft).
    const rows = await attempts(s.tenantId);
    const kinds = rows.filter((r) => r.locked_until !== null).map((r) => r.subject_kind);
    expect(new Set(kinds)).toEqual(new Set(['device', 'user']));
    for (const r of rows) {
      if (r.locked_until !== null) {
        expect(r.locked_until.getTime()).toBe(nowValue.getTime() + FIVE_MIN_MS);
      }
    }

    // Keine offene Schicht und keine aktive Sitzung durch die Fehlversuche.
    expect(await openShiftsOf(s.tenantId, s.userId)).toHaveLength(0);
  });

  it('FA-19-T3: after the lock elapses the correct PIN works again and the counters reset', async () => {
    const s = await scenario();
    for (let i = 0; i < 5; i += 1) {
      await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: WRONG }, deps);
    }
    // Uhr ueber die Sperrfrist hinaus vorstellen (keine echte Wartezeit).
    nowValue = new Date(nowValue.getTime() + FIVE_MIN_MS + 1000);
    const ok = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(ok.ok).toBe(true);

    const rows = await attempts(s.tenantId);
    for (const r of rows) {
      expect(r.failed_count).toBe(0);
      expect(r.locked_until).toBeNull();
    }
  });

  it('a successful sign-in resets the failure counters', async () => {
    const s = await scenario();
    for (let i = 0; i < 3; i += 1) {
      await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: WRONG }, deps);
    }
    const ok = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(ok.ok).toBe(true);
    const rows = await attempts(s.tenantId);
    for (const r of rows) expect(r.failed_count).toBe(0);
  });

  // Die Sperre je GERAET trifft auch eine ZWEITE Person am selben Geraet — ohne
  // PIN-Pruefung (FA-19-T3); die Sperre je PERSON folgt ihr auf ein anderes Geraet; eine dritte Person am
  // anderen Geraet bleibt frei (kein Ueberschwappen).
  it('device lock: after 5 failures of person 1, person 2 at the SAME device is locked too', async () => {
    const s = await scenario();
    const m2 = await seedUser(migrator, s.tenantId, {
      role: 'annahme',
      pinHash: await hashPin(PIN, deps),
    });
    for (let i = 0; i < 5; i += 1) {
      await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: WRONG }, deps);
    }
    const second = await signIn({ deviceToken: s.deviceToken, userId: m2, pin: PIN }, deps);
    expect(second).toEqual({ ok: false, reason: 'locked' });
    expect(await openShiftsOf(s.tenantId, m2)).toHaveLength(0);
  });

  it('user lock follows the person to ANOTHER device; a different person there stays free', async () => {
    const s = await scenario();
    const otherToken = freshToken();
    await seedDevice(migrator, s.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(otherToken),
    });
    const m2 = await seedUser(migrator, s.tenantId, {
      role: 'annahme',
      pinHash: await hashPin(PIN, deps),
    });
    for (let i = 0; i < 5; i += 1) {
      await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: WRONG }, deps);
    }
    const samePersonElsewhere = await signIn(
      { deviceToken: otherToken, userId: s.userId, pin: PIN },
      deps,
    );
    expect(samePersonElsewhere).toEqual({ ok: false, reason: 'locked' });
    const otherPersonElsewhere = await signIn(
      { deviceToken: otherToken, userId: m2, pin: PIN },
      deps,
    );
    expect(otherPersonElsewhere.ok).toBe(true);
  });

  it('FA-19-T5: a person switch replaces the active session (end_reason replaced), one active per device', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const pinHash1 = await hashPin(PIN, deps);
    const pinHash2 = await hashPin(PIN, deps);
    const m1 = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: pinHash1 });
    const m2 = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: pinHash2 });

    await signIn({ deviceToken, userId: m1, pin: PIN }, deps);
    await signIn({ deviceToken, userId: m2, pin: PIN }, deps);

    const sessions = await sessionsOfDevice(tenant.id, deviceId);
    const active = sessions.filter((row) => row.ended_at === null);
    expect(active).toHaveLength(1);
    const replaced = sessions.filter((row) => row.end_reason === 'replaced');
    expect(replaced).toHaveLength(1);

    // ADR 0036 D1: keine Schicht wird geoeffnet — auch nicht beim Personenwechsel.
    expect(await openShiftsOf(tenant.id, m1)).toHaveLength(0);
  });

  it('FA-19-T9: PIN and tokens never appear in any event payload, result or error', async () => {
    const s = await scenario();
    const okResult = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    const failResult = await signIn(
      { deviceToken: s.deviceToken, userId: s.userId, pin: WRONG },
      deps,
    );

    const events = await authEventPayloads(s.tenantId);
    const haystacks: string[] = [
      JSON.stringify(events),
      JSON.stringify(okResult),
      JSON.stringify(failResult),
    ];
    for (const hay of haystacks) {
      expect(searchableFor(hay, PIN)).not.toContain(PIN);
      expect(searchableFor(hay, WRONG)).not.toContain(WRONG);
      expect(hay.includes(s.deviceToken)).toBe(false);
    }
    // Das Sitzungs-Token des Erfolgs darf ebenfalls in keinem Ereignis-Payload stehen.
    if (okResult.ok) {
      expect(JSON.stringify(events).includes(okResult.session_token)).toBe(false);
    }
  });

  it('sets the session 24 h cap from the injected clock', async () => {
    const s = await scenario();
    const result = await signIn({ deviceToken: s.deviceToken, userId: s.userId, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    const expiry = await runAsTenant(migrator, s.tenantId, async () => {
      const res = await migrator.query<{ created_at: Date; expires_at: Date }>(
        `select created_at, expires_at from auth_sessions where device_id = $1 and ended_at is null`,
        [s.deviceId],
      );
      return res.rows[0];
    });
    expect(expiry).toBeDefined();
    if (!expiry) return;
    expect(expiry.expires_at.getTime() - expiry.created_at.getTime()).toBe(DAY_MS);
  });
});
