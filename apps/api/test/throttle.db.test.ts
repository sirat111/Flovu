import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { sha256Hex } from '@fluvo/db/testing';

// HTTP-Drossel auf `/api/auth/login` und `/api/auth/people` (ADR 0036 D2). Nach der Schwelle antwortet
// der Endpunkt mit 429, ohne Personenbezug und OHNE das Geraete-Token in Antwort oder Log. Schluessel
// ist der Hash des Geraete-Tokens (keine IP). Die Uhr ist fest, damit das Fenster waehrend des Bursts
// nicht zuruecksetzt.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
// Erfundene, erkennbar unechte Werte.
const DEVICE_TOKEN = `erfundenes-geraetetoken-${'c'.repeat(40)}`;

// Niedrige Schwelle, damit der Burst klein bleibt; grosszuegiger globaler Deckel, damit NUR das
// Pro-Schluessel-Limit greift.
const THROTTLE = { limit: 3, windowMs: 60_000, maxKeys: 1_000, globalLimit: 1_000_000 } as const;

function fixedDeps(now: Date): ApiDeps {
  return {
    now: () => now,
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

describe('auth throttle (429 after the threshold)', () => {
  it('limits /api/auth/login to 429 after the per-device threshold, token not leaked', async () => {
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      throttle: THROTTLE,
      log: collectingLog(lines),
    });
    try {
      let last = 0;
      for (let i = 0; i < THROTTLE.limit + 1; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { device_token: DEVICE_TOKEN, user_id: randomUUID(), pin: '1357' },
        });
        last = res.statusCode;
        expect(res.body).not.toContain(DEVICE_TOKEN);
      }
      expect(last).toBe(429);
      const log = lines.join('\n');
      expect(log).toContain('/api/auth/login');
      expect(log).toContain('429');
      expect(log).not.toContain(DEVICE_TOKEN);
    } finally {
      await app.close();
    }
  });

  it('limits /api/auth/people to 429 after the per-device threshold, token not leaked', async () => {
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      throttle: THROTTLE,
      log: collectingLog(lines),
    });
    try {
      let last = 0;
      for (let i = 0; i < THROTTLE.limit + 1; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/people',
          payload: { device_token: DEVICE_TOKEN },
        });
        last = res.statusCode;
        expect(res.body).not.toContain(DEVICE_TOKEN);
      }
      expect(last).toBe(429);
      const log = lines.join('\n');
      expect(log).toContain('/api/auth/people');
      expect(log).toContain('429');
      expect(log).not.toContain(DEVICE_TOKEN);
    } finally {
      await app.close();
    }
  });

  // Greift der GLOBALE Deckel (verschiedene Geraete, je unter dem Pro-Geraet-Limit), schreibt der Server
  // GENAU EINE PII-freie Warnung je Fenster — ohne Token und ohne dessen Hash.
  it('emits exactly one PII-free warning per window when the global cap bites', async () => {
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      // Hohes Pro-Geraet-Limit, niedriger globaler Deckel: nur der globale Deckel bremst.
      throttle: { limit: 100, windowMs: 60_000, maxKeys: 1_000, globalLimit: 2 },
      log: collectingLog(lines),
    });
    // Je Request ein anderes (erfundenes) Token, damit das Pro-Geraet-Limit nie greift.
    const tokens = Array.from(
      { length: 5 },
      (_, i) => `erfundenes-geraetetoken-nr-${i}-${'d'.repeat(32)}`,
    );
    try {
      let limited = 0;
      for (const token of tokens) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/people',
          payload: { device_token: token },
        });
        if (res.statusCode === 429) limited += 1;
      }
      // Zwei durften durch (globalLimit=2), drei wurden gebremst.
      expect(limited).toBe(3);

      const log = lines.join('\n');
      const warnings = log.split('\n').filter((line) => line.includes('throttle.global_cap'));
      expect(warnings).toHaveLength(1);
      // Weder Token noch dessen Hash stehen im Log.
      for (const token of tokens) {
        expect(log).not.toContain(token);
        expect(log).not.toContain(sha256Hex(token));
      }
    } finally {
      await app.close();
    }
  });
});
