import { hashPin } from '@fluvo/core';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { seedTenant } from '../../../packages/db/test/helpers/seed.js';
import {
  freshToken,
  seedDevice,
  seedUser,
  sha256Hex,
} from '../../../packages/db/test/helpers/seed-auth.js';

// AP-026, Plan B4 · `POST /auth/login` (ADR 0025 Punkt 1/3/4/5/8). Person antippen + PIN am registrierten
// Geraet. Erfolg → 200 setzt das HttpOnly-Cookie `fluvo_session` (Secure, SameSite=Strict, Path=/), Body
// `{ user_id, role, shift_id }` OHNE Token; falscher PIN / unbekannter Nutzer → 401 generisch; gesperrt →
// 423; unbekanntes Geraet → 401 (ununterscheidbar). PIN taucht in keiner Antwort/Fehlermeldung auf.
//
// Jeder Test seedet sein eigenes Szenario (kein geteilter Zaehler-Zustand → reihenfolgeunabhaengig).
//
// ROT AUS DEM RICHTIGEN GRUND: Route `/auth/login` noch nicht registriert (→ 404) und `signIn`/`hashPin`
// sind Stubs; die Auth-Tabellen fehlen (Migration erst Phase 3).

const PIN = '1357';
const WRONG = '2468';
// Deterministische, je Aufruf verschiedene Zufallsquelle (Muster aus sign-in.db.test.ts).
let randomCounter = 1;
const deps = {
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

function setCookieString(value: string | string[] | undefined): string {
  if (value === undefined) return '';
  return Array.isArray(value) ? value.join('\n') : value;
}

interface Scenario {
  readonly deviceToken: string;
  readonly userId: string;
}

describe('POST /auth/login — PIN sign-in at a registered device', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function scenario(role: 'owner' | 'annahme' = 'annahme'): Promise<Scenario> {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const pinHash = await hashPin(PIN, deps);
    const userId = await seedUser(migrator, tenant.id, { role, pinHash });
    return { deviceToken, userId };
  }

  it('signs in with the correct PIN: 200, session cookie set, body without token', async () => {
    const s = await scenario();
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: PIN },
      });
      expect(res.statusCode).toBe(200);

      const cookie = setCookieString(res.headers['set-cookie']);
      expect(cookie).toContain('fluvo_session=');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/');

      const json = res.json() as Record<string, unknown>;
      expect(json.user_id).toBe(s.userId);
      expect(json.role).toBe('annahme');
      expect(typeof json.shift_id).toBe('string');
      // Kein Sitzungs-Token im Body — das Token lebt nur im HttpOnly-Cookie.
      expect(Object.keys(json)).not.toContain('session_token');
      expect(Object.keys(json)).not.toContain('token');
      // PIN taucht nirgends in der Antwort auf (FA-19-T9).
      expect(res.body).not.toContain(PIN);
      expect(cookie).not.toContain(PIN);
    } finally {
      await app.close();
    }
  });

  it('returns a generic 401 for a wrong PIN and for an unknown user (no enumeration)', async () => {
    const s = await scenario();
    const app = buildApp();
    try {
      const wrongPin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: WRONG },
      });
      const unknownUser = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: s.deviceToken, user_id: randomUUID(), pin: PIN },
      });
      expect(wrongPin.statusCode).toBe(401);
      expect(unknownUser.statusCode).toBe(401);
      // Beide Antworten sind ununterscheidbar (keine Existenz-Auskunft, kein PIN).
      expect(wrongPin.body).toBe(unknownUser.body);
      expect(wrongPin.body).not.toContain(WRONG);
    } finally {
      await app.close();
    }
  });

  it('returns 401 for an unknown device token (indistinguishable from bad credentials)', async () => {
    const s = await scenario();
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: freshToken(), user_id: s.userId, pin: PIN },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns 423 once the account is locked after 5 wrong attempts', async () => {
    const s = await scenario();
    const app = buildApp();
    try {
      for (let i = 0; i < 5; i += 1) {
        await app.inject({
          method: 'POST',
          url: '/auth/login',
          payload: { device_token: s.deviceToken, user_id: s.userId, pin: WRONG },
        });
      }
      const locked = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: PIN },
      });
      expect(locked.statusCode).toBe(423);
    } finally {
      await app.close();
    }
  });

  // Review AP-026 R1 (T6): Ein Drucker (`kind='printer'`, CloudPRNT) ist in `devices` erlaubt, aber kein
  // Anmelde-Geraet (ADR 0025 Punkt 2) — sein Token loest nicht auf → 401 wie unbekannt.
  it('rejects a login with the token of a printer device as 401', async () => {
    const tenant = await seedTenant(migrator);
    const printerToken = freshToken();
    await seedDevice(migrator, tenant.id, { kind: 'printer', tokenHash: sha256Hex(printerToken) });
    const userId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: await hashPin(PIN, deps),
    });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: printerToken, user_id: userId, pin: PIN },
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).toBe(JSON.stringify({ error: 'unauthorized' }));
    } finally {
      await app.close();
    }
  });

  it('rejects a body with an unknown field as 400 (strict)', async () => {
    const s = await scenario();
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: PIN, role: 'owner' },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
