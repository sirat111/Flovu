import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Betrieb hinter dem Tuersteher (ADR 0061): Fehlkonfiguration muss im Log auffallen, ohne Adresse und ohne
// das Log zu fluten; Fastifys eigene Antworten auf kaputte URLs laufen durch dieselbe Sperre und spiegeln
// nichts zurueck; was nicht genau dem Wert entspricht, den Fastify als Absender nimmt, wird abgewiesen.

const PROXY = '10.154.0.2';
const NEIGHBOUR = '10.154.0.9';
const NEIGHBOUR_V6 = 'fd00:154::9';
const CLIENT = '198.51.100.7';

function app(trustedProxy?: string) {
  const lines: string[] = [];
  const log = {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
  const deps = { ...defaultDeps(), checkDatabase: async () => undefined };
  const built =
    trustedProxy === undefined ? buildApp({ deps, log }) : buildApp({ deps, log, trustedProxy });
  return { app: built, lines };
}

const events = (lines: readonly string[], event: string) =>
  lines.filter((line) => line.includes(`"event":"${event}"`));

describe('fremder Socket im Betrieb hinter dem Tuersteher', () => {
  it('schreibt je Fenster eine Warnzeile mit den Adressfamilien, ohne Adresse', async () => {
    const { app: proxied, lines } = app(PROXY);
    for (const remoteAddress of [NEIGHBOUR, NEIGHBOUR_V6, NEIGHBOUR]) {
      const res = await proxied.inject({ method: 'GET', url: '/api/health', remoteAddress });
      expect(res.statusCode).toBe(403);
    }
    const warned = events(lines, 'proxy.rejected_socket');
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('"socket_family":"ipv4"');
    expect(warned[0]).toContain('"trusted_family":"ipv4"');
    for (const line of lines) {
      expect(line).not.toContain(NEIGHBOUR);
      expect(line).not.toContain(NEIGHBOUR_V6);
      expect(line).not.toContain(PROXY);
    }
  });
});

describe('unlesbare Absender-Angabe vom Tuersteher', () => {
  it('schreibt je Fenster hoechstens eine Warnzeile', async () => {
    const { app: proxied, lines } = app(PROXY);
    for (let i = 0; i < 3; i += 1) {
      const res = await proxied.inject({ method: 'GET', url: '/api/health', remoteAddress: PROXY });
      expect(res.statusCode).toBe(400);
    }
    expect(events(lines, 'proxy.unreadable_sender')).toHaveLength(1);
  });

  // Die Sperre prueft genau den Wert, den Fastify als Absender nimmt: Was durchkommt, ist immer eine lesbare
  // Adresse und damit ein gueltiger Bremsschluessel, gleich wie die Kopfzeile geschrieben ist.
  it.each([`${CLIENT} `, `${CLIENT}	`, ` 1.2.3.4 ,  ${CLIENT} `, `${CLIENT},`, `[${CLIENT}]`])(
    'laesst nur eine lesbare Absender-Adresse durch (%j)',
    async (forwardedFor) => {
      const { app: proxied } = app(PROXY);
      proxied.get('/probe/ip', async (request) => ({ ip: request.ip }));
      const res = await proxied.inject({
        method: 'GET',
        url: '/probe/ip',
        remoteAddress: PROXY,
        headers: { 'x-forwarded-for': forwardedFor },
      });
      if (res.statusCode === 400) return;
      expect(res.statusCode).toBe(200);
      const body: unknown = res.json();
      const ip = typeof body === 'object' && body !== null && 'ip' in body ? body.ip : undefined;
      expect(typeof ip === 'string' ? isIP(ip) : 0).not.toBe(0);
    },
  );
});

describe('Fastifys Antworten auf kaputte URLs', () => {
  const BAD_URL = '/%zz-hidden-segment';
  const LONG_PARAM = `/api/orders/${'x'.repeat(200)}`;

  it('ein fremder Socket bekommt auch hier 403 ohne Echo', async () => {
    const { app: proxied } = app(PROXY);
    for (const url of [BAD_URL, LONG_PARAM]) {
      const res = await proxied.inject({ method: 'GET', url, remoteAddress: NEIGHBOUR });
      expect(res.statusCode, url).toBe(403);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).not.toContain('hidden-segment');
      expect(res.body).not.toContain('xxxx');
    }
  });

  // Fastify baut fuer diesen Weg die Anfrage ohne `trustProxy`: entschieden wird nur am Socket, sonst
  // gaelte jede kaputte URL vom Tuersteher als unlesbare Absender-Angabe (falscher Alarm im Log).
  it.each([
    { url: BAD_URL, status: 400, code: 'FST_ERR_BAD_URL' },
    { url: LONG_PARAM, status: 414, code: 'FST_ERR_MAX_PARAM_LENGTH' },
  ])('vom Tuersteher: $code mit fester Antwort, ohne Fehlalarm', async ({ url, status, code }) => {
    const { app: proxied, lines } = app(PROXY);
    const res = await proxied.inject({
      method: 'GET',
      url,
      remoteAddress: PROXY,
      headers: { 'x-forwarded-for': CLIENT },
    });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ error: 'bad_request', code });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(events(lines, 'proxy.unreadable_sender')).toEqual([]);
  });

  it.each([
    { url: BAD_URL, status: 400, code: 'FST_ERR_BAD_URL' },
    { url: LONG_PARAM, status: 414, code: 'FST_ERR_MAX_PARAM_LENGTH' },
  ])('im direkten Betrieb: $code ohne Pfad', async ({ url, status, code }) => {
    const { app: direct } = app();
    const res = await direct.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ error: 'bad_request', code });
    expect(res.body).not.toContain('hidden-segment');
    expect(res.body).not.toContain('xxxx');
  });
});

describe('Tuersteher-Adresse beim Bauen der App', () => {
  it('eine unlesbare Adresse bricht ab, statt jede Anfrage still abzuweisen', () => {
    expect(() => app('not-an-ip')).toThrow();
  });
});

// Unter `trustProxy` folgen `request.host`, `request.hostname` und `request.protocol` den Kopfzeilen
// `X-Forwarded-Host`/`-Proto` jedes Absenders; die Herkunftspruefung und alles andere lesen deshalb die
// rohen Kopfzeilen (ADR 0061 Punkt 7).
describe('kein Code liest die vom Absender bestimmbaren Felder', () => {
  const SRC = fileURLToPath(new URL('../src', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
    });

  it('weder request.host, request.hostname noch request.protocol', () => {
    const offenders = files(SRC).filter((path) =>
      /\b(?:request|req)\.(?:host|hostname|protocol)\b/.test(readFileSync(path, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
