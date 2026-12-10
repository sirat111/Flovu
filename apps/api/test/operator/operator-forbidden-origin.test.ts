import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { defaultDeps } from '../../src/deps.js';

// Strenge Herkunftspruefung der Betreiber-Wege (ADR 0071 Punkt 2 „CSRF“) in zwei Lagen, die nur die App als Ganzes
// zeigt: Hinter dem Tuersteher gilt der lokale `http`-Weg nie, auch nicht fuer einen Namen unter `.localhost`
// ausserhalb von `production`. Und jede Ablehnung faellt im Protokoll auf — hoechstens eine Warnzeile je Minute, ohne
// Herkunft, Rechnername oder Adresse. Abmelden ohne Cookie endet nach der Pruefung mit 401, vor jeder Abfrage: Kein
// Weg hier erreicht die Datenbank. Namen und Adressen sind erfunden.

const TOTP_KEY = Buffer.alloc(32, 0x5a);
const START = new Date('2026-12-09T10:00:00.000Z');
const WARNING_WINDOW_MS = 60_000;

const LOCAL_HOST = 'operator.localhost';
const LOCAL_PORT = 3000;
const PROXY = '10.154.0.2';
const CLIENT = '203.0.113.7';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function signOutHeaders(host: string, origin: string): Record<string, string> {
  return {
    host,
    origin,
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/json',
  };
}

describe('operator origin behind the proxy', () => {
  it('refuses the local http origin when a proxy is configured, also outside production', async () => {
    app = buildApp({
      trustedProxy: PROXY,
      publicHost: 'app.flovu.test',
      operator: { host: LOCAL_HOST, port: LOCAL_PORT, totpKey: TOTP_KEY },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/operator/session/end',
      remoteAddress: PROXY,
      headers: {
        ...signOutHeaders(`${LOCAL_HOST}:${LOCAL_PORT}`, `http://${LOCAL_HOST}:${LOCAL_PORT}`),
        'x-forwarded-for': CLIENT,
      },
      payload: '',
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
  });
});

describe('warning line of a refused operator origin', () => {
  const OPERATOR_HOST = 'betrieb.flovu.test';
  const FOREIGN_ORIGIN = 'https://fremd-erfunden.example';

  function harness(): { app: FastifyInstance; logs: string[]; advance: (ms: number) => void } {
    let now = START;
    const logs: string[] = [];
    const built = buildApp({
      deps: { ...defaultDeps(), now: () => now },
      log: { level: 'warn', stream: { write: (line: string) => void logs.push(line) } },
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY },
    });
    app = built;
    return {
      app: built,
      logs,
      advance: (ms) => {
        now = new Date(now.getTime() + ms);
      },
    };
  }

  const refused = (lines: readonly string[]): string[] =>
    lines.filter((line) => line.includes('"operator.forbidden_origin"'));

  async function refusedSignOut(h: { app: FastifyInstance }): Promise<void> {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/operator/session/end',
      headers: signOutHeaders(OPERATOR_HOST, FOREIGN_ORIGIN),
      payload: '',
    });
    expect(res.statusCode).toBe(403);
  }

  it('writes one warning per window, without origin, host name or address', async () => {
    const h = harness();
    await refusedSignOut(h);
    await refusedSignOut(h);
    const lines = refused(h.logs);
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(JSON.parse(line)).toMatchObject({ level: 40, event: 'operator.forbidden_origin' });
    for (const forbidden of [FOREIGN_ORIGIN, 'fremd-erfunden', OPERATOR_HOST, '127.0.0.1']) {
      expect(line, `Logzeile enthaelt ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('warns again in the next window', async () => {
    const h = harness();
    await refusedSignOut(h);
    h.advance(WARNING_WINDOW_MS);
    await refusedSignOut(h);
    expect(refused(h.logs)).toHaveLength(2);
  });

  it('writes no such warning for an accepted origin', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/operator/session/end',
      headers: signOutHeaders(OPERATOR_HOST, `https://${OPERATOR_HOST}`),
      payload: '',
    });
    expect(res.statusCode).toBe(401);
    expect(refused(h.logs)).toEqual([]);
  });
});
