import { hashPin } from '@fluvo/core';
import { randomBytes, randomUUID } from 'node:crypto';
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
import { movableClock } from './helpers/clock.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';

// Stufe je Quell-IP vor der Token-Drossel auf den oeffentlichen Anmelde-Wegen (ADR 0036 D2). Eine Flut
// mit unbekannten Geraete-Codes aus einer Quelle wird gebremst, bevor sie den geteilten Deckel der
// Token-Drossel verbraucht; bekannte Geraete aus anderen Quellen melden sich weiter an.
//
// Die Adressen stammen aus den Dokumentationsbereichen, Token und PIN sind erfunden.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const WINDOW_MS = 60_000;
const FLOOD_IP = '203.0.113.7';
const OTHER_IP = '198.51.100.4';
const THIRD_IP = '192.0.2.44';
const PIN = '1357';

function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

// Zeitstempel und Antwortdauer sind beliebige Ziffernfolgen und koennten zufaellig wie ein Teil einer
// Adresse aussehen; beide Felder werden vor der Suche nach Verbotenem entfernt.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
    .join('\n');
}

function unknownToken(i: number): string {
  return `erfundener-unbekannter-code-${i}-${'f'.repeat(24)}`;
}

interface KnownDevice {
  readonly deviceToken: string;
  readonly userId: string;
}

describe('sign-in routes: stage per source address in front of the token throttle', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function knownDevice(): Promise<KnownDevice> {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const pinHash = await hashPin(PIN, { randomBytes: (size: number) => randomBytes(size) });
    const userId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash });
    return { deviceToken, userId };
  }

  it('answers 429 with Retry-After once one address is over its limit; below it the request passes', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      signInIpThrottle: { limit: 3, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: FLOOD_IP,
          payload: { device_token: unknownToken(i), user_id: randomUUID(), pin: PIN },
        });
        codes.push(res.statusCode);
      }
      // Unter der Grenze entscheidet die Route: unbekanntes Geraet → 401.
      expect(codes).toEqual([401, 401, 401]);

      const limited = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: FLOOD_IP,
        payload: { device_token: unknownToken(3), user_id: randomUUID(), pin: PIN },
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBe('60');
      expect(limited.json()).toEqual({ error: 'too_many_requests' });
      expect(limited.body).not.toContain(unknownToken(3));
      expect(limited.body).not.toContain(FLOOD_IP);
    } finally {
      await app.close();
    }
  });

  it(
    'after 10 000 attempts with unknown device codes from one address, a known device elsewhere signs in',
    async () => {
      const known = await knownDevice();
      const lines: string[] = [];
      // Ohne Angabe gelten die Standardwerte beider Stufen.
      const app = buildApp({ deps: fixedDeps(), log: collectingLog(lines) });
      try {
        let limited = 0;
        for (let i = 0; i < 10_000; i += 1) {
          const res = await app.inject({
            method: 'POST',
            url: '/api/auth/login',
            remoteAddress: FLOOD_IP,
            payload: { device_token: unknownToken(i), user_id: known.userId, pin: PIN },
          });
          if (res.statusCode === 429) limited += 1;
        }
        // 120 je Minute und Adresse duerfen bis zur Route; der Rest wird davor gebremst.
        expect(limited).toBe(10_000 - 120);

        const signIn = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: OTHER_IP,
          payload: { device_token: known.deviceToken, user_id: known.userId, pin: PIN },
        });
        expect(signIn.statusCode).toBe(200);
        expect(String(signIn.headers['set-cookie'])).toContain('__Host-fluvo_session=');

        // Der geteilte Deckel der Token-Drossel wurde nie erreicht.
        expect(lines.join('\n')).not.toContain('throttle.global_cap');
      } finally {
        await app.close();
      }
    },
    SLOW_MACHINE_TIMEOUT_MS,
  );

  it('a request blocked by the address stage does not use up the shared cap of the token throttle', async () => {
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(),
      log: collectingLog(lines),
      // Der geteilte Deckel fasst 30 Treffer, eine Adresse davon hoechstens 20.
      throttle: { limit: 100, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 30 },
      signInIpThrottle: { limit: 20, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const people = (ip: string, token: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/people',
        remoteAddress: ip,
        payload: { device_token: token },
      });
    try {
      let limited = 0;
      for (let i = 0; i < 200; i += 1) {
        if ((await people(FLOOD_IP, unknownToken(i))).statusCode === 429) limited += 1;
      }
      expect(limited).toBe(180);
      expect(lines.join('\n')).not.toContain('throttle.global_cap');

      // Die Flut hat genau 20 der 30 Plaetze belegt: zehn weitere Geraete kommen noch durch ...
      for (let i = 0; i < 10; i += 1) {
        expect((await people(OTHER_IP, unknownToken(1_000 + i))).statusCode).toBe(401);
      }
      // ... und erst das elfte trifft den geteilten Deckel.
      expect((await people(OTHER_IP, unknownToken(2_000))).statusCode).toBe(429);
      expect(lines.join('\n')).toContain('throttle.global_cap');
    } finally {
      await app.close();
    }
  });

  it('stays invisible below its limit: the token throttle decides as before', async () => {
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(),
      log: collectingLog(lines),
      throttle: { limit: 3, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 1_000_000 },
    });
    const token = unknownToken(0);
    try {
      const codes: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/people',
          remoteAddress: FLOOD_IP,
          payload: { device_token: token },
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([401, 401, 401, 429]);
      expect(lines.join('\n')).not.toContain('throttle.ip_cap');
    } finally {
      await app.close();
    }
  });

  it('writes at most one warning per window, without address, token or token hash', async () => {
    const clock = movableClock(FIXED_NOW);
    const lines: string[] = [];
    const app = buildApp({
      deps: clock.deps,
      log: collectingLog(lines),
      signInIpThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const tokens: string[] = [];
    const attempt = async (ip: string): Promise<number> => {
      const token = unknownToken(tokens.length);
      tokens.push(token);
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: ip,
        payload: { device_token: token, user_id: randomUUID(), pin: PIN },
      });
      return res.statusCode;
    };
    const warnings = (): string[] => lines.filter((line) => line.includes('throttle.ip_cap'));
    try {
      await attempt(FLOOD_IP);
      await attempt(THIRD_IP);
      for (let i = 0; i < 5; i += 1) {
        expect(await attempt(FLOOD_IP)).toBe(429);
        expect(await attempt(THIRD_IP)).toBe(429);
      }
      expect(warnings()).toHaveLength(1);

      clock.advance(WINDOW_MS);
      await attempt(FLOOD_IP);
      expect(await attempt(FLOOD_IP)).toBe(429);
      expect(await attempt(FLOOD_IP)).toBe(429);
      expect(warnings()).toHaveLength(2);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('"statusCode":429');
    for (const forbidden of [FLOOD_IP, THIRD_IP, '127.0.0.1', 'remoteAddress']) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
    for (const token of tokens) {
      expect(log).not.toContain(token);
      expect(log).not.toContain(sha256Hex(token));
    }
    // Die Warnzeile traegt nur den Ereignisnamen und die festen Felder des Loggers.
    const warning = JSON.parse(warnings()[0] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(warning).sort()).toEqual(['event', 'level', 'msg', 'reqId', 'time']);
  });

  it.each([
    {
      url: '/api/auth/login',
      payload: { device_token: unknownToken(1), user_id: randomUUID(), pin: PIN },
    },
    { url: '/api/auth/people', payload: { device_token: unknownToken(2) } },
    { url: '/api/invitations/redeem', payload: { token: unknownToken(3), pin: PIN } },
  ])('guards $url', async ({ url, payload }) => {
    const app = buildApp({
      deps: fixedDeps(),
      signInIpThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    try {
      const first = await app.inject({ method: 'POST', url, remoteAddress: FLOOD_IP, payload });
      expect(first.statusCode).not.toBe(429);
      const second = await app.inject({ method: 'POST', url, remoteAddress: FLOOD_IP, payload });
      expect(second.statusCode).toBe(429);
      expect(second.headers['retry-after']).toBe('60');
    } finally {
      await app.close();
    }
  });

  it('counts the three routes against one budget per address', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      signInIpThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    try {
      const people = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        remoteAddress: FLOOD_IP,
        payload: { device_token: unknownToken(1) },
      });
      expect(people.statusCode).toBe(401);
      const redeem = await app.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        remoteAddress: FLOOD_IP,
        payload: { token: unknownToken(2), pin: PIN },
      });
      expect(redeem.statusCode).toBe(409);
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: FLOOD_IP,
        payload: { device_token: unknownToken(3), user_id: randomUUID(), pin: PIN },
      });
      expect(login.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  // Ohne Geraete-Code im Body greift die Token-Drossel nicht; die Stufe je Adresse zaehlt trotzdem.
  it('counts requests without a device code as well', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      signInIpThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/people',
          remoteAddress: FLOOD_IP,
          payload: {},
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([400, 400, 429]);
    } finally {
      await app.close();
    }
  });

  // Die Stufe unterscheidet Quellen nur an der Adresse. Teilen sich ein flutender Client und ein
  // bekanntes Geraet eine Adresse (NAT, Proxy ohne weitergereichte Client-Adresse), wird das Geraet bis
  // zum Ende des Fensters mitgebremst.
  it('blocks a known device that shares the flooding address until the window ends', async () => {
    const known = await knownDevice();
    const clock = movableClock(FIXED_NOW);
    const app = buildApp({
      deps: clock.deps,
      signInIpThrottle: { limit: 5, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const signIn = () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: FLOOD_IP,
        payload: { device_token: known.deviceToken, user_id: known.userId, pin: PIN },
      });
    try {
      for (let i = 0; i < 20; i += 1) {
        await app.inject({
          method: 'POST',
          url: '/api/auth/people',
          remoteAddress: FLOOD_IP,
          payload: { device_token: unknownToken(i) },
        });
      }
      expect((await signIn()).statusCode).toBe(429);

      clock.advance(WINDOW_MS);
      expect((await signIn()).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
