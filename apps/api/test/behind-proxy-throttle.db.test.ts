import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';

// Bremsen je Quelle hinter dem Tuersteher (ADR 0061 Punkt 2): Im Proxy-Betrieb haengt die Stufe je Quell-IP vor
// den Anmelde-Wegen an der Adresse, die der Tuersteher in `X-Forwarded-For` angehaengt hat — nicht an seinem
// Socket. Zwei Absender hinter demselben Tuersteher haben getrennte Budgets; IPv6 zaehlt weiter je /64. Ohne
// die Einstellung teilen sich alle Anfragen vom Tuersteher-Socket ein Budget (bisheriges Verhalten, Gegenprobe).
//
// Geprueft am Personen-Leseweg der Anmeldung mit unbekanntem Geraete-Code: Unter der Grenze entscheidet die
// Route (401), darueber die Stufe (429). Adressen aus privaten und Dokumentationsbereichen, Codes erfunden.

const FIXED_NOW = new Date('2026-11-16T10:00:00.000Z');
const PROXY = '10.154.0.2';
const SENDER_A = '203.0.113.7';
const SENDER_B = '198.51.100.4';
const SENDER_V6_A = '2001:db8:154:1::a';
const SENDER_V6_SAME_64 = '2001:db8:154:1::b';
const SENDER_V6_OTHER_64 = '2001:db8:154:2::a';

function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

const SIGN_IN_IP_THROTTLE = { limit: 1, windowMs: 60_000, maxKeys: 100 };

function unknownToken(i: number): string {
  return `erfundener-unbekannter-code-${i}-${'e'.repeat(24)}`;
}

let attempts = 0;

// Ein Aufruf des Personen-Lesewegs, wie ihn der Tuersteher weiterreicht.
async function people(app: FastifyInstance, sender: string): Promise<number> {
  attempts += 1;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/people',
    remoteAddress: PROXY,
    headers: { 'x-forwarded-for': sender },
    payload: { device_token: unknownToken(attempts) },
  });
  return res.statusCode;
}

describe('per-source stage behind the proxy', () => {
  it('limits two senders behind the same proxy separately', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      trustedProxy: PROXY,
      signInIpThrottle: SIGN_IN_IP_THROTTLE,
    });
    try {
      expect(await people(app, SENDER_A)).toBe(401);
      expect(await people(app, SENDER_A)).toBe(429);
      expect(await people(app, SENDER_B)).toBe(401);
      expect(await people(app, SENDER_B)).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('counts IPv6 senders per /64 network', async () => {
    const app = buildApp({
      deps: fixedDeps(),
      trustedProxy: PROXY,
      signInIpThrottle: SIGN_IN_IP_THROTTLE,
    });
    try {
      expect(await people(app, SENDER_V6_A)).toBe(401);
      // Eine neue Adresse im selben /64 bringt kein frisches Budget ...
      expect(await people(app, SENDER_V6_SAME_64)).toBe(429);
      // ... ein anderes /64 hat sein eigenes.
      expect(await people(app, SENDER_V6_OTHER_64)).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('without a trusted proxy, all requests from the proxy socket share one budget', async () => {
    const app = buildApp({ deps: fixedDeps(), signInIpThrottle: SIGN_IN_IP_THROTTLE });
    try {
      expect(await people(app, SENDER_A)).toBe(401);
      expect(await people(app, SENDER_B)).toBe(429);
    } finally {
      await app.close();
    }
  });
});
