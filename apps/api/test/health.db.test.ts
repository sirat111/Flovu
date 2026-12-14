import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { DEFAULT_DATABASE_CHECK_TIMEOUT_MS, type ApiDeps } from '../src/deps.js';
import { searchableFor } from './helpers/control-values.js';

// `GET /api/health` ist die Erreichbarkeitsprüfung des Tablets (ADR 0013): ohne Anmeldung, ohne
// Mandantendaten. Sie fragt die Datenbank mit einer Mini-Abfrage (Laufzeitrolle `fluvo_app`, keine
// Tabelle, kein Tenant-Kontext) und antwortet nur `{ ok: true }`, wenn die Datenbank antwortet. Scheitert
// die Abfrage oder hängt sie über das kurze Zeitlimit hinaus, antwortet sie 503 `{ ok: false }` — ohne
// Details nach außen; geloggt wird nur der Name des Fehlers (Regel 8). Die öffentliche Route hat eine
// großzügige eigene Bremse je IP (120 je Minute); sie gilt nur für diese Route. Die Datenbank wird für die
// Fehlerfälle am Adapter ersetzt (`checkDatabase`), nicht tiefer. Erfundene Werte.

const FIXED_NOW = new Date('2026-10-29T10:00:00.000Z');
const DEFAULT_HEALTH_LIMIT = 120;
// Erfundene Meldung mit Personenbezug: darf weder in der Antwort noch im Log stehen.
const LEAKY_MESSAGE = 'connect failed for Testkundin Leck (erfunden) +49 30 23125 777';

function deps(overrides: Partial<ApiDeps> = {}): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
    ...overrides,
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

class FakeConnectionError extends Error {
  override readonly name = 'FakeConnectionError';
}

const reachable = async (): Promise<void> => undefined;

describe('GET /api/health', () => {
  it('antwortet 200 { ok: true } ohne Anmeldung, wenn die Datenbank antwortet (echte Mini-Abfrage)', async () => {
    const app = buildApp({ deps: deps() });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('antwortet 503 { ok: false }, wenn die Datenbank-Abfrage scheitert — ohne Details nach außen', async () => {
    const lines: string[] = [];
    const app = buildApp({
      deps: deps({
        checkDatabase: async () => {
          throw new FakeConnectionError(LEAKY_MESSAGE);
        },
      }),
      log: collectingLog(lines),
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ ok: false });
      expect(response.body).not.toContain('Leck');
      expect(response.body).not.toContain('FakeConnectionError');
      const log = lines.join('\n');
      expect(log).toContain('FakeConnectionError');
      expect(log).not.toContain('Leck');
      expect(searchableFor(log, '23125')).not.toContain('23125');
    } finally {
      await app.close();
    }
  });

  it('antwortet 503 { ok: false }, wenn die Datenbank-Abfrage über das Zeitlimit hängt', async () => {
    const app = buildApp({
      deps: deps({
        checkDatabase: () => new Promise<void>(() => undefined),
        databaseCheckTimeoutMs: 20,
      }),
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ ok: false });
    } finally {
      await app.close();
    }
  });

  it('hat ohne Angabe ein kurzes Zeitlimit von höchstens zwei Sekunden', () => {
    expect(DEFAULT_DATABASE_CHECK_TIMEOUT_MS).toBeGreaterThan(0);
    expect(DEFAULT_DATABASE_CHECK_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
  });
});

describe('GET /api/health: Bremse je IP', () => {
  it('lässt 120 je Minute und IP prüfen; darüber gibt sie das gemerkte Ergebnis ohne neue Prüfung', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
        },
      }),
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < DEFAULT_HEALTH_LIMIT; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          remoteAddress: '192.0.2.10',
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual(Array.from({ length: DEFAULT_HEALTH_LIMIT }, () => 200));
      expect(calls).toBe(1);

      // Das gemerkte Ergebnis ist längst veraltet: eine erlaubte Anfrage würde neu prüfen.
      t += 5_000;
      const limited = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '192.0.2.10',
      });
      expect(limited.statusCode).toBe(200);
      expect(limited.json()).toEqual({ ok: true });
      expect(limited.headers['retry-after']).toBeUndefined();
      expect(calls).toBe(1);

      const other = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '192.0.2.11',
      });
      expect(other.statusCode).toBe(200);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('gibt einer gebremsten IP auch „gestört“ weiter: 503 { ok: false } mit Retry-After, ohne neue Prüfung', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
          throw new FakeConnectionError('erfundener Ausfall');
        },
      }),
      healthThrottle: { limit: 1, windowMs: 60_000, maxKeys: 1_000 },
    });
    try {
      const first = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '192.0.2.12',
      });
      expect(first.statusCode).toBe(503);
      expect(calls).toBe(1);

      t += 5_000;
      const limited = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '192.0.2.12',
      });
      expect(limited.statusCode).toBe(503);
      expect(limited.json()).toEqual({ ok: false });
      expect(limited.headers['retry-after']).toBe('10');
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('antwortet einer gebremsten IP ohne gemerktes Ergebnis 503 { ok: false } und prüft nicht', async () => {
    let calls = 0;
    const app = buildApp({
      deps: deps({
        checkDatabase: async () => {
          calls += 1;
        },
      }),
      healthThrottle: { limit: 0, windowMs: 60_000, maxKeys: 1_000 },
    });
    try {
      const limited = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '192.0.2.13',
      });
      expect(limited.statusCode).toBe(503);
      expect(limited.json()).toEqual({ ok: false });
      expect(limited.headers['retry-after']).toBe('10');
      expect(calls).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('gilt nur für diese Route: andere öffentliche Wege derselben IP bremst sie nicht', async () => {
    let calls = 0;
    const app = buildApp({
      deps: deps({
        checkDatabase: async () => {
          calls += 1;
        },
      }),
      healthThrottle: { limit: 0, windowMs: 60_000, maxKeys: 1_000 },
    });
    try {
      await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.20' });
      expect(calls).toBe(0);

      const people = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        remoteAddress: '192.0.2.20',
        payload: { device_token: `erfundenes-geraetetoken-${'e'.repeat(40)}` },
      });
      expect(people.statusCode).not.toBe(429);
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: Bündelung der Datenbank-Prüfung', () => {
  it('fragt bei parallelen Anfragen die Datenbank nur einmal, solange die Prüfung läuft', async () => {
    // Die Uhr springt bei jedem Lesen weit vor: ein gemerktes Ergebnis wäre sofort veraltet, nur das
    // Warten auf die laufende Prüfung kann die Aufrufe bündeln.
    let t = FIXED_NOW.getTime();
    let calls = 0;
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = buildApp({
      deps: deps({
        now: () => new Date((t += 5_000)),
        checkDatabase: async () => {
          calls += 1;
          await pending;
        },
        databaseCheckTimeoutMs: 60_000,
      }),
    });
    try {
      const responses = Array.from({ length: 10 }, (_, i) =>
        app.inject({ method: 'GET', url: '/api/health', remoteAddress: `192.0.2.${30 + i}` }),
      );
      await vi.waitFor(() => expect(calls).toBe(1));
      for (let i = 0; i < 5; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      release();
      const done = await Promise.all(responses);
      expect(done.map((r) => r.statusCode)).toEqual(Array.from({ length: 10 }, () => 200));
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('bündelt auch eine hängende Prüfung: alle parallelen Anfragen 503, die Datenbank einmal gefragt', async () => {
    let calls = 0;
    const app = buildApp({
      deps: deps({
        checkDatabase: () => {
          calls += 1;
          return new Promise<void>(() => undefined);
        },
        databaseCheckTimeoutMs: 20,
      }),
    });
    try {
      const done = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          app.inject({ method: 'GET', url: '/api/health', remoteAddress: `192.0.2.${50 + i}` }),
        ),
      );
      expect(done.map((r) => r.statusCode)).toEqual(Array.from({ length: 10 }, () => 503));
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('merkt das Ergebnis eine Sekunde lang (hereingereichte Uhr), danach fragt sie neu', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
        },
      }),
    });
    const get = async (): Promise<number> =>
      (await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.70' }))
        .statusCode;
    try {
      expect(await get()).toBe(200);
      expect(calls).toBe(1);

      expect(await get()).toBe(200);
      t += 999;
      expect(await get()).toBe(200);
      expect(calls).toBe(1);

      t += 1;
      expect(await get()).toBe(200);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('merkt auch „gestört“: innerhalb der Sekunde kein neuer Versuch, danach wieder', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    let failing = true;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
          if (failing) throw new FakeConnectionError('erfundener Ausfall');
        },
      }),
    });
    const get = async (): Promise<number> =>
      (await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.71' }))
        .statusCode;
    try {
      expect(await get()).toBe(503);
      failing = false;
      t += 500;
      expect(await get()).toBe(503);
      expect(calls).toBe(1);

      t += 500;
      expect(await get()).toBe(200);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: Retry-After bei Störung', () => {
  it('setzt Retry-After: 10 auf 503, nicht auf 200', async () => {
    let failing = true;
    let t = FIXED_NOW.getTime();
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          if (failing) throw new FakeConnectionError('erfundener Ausfall');
        },
      }),
    });
    try {
      const down = await app.inject({ method: 'GET', url: '/api/health' });
      expect(down.statusCode).toBe(503);
      expect(down.headers['retry-after']).toBe('10');

      failing = false;
      t += 60_000;
      const up = await app.inject({ method: 'GET', url: '/api/health' });
      expect(up.statusCode).toBe(200);
      expect(up.headers['retry-after']).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('setzt Retry-After: 10 auch, wenn die Prüfung über das Zeitlimit hängt', async () => {
    const app = buildApp({
      deps: deps({
        checkDatabase: () => new Promise<void>(() => undefined),
        databaseCheckTimeoutMs: 20,
      }),
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(503);
      expect(response.headers['retry-after']).toBe('10');
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: kein globaler Deckel', () => {
  it('bremst eine neue IP nicht, auch wenn schon viele andere IPs geprüft haben', async () => {
    let t = FIXED_NOW.getTime();
    let failing = false;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          if (failing) throw new FakeConnectionError('erfundener Ausfall');
        },
      }),
      healthThrottle: { limit: 2, windowMs: 60_000, maxKeys: 50 },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 300; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          remoteAddress: `198.51.100.${i % 250}`,
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual(Array.from({ length: 300 }, () => 200));

      // Nur eine echte neue Prüfung sieht den Ausfall; eine gebremste Anfrage bekäme das gemerkte „ok“.
      failing = true;
      t += 5_000;
      const fresh = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '203.0.113.9',
      });
      expect(fresh.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: abgehängte Prüfung', () => {
  it('startet keine weitere Prüfung, solange eine über das Zeitlimit hängende noch offen ist', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    let release: () => void = () => undefined;
    const hanging = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
          await hanging;
        },
        databaseCheckTimeoutMs: 20,
      }),
    });
    const get = async () =>
      app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.80' });
    try {
      expect((await get()).statusCode).toBe(503);
      expect(calls).toBe(1);

      // Innerhalb der Sperre von 30 Sekunden (hereingereichte Uhr), jeweils nach Ablauf des Merkers.
      for (let i = 0; i < 5; i += 1) {
        t += 5_000;
        const res = await get();
        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({ ok: false });
        expect(res.headers['retry-after']).toBe('10');
      }
      expect(calls).toBe(1);

      // Erst wenn die alte Prüfung zu Ende ist, darf eine neue starten.
      release();
      await hanging;
      await new Promise<void>((resolve) => setImmediate(resolve));
      t += 60_000;
      expect((await get()).statusCode).toBe(200);
      expect(calls).toBe(2);
    } finally {
      release();
      await app.close();
    }
  });
  it('lässt nach 30 Sekunden wieder eine echte Prüfung zu, auch wenn die abgehängte nie endet', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    let failing = true;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: () => {
          calls += 1;
          // Halb offene Verbindung: der erste Ping endet nie, die Datenbank läuft danach wieder.
          return failing ? new Promise<void>(() => undefined) : Promise.resolve();
        },
        databaseCheckTimeoutMs: 20,
      }),
    });
    const get = async (): Promise<number> =>
      (await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.81' }))
        .statusCode;
    try {
      expect(await get()).toBe(503);
      expect(calls).toBe(1);
      failing = false;

      t += 29_999;
      expect(await get()).toBe(503);
      expect(calls).toBe(1);

      t += 1;
      expect(await get()).toBe(200);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('lässt ein spätes Ende der alten Prüfung eine neuere Sperre nicht aufheben', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    const releases: (() => void)[] = [];
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: () => {
          calls += 1;
          return new Promise<void>((resolve) => {
            releases.push(resolve);
          });
        },
        databaseCheckTimeoutMs: 20,
      }),
    });
    const get = async (): Promise<number> =>
      (await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.82' }))
        .statusCode;
    try {
      expect(await get()).toBe(503);
      t += 30_000;
      expect(await get()).toBe(503);
      expect(calls).toBe(2);

      // Die erste Prüfung endet spät; die zweite hängt noch und sperrt weiter.
      releases[0]?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
      t += 5_000;
      expect(await get()).toBe(503);
      expect(calls).toBe(2);
    } finally {
      for (const release of releases) release();
      await app.close();
    }
  });
});

describe('GET /api/health: Alter des gemerkten Ergebnisses für gebremste Anfragen', () => {
  it('gibt einer gebremsten IP ein „ok“ nur bis 15 Sekunden alt weiter, danach 503 { ok: false }', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
        },
      }),
      healthThrottle: { limit: 1, windowMs: 600_000, maxKeys: 1_000 },
    });
    const get = async () =>
      app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.83' });
    try {
      expect((await get()).statusCode).toBe(200);
      expect(calls).toBe(1);

      t += 14_999;
      expect((await get()).statusCode).toBe(200);

      t += 1;
      const stale = await get();
      expect(stale.statusCode).toBe(503);
      expect(stale.json()).toEqual({ ok: false });
      expect(stale.headers['retry-after']).toBe('10');
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: Fehler beim Loggen', () => {
  // Der Logger wirft nie; scheitert das Log-Ziel, schreibt er eine Ersatzzeile und die Prüfung antwortet regulär.
  it('antwortet bei scheiterndem Log-Ziel 503 und prüft bei der nächsten Anfrage neu', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    let failing = true;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
          if (failing) throw new FakeConnectionError('erfundener Ausfall');
        },
      }),
      log: {
        level: 'info',
        stream: {
          write(line: string): void {
            if (line.includes('health.database_unavailable')) {
              throw new Error('erfundener Fehler des Log-Ziels');
            }
          },
        },
      },
    });
    const get = async (): Promise<number> =>
      (await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.84' }))
        .statusCode;
    try {
      expect(await get()).toBe(503);
      failing = false;
      t += 2_000;
      expect(await get()).toBe(200);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: Uhr läuft rückwärts', () => {
  it('lässt den Merker verfallen und prüft neu, wenn die Uhr zurückgestellt wird', async () => {
    let t = FIXED_NOW.getTime();
    let calls = 0;
    const app = buildApp({
      deps: deps({
        now: () => new Date(t),
        checkDatabase: async () => {
          calls += 1;
        },
      }),
    });
    const get = async (): Promise<number> =>
      (await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.0.2.90' }))
        .statusCode;
    try {
      expect(await get()).toBe(200);
      expect(calls).toBe(1);

      t -= 5_000;
      expect(await get()).toBe(200);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  });
});

describe('GET /api/health: Zeitgeber der Prüfung', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  interface ScheduledTimer {
    readonly delay: unknown;
    readonly timer: unknown;
  }

  async function scheduledTimers(
    databaseCheckTimeoutMs: number,
  ): Promise<readonly ScheduledTimer[]> {
    const spy = vi.spyOn(globalThis, 'setTimeout');
    const app = buildApp({ deps: deps({ checkDatabase: reachable, databaseCheckTimeoutMs }) });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      return spy.mock.calls.map((call, i) => ({
        delay: call[1],
        timer: spy.mock.results[i]?.value,
      }));
    } finally {
      spy.mockRestore();
      await app.close();
    }
  }

  function keepsProcessAlive(timer: unknown): boolean | undefined {
    if (typeof timer !== 'object' || timer === null || !('hasRef' in timer)) return undefined;
    const hasRef: unknown = timer.hasRef;
    return typeof hasRef === 'function' ? Boolean(hasRef.call(timer)) : undefined;
  }

  it('hält den Prozess mit dem Zeitgeber der Prüfung nicht am Leben', async () => {
    const timers = (await scheduledTimers(37)).filter((entry) => entry.delay === 37);
    expect(timers).toHaveLength(1);
    expect(keepsProcessAlive(timers[0]?.timer)).toBe(false);
  });

  // Der Zeitgeber der Prüfung ist der einzige, der den Prozess nicht am Leben hält; so ist er von den
  // Zeitgebern des Servers unterscheidbar.
  async function probeDelays(databaseCheckTimeoutMs: number): Promise<readonly unknown[]> {
    return (await scheduledTimers(databaseCheckTimeoutMs))
      .filter((entry) => keepsProcessAlive(entry.timer) === false)
      .map((entry) => entry.delay);
  }

  for (const invalid of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 10_001, 1.5]) {
    it(`nimmt bei unsinnigem Zeitlimit ${String(invalid)} den Standard`, async () => {
      expect(await probeDelays(invalid)).toEqual([DEFAULT_DATABASE_CHECK_TIMEOUT_MS]);
    });
  }

  for (const valid of [1, 10_000]) {
    it(`übernimmt ein Zeitlimit im Bereich: ${valid} ms`, async () => {
      expect(await probeDelays(valid)).toEqual([valid]);
    });
  }
});
