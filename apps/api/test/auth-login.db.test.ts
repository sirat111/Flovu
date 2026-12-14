import { hashPin } from '@fluvo/core';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedTenant,
  freshToken,
  seedDevice,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import { searchableFor } from './helpers/control-values.js';

// `POST /auth/login` (ADR 0025 Punkt 1/3/4/5/8, ADR 0036). Person antippen + PIN am registrierten
// Geraet. Erfolg → 200 setzt das HttpOnly-Cookie `__Host-fluvo_session` (Secure, SameSite=Strict, Path=/), Body
// `{ user_id, role }` OHNE Token und OHNE `shift_id` (ADR 0036 D1); falscher PIN / unbekannter Nutzer →
// 401 generisch; gesperrt → 423; unbekanntes Geraet → 401 (ununterscheidbar). PIN taucht in keiner
// Antwort/Fehlermeldung auf.
//
// Jeder Test seedet sein eigenes Szenario (kein geteilter Zaehler-Zustand → reihenfolgeunabhaengig).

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
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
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
        url: '/api/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: PIN },
      });
      expect(res.statusCode).toBe(200);

      const cookie = setCookieString(res.headers['set-cookie']);
      // Präfix __Host-: Der Browser nimmt das Cookie nur ohne Domain, mit Secure und Path=/ an und gibt es
      // nie an eine Nachbar-Adresse derselben Domain weiter.
      expect(cookie.startsWith('__Host-fluvo_session=')).toBe(true);
      expect(cookie.toLowerCase()).not.toContain('domain=');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/');

      const json = res.json() as Record<string, unknown>;
      expect(json.user_id).toBe(s.userId);
      expect(json.role).toBe('annahme');
      // ADR 0036 D1: kein shift_id mehr in der Login-Antwort.
      expect(Object.keys(json)).not.toContain('shift_id');
      // Kein Sitzungs-Token im Body — das Token lebt nur im HttpOnly-Cookie.
      expect(Object.keys(json)).not.toContain('session_token');
      expect(Object.keys(json)).not.toContain('token');
      // PIN taucht nirgends in der Antwort auf (FA-19-T9).
      expect(searchableFor(res.body, PIN)).not.toContain(PIN);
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
        url: '/api/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: WRONG },
      });
      const unknownUser = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: s.deviceToken, user_id: randomUUID(), pin: PIN },
      });
      expect(wrongPin.statusCode).toBe(401);
      expect(unknownUser.statusCode).toBe(401);
      // Beide Antworten sind ununterscheidbar (keine Existenz-Auskunft, kein PIN).
      expect(wrongPin.body).toBe(unknownUser.body);
      expect(searchableFor(wrongPin.body, WRONG)).not.toContain(WRONG);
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
        url: '/api/auth/login',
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
          url: '/api/auth/login',
          payload: { device_token: s.deviceToken, user_id: s.userId, pin: WRONG },
        });
      }
      const locked = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: PIN },
      });
      expect(locked.statusCode).toBe(423);
    } finally {
      await app.close();
    }
  });

  // Ein Drucker (`kind='printer'`, CloudPRNT) ist in `devices` erlaubt, aber kein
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
        url: '/api/auth/login',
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
        url: '/api/auth/login',
        payload: { device_token: s.deviceToken, user_id: s.userId, pin: PIN, role: 'owner' },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
