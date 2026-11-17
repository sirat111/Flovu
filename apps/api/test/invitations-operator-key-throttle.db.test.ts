import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, seedTenant } from '@fluvo/db/testing';
import { movableClock } from './helpers/clock.js';

// Abgelehnte Betreiber-Schluessel auf `POST /invitations` (ADR 0026, ADR 0036 D2): je Quell-IP gezaehlt,
// ueber der Grenze 429 statt 401. Gezaehlt werden nur Ablehnungen — der richtige Schluessel oeffnet den
// Weg immer. Ein Durchprobieren faellt durch hoechstens eine Warnzeile je Fenster auf, die weder
// Adresse noch Schluessel traegt.
//
// Schluessel und Adressen (Dokumentationsbereiche) sind erfunden.

const OPERATOR_KEY = 'betreiber-schluessel-erfunden-mindestens-32-zeichen-lang';
const WRONG_KEY = 'falscher-schluessel-erfunden-ebenfalls-32-zeichen-lang';
const FIXED_NOW = new Date('2026-10-13T10:00:00.000Z');
const WINDOW_MS = 60_000;
const GUESSING_IP = '203.0.113.21';
const OTHER_IP = '198.51.100.9';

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

// Zeitstempel und Antwortdauer sind beliebige Ziffernfolgen; sie werden vor der Suche entfernt.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
    .join('\n');
}

describe('POST /invitations — rejected operator keys are throttled per source address', () => {
  let migrator: DbClient;
  let savedOperatorKey: string | undefined;

  beforeAll(async () => {
    savedOperatorKey = process.env.FLOVU_OPERATOR_KEY;
    process.env.FLOVU_OPERATOR_KEY = OPERATOR_KEY;
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    if (savedOperatorKey === undefined) delete process.env.FLOVU_OPERATOR_KEY;
    else process.env.FLOVU_OPERATOR_KEY = savedOperatorKey;
    await closeQuietly(migrator);
  });

  function clockAt(start: Date) {
    const clock = movableClock(start);
    // Eindeutige Token je Einladung.
    return { ...clock, deps: { ...clock.deps, randomBytes: (n: number) => randomBytes(n) } };
  }

  it('answers 401 for the first ten rejected keys of an address, then 429 with Retry-After', async () => {
    const app = buildApp({ deps: clockAt(FIXED_NOW).deps });
    const attempt = (ip: string) =>
      app.inject({
        method: 'POST',
        url: '/api/invitations',
        remoteAddress: ip,
        headers: { 'x-operator-key': WRONG_KEY },
        payload: { tenant_id: randomUUID(), purpose: 'owner_setup' },
      });
    try {
      for (let i = 0; i < 10; i += 1) {
        const res = await attempt(GUESSING_IP);
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'unauthorized' });
      }
      const limited = await attempt(GUESSING_IP);
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBe('60');
      expect(limited.json()).toEqual({ error: 'too_many_requests' });
      expect(limited.body).not.toContain(WRONG_KEY);
      expect(limited.body).not.toContain(GUESSING_IP);

      // Eine andere Adresse hat ihr eigenes Kontingent.
      expect((await attempt(OTHER_IP)).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('counts a missing key like a wrong one', async () => {
    const app = buildApp({
      deps: clockAt(FIXED_NOW).deps,
      operatorKeyThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const attempt = () =>
      app.inject({
        method: 'POST',
        url: '/api/invitations',
        remoteAddress: GUESSING_IP,
        payload: { tenant_id: randomUUID(), purpose: 'owner_setup' },
      });
    try {
      expect((await attempt()).statusCode).toBe(401);
      expect((await attempt()).statusCode).toBe(401);
      expect((await attempt()).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('never throttles the correct key, even after many rejections from the same address', async () => {
    const tenant = await seedTenant(migrator);
    const app = buildApp({
      deps: clockAt(FIXED_NOW).deps,
      operatorKeyThrottle: { limit: 3, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const withKey = (key: string, payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/api/invitations',
        remoteAddress: GUESSING_IP,
        headers: { 'x-operator-key': key },
        payload,
      });
    try {
      let last = 0;
      for (let i = 0; i < 50; i += 1) {
        last = (await withKey(WRONG_KEY, { tenant_id: tenant.id, purpose: 'owner_setup' }))
          .statusCode;
      }
      expect(last).toBe(429);

      const created = await withKey(OPERATOR_KEY, { tenant_id: tenant.id, purpose: 'owner_setup' });
      expect(created.statusCode).toBe(201);
      // Auch viele richtige Schluessel hintereinander werden nie gebremst (hier: 400 wegen des Bodys).
      for (let i = 0; i < 50; i += 1) {
        expect((await withKey(OPERATOR_KEY, { purpose: 'owner_setup' })).statusCode).toBe(400);
      }
    } finally {
      await app.close();
    }
  });

  it('allows rejected keys again once the window has elapsed', async () => {
    const clock = clockAt(FIXED_NOW);
    const app = buildApp({
      deps: clock.deps,
      operatorKeyThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const attempt = () =>
      app.inject({
        method: 'POST',
        url: '/api/invitations',
        remoteAddress: GUESSING_IP,
        headers: { 'x-operator-key': WRONG_KEY },
        payload: {},
      });
    try {
      expect((await attempt()).statusCode).toBe(401);
      expect((await attempt()).statusCode).toBe(429);
      clock.advance(WINDOW_MS);
      expect((await attempt()).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('writes at most one warning per window, without address or key', async () => {
    const clock = clockAt(FIXED_NOW);
    const lines: string[] = [];
    const app = buildApp({
      deps: clock.deps,
      log: collectingLog(lines),
      operatorKeyThrottle: { limit: 3, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    const attempt = (ip: string) =>
      app.inject({
        method: 'POST',
        url: '/api/invitations',
        remoteAddress: ip,
        headers: { 'x-operator-key': WRONG_KEY },
        payload: { tenant_id: randomUUID(), purpose: 'owner_setup' },
      });
    const warnings = (): string[] => lines.filter((line) => line.includes('operator_key.rejected'));
    try {
      // Schon die erste Ablehnung faellt auf.
      expect((await attempt(GUESSING_IP)).statusCode).toBe(401);
      expect(warnings()).toHaveLength(1);

      for (let i = 0; i < 8; i += 1) await attempt(GUESSING_IP);
      for (let i = 0; i < 8; i += 1) await attempt(OTHER_IP);
      expect(warnings()).toHaveLength(1);

      clock.advance(WINDOW_MS);
      await attempt(GUESSING_IP);
      await attempt(GUESSING_IP);
      expect(warnings()).toHaveLength(2);

      // Der richtige Schluessel schreibt keine Warnung.
      await app.inject({
        method: 'POST',
        url: '/api/invitations',
        remoteAddress: GUESSING_IP,
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: {},
      });
      expect(warnings()).toHaveLength(2);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('"statusCode":401');
    expect(log).toContain('"statusCode":429');
    for (const forbidden of [
      WRONG_KEY,
      OPERATOR_KEY,
      'x-operator-key',
      GUESSING_IP,
      OTHER_IP,
      '127.0.0.1',
      'remoteAddress',
    ]) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
    // Die Warnzeile traegt nur den Ereignisnamen und die festen Felder des Loggers.
    const warning = JSON.parse(warnings()[0] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(warning).sort()).toEqual(['event', 'level', 'msg', 'reqId', 'time']);
  });

  it('keeps its own budget: rejected keys do not use up the sign-in budget of the address', async () => {
    const app = buildApp({
      deps: clockAt(FIXED_NOW).deps,
      signInIpThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 100 },
      operatorKeyThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 100 },
    });
    try {
      for (let i = 0; i < 5; i += 1) {
        await app.inject({
          method: 'POST',
          url: '/api/invitations',
          remoteAddress: GUESSING_IP,
          headers: { 'x-operator-key': WRONG_KEY },
          payload: {},
        });
      }
      const people = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        remoteAddress: GUESSING_IP,
        payload: { device_token: `erfundenes-geraetetoken-${'g'.repeat(40)}` },
      });
      expect(people.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
