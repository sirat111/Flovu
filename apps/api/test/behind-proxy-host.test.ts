import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Rechnername hinter dem Türsteher: Test- und Produktions-Adresse liegen unter derselben Domain. In der
// Betriebsart proxy beantwortet fluvo nur Anfragen, deren rohe `Host`-Kopfzeile (ohne Port) genau dem
// eingestellten Namen entspricht; alles andere bekommt 421 mit festem Inhalt, vor jeder Route und ohne Echo.
// `X-Forwarded-Host` zählt nie. Einzige Ausnahme ist die Sonde `/api/health` über Loopback im eigenen
// Container (ADR 0061 Punkt 3), die den Namen nicht kennt. Ohne Datenbank; Namen unter `.test` sind erfunden,
// Adressen privat bzw. aus den Dokumentationsbereichen.

const PROXY = '10.154.0.2';
const CLIENT = '198.51.100.7';
const OWN = 'test.flovu.test';
const NEIGHBOUR = 'app.flovu.test';
const PROBE = '/probe/reached';

interface HostApp {
  readonly app: FastifyInstance;
  readonly reached: () => number;
}

function hostApp(options: { readonly proxy: boolean }): HostApp {
  let reached = 0;
  const deps = {
    ...defaultDeps(),
    checkDatabase: async () => {
      reached += 1;
    },
  };
  const app = options.proxy
    ? buildApp({ deps, trustedProxy: PROXY, publicHost: OWN })
    : buildApp({ deps });
  app.get(PROBE, async () => {
    reached += 1;
    return { ok: true };
  });
  app.post(PROBE, async (_request, reply) => {
    reached += 1;
    return reply.code(204).send();
  });
  return { app, reached: () => reached };
}

function fromProxy(host: string, extra: Record<string, string> = {}) {
  return { remoteAddress: PROXY, headers: { host, 'x-forwarded-for': CLIENT, ...extra } };
}

describe('proxy mode answers only its own host name', () => {
  it.each([OWN, `${OWN}:443`, `${OWN}:8443`])('lets Host %s through', async (host) => {
    const { app, reached } = hostApp({ proxy: true });
    try {
      const res = await app.inject({ method: 'GET', url: PROBE, ...fromProxy(host) });
      expect(res.statusCode).toBe(200);
      expect(reached()).toBe(1);
    } finally {
      await app.close();
    }
  });

  it.each([
    NEIGHBOUR,
    `${NEIGHBOUR}:443`,
    'flovu.test',
    `${OWN}.angreifer.test`,
    `x${OWN}`,
    `${OWN}.`,
    `user@${OWN}`,
    PROXY,
    `${PROXY}:3000`,
    'localhost',
    '',
  ])('rejects Host "%s" with 421 and a fixed body, before any route', async (host) => {
    const { app, reached } = hostApp({ proxy: true });
    try {
      const res = await app.inject({ method: 'GET', url: PROBE, ...fromProxy(host) });
      expect(res.statusCode).toBe(421);
      expect(res.json()).toEqual({ error: 'misdirected_request' });
      if (host !== '') expect(res.body).not.toContain(host);
      expect(JSON.stringify(res.headers)).not.toContain(NEIGHBOUR);
      expect(reached()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('rejects a state-changing request to a foreign host before its handler', async () => {
    const { app, reached } = hostApp({ proxy: true });
    try {
      const res = await app.inject({
        method: 'POST',
        url: PROBE,
        ...fromProxy(NEIGHBOUR, { origin: `https://${NEIGHBOUR}` }),
      });
      expect(res.statusCode).toBe(421);
      expect(reached()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('never takes X-Forwarded-Host for the host name', async () => {
    const { app, reached } = hostApp({ proxy: true });
    try {
      const res = await app.inject({
        method: 'GET',
        url: PROBE,
        ...fromProxy(NEIGHBOUR, { 'x-forwarded-host': OWN }),
      });
      expect(res.statusCode).toBe(421);
      expect(reached()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('lets the loopback probe of /api/health through whatever its host', async () => {
    const { app } = hostApp({ proxy: true });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '127.0.0.1',
        headers: { host: '127.0.0.1:3000' },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('rejects another path over loopback with a foreign host', async () => {
    const { app, reached } = hostApp({ proxy: true });
    try {
      const res = await app.inject({
        method: 'GET',
        url: PROBE,
        remoteAddress: '127.0.0.1',
        headers: { host: NEIGHBOUR },
      });
      expect(res.statusCode).toBe(421);
      expect(reached()).toBe(0);
    } finally {
      await app.close();
    }
  });
});

describe('direct mode', () => {
  it('has no host name check', async () => {
    const { app, reached } = hostApp({ proxy: false });
    try {
      const res = await app.inject({ method: 'GET', url: PROBE, headers: { host: NEIGHBOUR } });
      expect(res.statusCode).toBe(200);
      expect(reached()).toBe(1);
    } finally {
      await app.close();
    }
  });
});
