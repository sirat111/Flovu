import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Betrieb hinter dem Tuersteher (ADR 0061 Punkte 2, 3 und 7), ohne Datenbank: Die Erreichbarkeitspruefung
// ist am Adapter ersetzt, und eine eigene kleine Pruef-Route an der gebauten App meldet `request.ip` und
// zaehlt, ob sie erreicht wurde.
//
// - Nur dem direkten Socket-Sprung von der Tuersteher-Adresse wird `X-Forwarded-For` geglaubt, und nur dessen
//   letzter Eintrag zaehlt.
// - Antworten darf fluvo nur dem Tuersteher und Loopback (Sonde im eigenen Container); alles andere bekommt
//   403 mit festem Inhalt, vor jeder Route.
// - Ein unlesbarer Wert vom Tuersteher → 400 und eine Logzeile ohne den Wert.
// - Keine Absender-Adresse in irgendeiner Logzeile (Regel 8).
// - Die Herkunftspruefung liest weiter die rohe `Host`-Kopfzeile, nie `X-Forwarded-Host`.
//
// Adressen: der Tuersteher und sein Nachbar aus einem privaten Netz, Absender aus den Dokumentationsbereichen.

const PROXY = '10.154.0.2';
const PROXY_MAPPED = `::ffff:${PROXY}`;
const PROXY_V6 = 'fd00:154::2';
const NEIGHBOUR = '10.154.0.9';
const NEIGHBOUR_V6 = 'fd00:154::9';
const OUTSIDE = '192.0.2.44';
const CLIENT = '198.51.100.7';
const EARLIER_HOP = '203.0.113.9';
const CLIENT_V6 = '2001:db8:154::7';
const UNREADABLE = 'not-an-ip';

const PROBE_IP = '/probe/ip';
const PROBE_WRITE = '/probe/write';

interface ProbeApp {
  readonly app: FastifyInstance;
  readonly lines: string[];
  // Wie oft die Pruef-Routen und die Datenbank-Pruefung von `/api/health` erreicht wurden.
  readonly reached: () => number;
}

function probeApp(trustedProxy?: string): ProbeApp {
  const lines: string[] = [];
  let reached = 0;
  const deps = {
    ...defaultDeps(),
    checkDatabase: async () => {
      reached += 1;
    },
  };
  const log = {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
  const app =
    trustedProxy === undefined ? buildApp({ deps, log }) : buildApp({ deps, log, trustedProxy });
  app.get(PROBE_IP, async (request) => {
    reached += 1;
    return { ip: request.ip };
  });
  app.post(PROBE_WRITE, async (_request, reply) => {
    reached += 1;
    return reply.code(204).send();
  });
  return { app, lines, reached: () => reached };
}

async function ipSeen(
  app: FastifyInstance,
  remoteAddress: string,
  forwardedFor?: string,
): Promise<string> {
  const res = await app.inject({
    method: 'GET',
    url: PROBE_IP,
    remoteAddress,
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
  });
  expect(res.statusCode).toBe(200);
  const body: unknown = res.json();
  if (typeof body !== 'object' || body === null || !('ip' in body) || typeof body.ip !== 'string') {
    throw new Error('Pruef-Route lieferte keine Adresse');
  }
  return body.ip;
}

// Zeitstempel und Antwortdauer sind beliebige Ziffernfolgen und koennten zufaellig wie ein Teil einer
// Adresse aussehen; beide Felder werden vor der Suche nach Verbotenem entfernt.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
    .join('\n');
}

// Fastify schreibt je Anfrage diese beiden Zeilen von selbst; alles andere hat die App geschrieben.
const FRAMEWORK_MESSAGES: ReadonlySet<string> = new Set(['incoming request', 'request completed']);

function ownLines(lines: readonly string[]): string[] {
  return lines.filter((line) => {
    const entry: unknown = JSON.parse(line);
    const msg =
      typeof entry === 'object' && entry !== null && 'msg' in entry ? entry.msg : undefined;
    return typeof msg !== 'string' || !FRAMEWORK_MESSAGES.has(msg);
  });
}

describe('direct mode ignores X-Forwarded-For', () => {
  it('uses the socket address, whoever sent the header', async () => {
    const { app } = probeApp();
    try {
      expect(await ipSeen(app, OUTSIDE, CLIENT)).toBe(OUTSIDE);
      expect(await ipSeen(app, PROXY, CLIENT)).toBe(PROXY);
    } finally {
      await app.close();
    }
  });
});

describe('proxy mode: real sender address (ADR 0061 Punkt 2)', () => {
  it('takes the last X-Forwarded-For entry from the trusted proxy socket', async () => {
    const { app } = probeApp(PROXY);
    try {
      expect(await ipSeen(app, PROXY, CLIENT)).toBe(CLIENT);
      // Nur dem direkten Sprung wird vertraut: frueher eingetragene Adressen zaehlen nicht.
      expect(await ipSeen(app, PROXY, `${EARLIER_HOP}, ${CLIENT}`)).toBe(CLIENT);
      expect(await ipSeen(app, PROXY, `${UNREADABLE}, ${CLIENT}`)).toBe(CLIENT);
    } finally {
      await app.close();
    }
  });

  it('treats the IPv4-in-IPv6 notation of the proxy address like the proxy address', async () => {
    const { app } = probeApp(PROXY);
    try {
      expect(await ipSeen(app, PROXY_MAPPED, CLIENT)).toBe(CLIENT);
    } finally {
      await app.close();
    }
  });

  it('takes an IPv6 sender as well', async () => {
    const { app } = probeApp(PROXY);
    try {
      expect(await ipSeen(app, PROXY, CLIENT_V6)).toBe(CLIENT_V6);
    } finally {
      await app.close();
    }
  });

  it('trusts an IPv6 proxy address', async () => {
    const { app } = probeApp(PROXY_V6);
    try {
      expect(await ipSeen(app, PROXY_V6, CLIENT)).toBe(CLIENT);
      expect(await ipSeen(app, PROXY_V6, CLIENT_V6)).toBe(CLIENT_V6);
    } finally {
      await app.close();
    }
  });

  it('answers loopback (the probe inside the container) and ignores its X-Forwarded-For', async () => {
    const { app } = probeApp(PROXY);
    try {
      for (const loopback of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
        expect(await ipSeen(app, loopback, CLIENT)).toBe(loopback);
        expect(await ipSeen(app, loopback)).toBe(loopback);
      }
      const health = await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '::1' });
      expect(health.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

describe('proxy mode: only the proxy may talk to fluvo (ADR 0061 Punkt 3)', () => {
  const SOCKETS = [NEIGHBOUR, OUTSIDE, NEIGHBOUR_V6, CLIENT_V6];
  const PATHS = [PROBE_IP, '/api/health', '/api/nicht-vorhanden-erfunden', '/'];

  it('rejects every other socket address with one fixed 403 before any route', async () => {
    const { app, reached } = probeApp(PROXY);
    const bodies = new Set<string>();
    try {
      for (const remoteAddress of SOCKETS) {
        for (const url of PATHS) {
          // Die Absender-Angabe gaukelt den Tuersteher vor; zaehlen darf nur der Socket.
          const res = await app.inject({
            method: 'GET',
            url,
            remoteAddress,
            headers: { 'x-forwarded-for': PROXY },
          });
          expect(res.statusCode, `${remoteAddress} ${url}`).toBe(403);
          for (const echo of [url, remoteAddress, PROXY, 'nicht-vorhanden']) {
            expect(res.body).not.toContain(echo);
          }
          bodies.add(res.body);
        }
      }
      const write = await app.inject({
        method: 'POST',
        url: PROBE_WRITE,
        remoteAddress: NEIGHBOUR,
        headers: { 'x-forwarded-for': CLIENT },
      });
      expect(write.statusCode).toBe(403);
      expect(write.body).not.toContain(CLIENT);
      bodies.add(write.body);
    } finally {
      await app.close();
    }
    expect(bodies.size).toBe(1);
    expect(reached()).toBe(0);
  });

  it('rejects the IPv4 proxy socket when an IPv6 proxy address is configured', async () => {
    const { app, reached } = probeApp(PROXY_V6);
    try {
      const res = await app.inject({
        method: 'GET',
        url: PROBE_IP,
        remoteAddress: PROXY,
        headers: { 'x-forwarded-for': CLIENT },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
    expect(reached()).toBe(0);
  });
});

describe('proxy mode: unreadable sender address from the proxy', () => {
  it.each([
    { case: 'a missing header', headers: {} },
    { case: 'a value that is no IP', headers: { 'x-forwarded-for': UNREADABLE } },
    {
      case: 'an unreadable last entry',
      headers: { 'x-forwarded-for': `${CLIENT}, ${UNREADABLE}` },
    },
  ])('answers 400 with fixed content for $case and logs without the value', async ({ headers }) => {
    const { app, lines, reached } = probeApp(PROXY);
    let body: string;
    try {
      const res = await app.inject({ method: 'GET', url: PROBE_IP, remoteAddress: PROXY, headers });
      expect(res.statusCode).toBe(400);
      body = res.body;
    } finally {
      await app.close();
    }
    expect(reached()).toBe(0);
    for (const echo of [UNREADABLE, CLIENT, PROXY, PROBE_IP]) expect(body).not.toContain(echo);

    // Eine eigene Logzeile macht den Fehler des Tuerstehers sichtbar — ohne den Wert.
    expect(ownLines(lines).length).toBeGreaterThan(0);
    const log = withoutTime(lines);
    for (const secret of [UNREADABLE, CLIENT, PROXY]) expect(log).not.toContain(secret);
  });

  it('answers the same fixed body however the value is broken', async () => {
    const { app } = probeApp(PROXY);
    try {
      const missing = await app.inject({ method: 'GET', url: PROBE_IP, remoteAddress: PROXY });
      const broken = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: PROXY,
        headers: { 'x-forwarded-for': UNREADABLE },
      });
      expect(missing.statusCode).toBe(400);
      expect(broken.statusCode).toBe(400);
      expect(broken.body).toBe(missing.body);
    } finally {
      await app.close();
    }
  });
});

describe('proxy mode: no sender address in any log line (Regel 8)', () => {
  it('logs neither the forwarded nor the socket address for accepted, 403 and 400 requests', async () => {
    const { app, lines } = probeApp(PROXY);
    try {
      expect(await ipSeen(app, PROXY, `${EARLIER_HOP}, ${CLIENT}`)).toBe(CLIENT);
      expect(await ipSeen(app, PROXY, CLIENT_V6)).toBe(CLIENT_V6);
      expect(await ipSeen(app, '127.0.0.1', CLIENT)).toBe('127.0.0.1');
      const rejected = await app.inject({
        method: 'GET',
        url: PROBE_IP,
        remoteAddress: NEIGHBOUR,
        headers: { 'x-forwarded-for': CLIENT },
      });
      expect(rejected.statusCode).toBe(403);
      const unreadable = await app.inject({
        method: 'GET',
        url: PROBE_IP,
        remoteAddress: PROXY,
        headers: { 'x-forwarded-for': UNREADABLE },
      });
      expect(unreadable.statusCode).toBe(400);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('"statusCode":200');
    expect(log).toContain('"statusCode":403');
    expect(log).toContain('"statusCode":400');
    for (const forbidden of [
      CLIENT,
      EARLIER_HOP,
      CLIENT_V6,
      PROXY,
      NEIGHBOUR,
      '127.0.0.1',
      UNREADABLE,
      'remoteAddress',
      'x-forwarded-for',
    ]) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
  });
});

// ADR 0061 Punkt 7: Unter `trustProxy` folgen Fastifys `request.host`/`request.hostname` einer mitgeschickten
// `X-Forwarded-Host`-Angabe. Die Herkunftspruefung (ADR 0037 D4) vergleicht `Origin` deshalb weiter mit der
// rohen `Host`-Kopfzeile.
describe('proxy mode: origin check stays on the raw Host header', () => {
  const RAW_HOST = 'fluvo-intern.erfunden:3000';
  const FORWARDED_HOST = 'tablet.erfunden';

  it('rejects a write whose Origin matches X-Forwarded-Host but not Host', async () => {
    const { app, reached } = probeApp(PROXY);
    try {
      const res = await app.inject({
        method: 'POST',
        url: PROBE_WRITE,
        remoteAddress: PROXY,
        headers: {
          host: RAW_HOST,
          'x-forwarded-for': CLIENT,
          'x-forwarded-host': FORWARDED_HOST,
          origin: `https://${FORWARDED_HOST}`,
        },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden_origin' });
    } finally {
      await app.close();
    }
    expect(reached()).toBe(0);
  });

  it('lets a write through whose Origin matches the raw Host', async () => {
    const { app, reached } = probeApp(PROXY);
    try {
      const res = await app.inject({
        method: 'POST',
        url: PROBE_WRITE,
        remoteAddress: PROXY,
        headers: {
          host: RAW_HOST,
          'x-forwarded-for': CLIENT,
          'x-forwarded-host': FORWARDED_HOST,
          origin: `http://${RAW_HOST}`,
        },
      });
      expect(res.statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(reached()).toBe(1);
  });
});
