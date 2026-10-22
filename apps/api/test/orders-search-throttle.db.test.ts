import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  freshToken,
  runAsTenant,
  seedSession,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Drossel fuer die Suche nach dem Ende der Rufnummer (`POST /api/orders/search`, Q52): dieselbe
// prozesslokale Mechanik wie bei `/auth/*` (ADR 0036 D2), Schluessel je Tenant und Sitzung (als Hash,
// nie das Rohtoken). Vorgabe: 30 Anfragen pro Minute je Schluessel; darueber 429 mit festem Body ohne
// Echo der Eingabe. Andere Sitzungen, andere Tenants und die Tagesliste bleiben unberuehrt. Beim
// globalen Deckel genau eine personenfreie Logzeile je Fenster. Die Uhr wird hereingereicht und von
// Hand vorgestellt — keine echten Wartezeiten.

const START = new Date('2026-10-06T10:00:00.000Z');
const DEFAULT_LIMIT = 30;
const WINDOW_MS = 60_000;
// Kein Treffer in der Tagesliste, damit eine 200-Antwort leer bleibt und das Echo eindeutig waere.
const SUFFIX = '50748';

interface MovableClock {
  readonly deps: ApiDeps;
  advance(ms: number): void;
}

function movableClock(start: Date): MovableClock {
  let now = start;
  return {
    deps: {
      now: () => now,
      newId: () => randomUUID(),
      randomBytes: (size: number) => randomBytes(size),
    },
    advance(ms: number): void {
      now = new Date(now.getTime() + ms);
    },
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

describe('POST /api/orders/search throttle', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function signedIn(tenant?: SessionFixture['tenant']): Promise<SessionFixture> {
    return seedSignedInSession(migrator, {
      role: 'annahme',
      now: START,
      ...(tenant === undefined ? {} : { tenant }),
    });
  }

  function search(app: ReturnType<typeof buildApp>, session: SessionFixture) {
    return app.inject({
      method: 'POST',
      url: '/api/orders/search',
      headers: { cookie: session.cookie },
      payload: { phone_suffix: SUFFIX },
    });
  }

  // Schickt `count` Suchen und gibt die Statuscodes zurueck.
  async function burst(
    app: ReturnType<typeof buildApp>,
    session: SessionFixture,
    count: number,
  ): Promise<number[]> {
    const codes: number[] = [];
    for (let i = 0; i < count; i += 1) codes.push((await search(app, session)).statusCode);
    return codes;
  }

  it('allows 30 searches per minute and session; the 31st is 429 with a fixed body without echo', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      const codes = await burst(app, s, DEFAULT_LIMIT);
      expect(codes).toEqual(Array.from({ length: DEFAULT_LIMIT }, () => 200));

      const limited = await search(app, s);
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({ error: 'too_many_requests' });
      expect(limited.body).not.toContain(SUFFIX);
      expect(limited.body).not.toContain(s.sessionToken);
    } finally {
      await app.close();
    }
  });

  it('allows searching again once the window has passed', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      await burst(app, s, DEFAULT_LIMIT);
      expect((await search(app, s)).statusCode).toBe(429);

      // Kurz vor Fensterende noch gebremst, danach wieder frei.
      clock.advance(WINDOW_MS - 1_000);
      expect((await search(app, s)).statusCode).toBe(429);
      clock.advance(1_000);
      expect((await search(app, s)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('keys per session: a second session of the same tenant is not slowed down', async () => {
    const first = await signedIn();
    const second = await signedIn(first.tenant);
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      await burst(app, first, DEFAULT_LIMIT);
      expect((await search(app, first)).statusCode).toBe(429);
      expect((await search(app, second)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('a second tenant is not affected', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      await burst(app, a, DEFAULT_LIMIT);
      expect((await search(app, a)).statusCode).toBe(429);
      expect(await burst(app, b, DEFAULT_LIMIT)).toEqual(
        Array.from({ length: DEFAULT_LIMIT }, () => 200),
      );
    } finally {
      await app.close();
    }
  });

  it('the day list is not throttled and does not use up the search budget', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      for (let i = 0; i < DEFAULT_LIMIT + 10; i += 1) {
        const list = await app.inject({
          method: 'GET',
          url: '/api/orders?view=day',
          headers: { cookie: s.cookie },
        });
        expect(list.statusCode).toBe(200);
      }
      // Das volle Suchbudget ist noch da.
      expect(await burst(app, s, DEFAULT_LIMIT)).toEqual(
        Array.from({ length: DEFAULT_LIMIT }, () => 200),
      );
      expect((await search(app, s)).statusCode).toBe(429);
      // Auch mit gebremster Suche bleibt die Tagesliste erreichbar.
      const after = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: s.cookie },
      });
      expect(after.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('emits exactly one PII-free warning per window when the global cap bites', async () => {
    const lines: string[] = [];
    const clock = movableClock(START);
    const first = await signedIn();
    // Nacheinander: alle Seeds teilen eine Verbindung, ihre Transaktionen duerfen sich nicht mischen.
    const sessions = [first];
    for (let i = 0; i < 3; i += 1) sessions.push(await signedIn(first.tenant));
    const app = buildApp({
      deps: clock.deps,
      // Hohes Limit je Sitzung, niedriger globaler Deckel: nur der globale Deckel bremst.
      searchThrottle: { limit: 100, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 2 },
      log: collectingLog(lines),
    });
    try {
      const codes: number[] = [];
      for (const s of sessions) codes.push((await search(app, s)).statusCode);
      expect(codes).toEqual([200, 200, 429, 429]);

      const warnings = lines.filter((line) => line.includes('throttle.search.global_cap'));
      expect(warnings).toHaveLength(1);

      const log = lines
        .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
        .join('\n');
      expect(log).toContain('429');
      for (const s of sessions) {
        for (const forbidden of [s.sessionToken, sha256Hex(s.sessionToken), s.userId, s.deviceId]) {
          expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
        }
      }
      for (const forbidden of [SUFFIX, 'phone_suffix']) {
        expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    } finally {
      await app.close();
    }
  });

  it('keys per device: signing in again on the same device does not give a fresh budget', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      await burst(app, s, DEFAULT_LIMIT);
      expect((await search(app, s)).statusCode).toBe(429);

      // Abmelden und neu anmelden: je Geraet gibt es nur eine aktive Sitzung.
      await runAsTenant(migrator, s.tenantId, async () => {
        await migrator.query(
          `update auth_sessions set ended_at = $1, end_reason = 'signed_out' where device_id = $2`,
          [START, s.deviceId],
        );
      });
      const token = freshToken();
      await seedSession(migrator, s.tenantId, {
        userId: s.userId,
        deviceId: s.deviceId,
        tokenHash: sha256Hex(token),
        createdAt: START,
        expiresAt: new Date(START.getTime() + 24 * 60 * 60 * 1000),
      });
      const again = { ...s, sessionToken: token, cookie: `fluvo_session=${token}` };
      expect((await search(app, again)).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('caps a tenant across its devices before the global cap; another tenant keeps searching', async () => {
    const lines: string[] = [];
    const clock = movableClock(START);
    const b1 = await signedIn();
    const b2 = await signedIn(b1.tenant);
    const b3 = await signedIn(b1.tenant);
    const a = await signedIn();
    const app = buildApp({
      deps: clock.deps,
      searchThrottle: {
        limit: 100,
        tenantLimit: 2,
        windowMs: WINDOW_MS,
        maxKeys: 1_000,
        globalLimit: 1_000,
      },
      log: collectingLog(lines),
    });
    try {
      const codes: number[] = [];
      for (const s of [b1, b2, b3, b1]) codes.push((await search(app, s)).statusCode);
      expect(codes).toEqual([200, 200, 429, 429]);
      expect((await search(app, a)).statusCode).toBe(200);

      const warnings = lines.filter((line) => line.includes('throttle.search.tenant_cap'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(b1.tenantId);
      const log = lines.join('\n');
      for (const s of [b1, b2, b3]) {
        for (const forbidden of [s.deviceId, s.sessionToken, sha256Hex(s.sessionToken), s.userId]) {
          expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
        }
      }
    } finally {
      await app.close();
    }
  });

  it('answers 429 with Retry-After until the window ends and logs key_limited once per window', async () => {
    const lines: string[] = [];
    const clock = movableClock(START);
    const s = await signedIn();
    const app = buildApp({
      deps: clock.deps,
      searchThrottle: { limit: 1, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 1_000 },
      log: collectingLog(lines),
    });
    try {
      expect((await search(app, s)).statusCode).toBe(200);
      const first = await search(app, s);
      expect(first.statusCode).toBe(429);
      expect(first.headers['retry-after']).toBe('60');
      clock.advance(30_000);
      const second = await search(app, s);
      expect(second.statusCode).toBe(429);
      expect(second.headers['retry-after']).toBe('30');

      const warnings = lines.filter((line) => line.includes('throttle.search.key_limited'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(s.tenantId);
      expect(warnings[0]).not.toContain(s.deviceId);
    } finally {
      await app.close();
    }
  });

  it('counts before the body is checked: an invalid search also uses up the budget', async () => {
    const s = await signedIn();
    const clock = movableClock(START);
    const app = buildApp({
      deps: clock.deps,
      searchThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 1_000, globalLimit: 1_000 },
    });
    try {
      const invalid = () =>
        app.inject({
          method: 'POST',
          url: '/api/orders/search',
          headers: { cookie: s.cookie },
          payload: { phone_suffix: 'ab' },
        });
      expect((await invalid()).statusCode).toBe(400);
      expect((await search(app, s)).statusCode).toBe(200);
      expect((await search(app, s)).statusCode).toBe(429);
      const beyond = await invalid();
      expect(beyond.statusCode).toBe(429);
      expect(beyond.json()).toEqual({ error: 'too_many_requests' });
    } finally {
      await app.close();
    }
  });
});
