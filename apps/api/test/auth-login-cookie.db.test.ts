import { hashPin } from '@fluvo/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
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

// `POST /auth/login` setzt ein DAUERHAFTES Sitzungs-Cookie, dessen `Max-Age` an die verbleibende
// Serverfrist gekoppelt ist (ADR 0037 D3): höchstens 24 h (created_at + 24 h, ADR 0025 Punkt 5), nie
// länger. Die Uhr wird hereingereicht, damit die Frist deterministisch ist. Erfundene Testdaten.

const PIN = '1357';
const DAY_SECONDS = 24 * 60 * 60;
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');

let randomCounter = 1;
function fixedDeps(now: Date): ApiDeps {
  return {
    now: () => now,
    newId: () => `00000000-0000-4000-8000-${String(randomCounter++).padStart(12, '0')}`,
    randomBytes: (size: number): Buffer => {
      const buf = Buffer.alloc(size);
      if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
      randomCounter += 1;
      return buf;
    },
  };
}

function setCookieString(value: string | string[] | undefined): string {
  if (value === undefined) return '';
  return Array.isArray(value) ? value.join('\n') : value;
}

function maxAgeOf(cookie: string): number | undefined {
  const match = /Max-Age=(\d+)/i.exec(cookie);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

describe('POST /auth/login — session cookie Max-Age tracks the remaining 24h server limit', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('sets a Max-Age that is at most 24h and not a pure session cookie', async () => {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const userId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: await hashPin(PIN, { randomBytes: (n) => Buffer.alloc(n, 7) }),
    });

    const app = buildApp({ deps: fixedDeps(FIXED_NOW) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: deviceToken, user_id: userId, pin: PIN },
      });
      expect(res.statusCode).toBe(200);

      const cookie = setCookieString(res.headers['set-cookie']);
      const maxAge = maxAgeOf(cookie);
      // Dauerhaftes Cookie: Max-Age ist gesetzt (kein reines Sitzungs-Cookie mehr).
      expect(maxAge).toBeDefined();
      // Gekoppelt an die 24-h-Frist der Sitzung (created_at = now): höchstens 24 h, nicht länger.
      expect(maxAge ?? 0).toBeLessThanOrEqual(DAY_SECONDS);
      // Praktisch die volle Frist (kleine Toleranz für Verarbeitungszeit) — nicht kurz vor Ablauf.
      expect(maxAge ?? 0).toBeGreaterThan(DAY_SECONDS - 60);
    } finally {
      await app.close();
    }
  });
});
