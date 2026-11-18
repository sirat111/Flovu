import { ServerErrorKindSchema, WatcherMessageSchema, type ErrorReport } from '@fluvo/schemas';
import fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';
import { createProxyGate, proxyTrust, type ProxyWarningKind } from '../src/proxy.js';
import { createWatcherReporter, type WatcherSend } from '../src/error-report/watcher-reporter.js';

// Warnungen des Türstehers an den Wächter (ADR 0060, ADR 0061): Eine Anfrage von einem fremden Socket und
// eine unlesbare Absender-Angabe vom Türsteher deuten auf eine Fehlkonfiguration oder einen Angriff. Beide
// gehen außer in die gedrosselte Logzeile auch als Meldung an den Meldeweg — hinter derselben Drossel, ohne
// Absender-Adresse und ohne sonstige Werte. Die Antwort an den Client bleibt, wie sie ist.

const PROXY = '10.154.0.2';
const NEIGHBOUR = '10.154.0.9';
const NEIGHBOUR_V6 = 'fd00:154::9';
const CLIENT = '198.51.100.7';
const START = new Date('2026-11-18T09:30:00.000Z');
const WARNING_WINDOW_MS = 60_000;
const ADDRESSES = [PROXY, NEIGHBOUR, NEIGHBOUR_V6, CLIENT];

interface ReportingApp {
  readonly app: FastifyInstance;
  readonly reports: ErrorReport[];
  advance(ms: number): void;
}

function reportingApp(): ReportingApp {
  let current = START;
  const reports: ErrorReport[] = [];
  const deps = {
    ...defaultDeps(),
    now: () => current,
    checkDatabase: async () => undefined,
  };
  const app = buildApp({
    deps,
    trustedProxy: PROXY,
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
  });
  return {
    app,
    reports,
    advance(ms) {
      current = new Date(current.getTime() + ms);
    },
  };
}

function expectNoAddress(value: unknown): void {
  const text = JSON.stringify(value);
  for (const address of ADDRESSES) expect(text).not.toContain(address);
}

describe('proxy warnings reach the error report path', () => {
  it('knows the two proxy warnings as server error kinds', () => {
    expect(ServerErrorKindSchema.options).toEqual(
      expect.arrayContaining(['server.proxy_rejected_socket', 'server.proxy_unreadable_sender']),
    );
  });

  it('reports a request from a foreign socket without any address and answers as before', async () => {
    const { app, reports } = reportingApp();

    const res = await app.inject({ method: 'GET', url: '/api/health', remoteAddress: NEIGHBOUR });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toStrictEqual({ error: 'forbidden' });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      source: 'server',
      kind: 'server.proxy_rejected_socket',
      route: 'none',
    });
    for (const key of ['tenant_id', 'order_id', 'event_id', 'device_id', 'module']) {
      expect(reports[0]).not.toHaveProperty(key);
    }
    expectNoAddress(reports);
  });

  it('reports an unreadable sender from the proxy without any address and answers as before', async () => {
    const { app, reports } = reportingApp();

    const res = await app.inject({ method: 'GET', url: '/api/health', remoteAddress: PROXY });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toStrictEqual({ error: 'bad_request', code: 'sender_address' });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      source: 'server',
      kind: 'server.proxy_unreadable_sender',
      route: 'none',
    });
    expectNoAddress(reports);
  });

  it('reports a broken URL from a foreign socket as a foreign socket', async () => {
    const { app, reports } = reportingApp();

    const res = await app.inject({ method: 'GET', url: '/%zz', remoteAddress: NEIGHBOUR });

    expect(res.statusCode).toBe(403);
    expect(reports.map((report) => report.kind)).toStrictEqual(['server.proxy_rejected_socket']);
  });

  it('reports each warning at most once per window, like the log line', async () => {
    const { app, reports, advance } = reportingApp();

    for (const remoteAddress of [NEIGHBOUR, NEIGHBOUR_V6, NEIGHBOUR]) {
      const res = await app.inject({ method: 'GET', url: '/api/health', remoteAddress });
      expect(res.statusCode).toBe(403);
    }
    for (let i = 0; i < 3; i += 1) {
      const res = await app.inject({ method: 'GET', url: '/api/health', remoteAddress: PROXY });
      expect(res.statusCode).toBe(400);
    }
    expect(reports.map((report) => report.kind)).toStrictEqual([
      'server.proxy_rejected_socket',
      'server.proxy_unreadable_sender',
    ]);

    advance(WARNING_WINDOW_MS);
    await app.inject({ method: 'GET', url: '/api/health', remoteAddress: NEIGHBOUR });
    expect(reports.map((report) => report.kind)).toStrictEqual([
      'server.proxy_rejected_socket',
      'server.proxy_unreadable_sender',
      'server.proxy_rejected_socket',
    ]);
  });

  it('reports nothing for a request the proxy forwards with a readable sender', async () => {
    const { app, reports } = reportingApp();

    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
      remoteAddress: PROXY,
      headers: { 'x-forwarded-for': CLIENT },
    });

    expect(res.statusCode).not.toBe(403);
    expect(res.statusCode).not.toBe(400);
    expect(reports).toStrictEqual([]);
  });

  it('sends the watcher a message with the new kind and without any address', async () => {
    const bodies: string[] = [];
    const send = vi.fn<WatcherSend>((body) => {
      bodies.push(body);
      return Promise.resolve(true);
    });
    const app = buildApp({
      deps: { ...defaultDeps(), now: () => START, checkDatabase: async () => undefined },
      trustedProxy: PROXY,
      errorReporter: (log) => createWatcherReporter({ log, now: () => START, send }),
    });

    await app.inject({ method: 'GET', url: '/api/health', remoteAddress: NEIGHBOUR });
    await app.close();

    expect(bodies).toHaveLength(1);
    const message = WatcherMessageSchema.parse(JSON.parse(bodies[0] ?? ''));
    expect(message).toMatchObject({ message: 'error', kind: 'server.proxy_rejected_socket' });
    expectNoAddress(bodies);
  });
});

// Die Antwort hängt nie am Meldeweg: Erst geht sie hinaus, dann wird gemeldet. Selbst ein Melde-Aufruf, der
// entgegen seinem Vertrag wirft, ändert sie nicht.
describe('proxy warnings: answer first, report afterwards', () => {
  interface GateApp {
    readonly app: FastifyInstance;
    // Ob die Antwort zum Zeitpunkt jeder Meldung schon hinausging.
    readonly sentWhenReported: boolean[];
  }

  function gateApp(report: (kind: ProxyWarningKind) => void): GateApp {
    const sentWhenReported: boolean[] = [];
    let current: FastifyReply | undefined;
    const gate = createProxyGate(
      PROXY,
      () => START,
      (kind) => {
        sentWhenReported.push(current?.sent === true);
        report(kind);
      },
    );
    const app = fastify({ trustProxy: proxyTrust(PROXY) });
    app.addHook('onRequest', async (_request, reply) => {
      current = reply;
    });
    app.addHook('onRequest', gate.onRequest);
    app.get('/probe', async () => ({ ok: true }));
    return { app, sentWhenReported };
  }

  it.each([
    ['a foreign socket', NEIGHBOUR, 403, { error: 'forbidden' }],
    ['an unreadable sender', PROXY, 400, { error: 'bad_request', code: 'sender_address' }],
  ] as const)('reports %s only after the answer went out', async (_label, remote, status, body) => {
    const { app, sentWhenReported } = gateApp(() => undefined);

    const res = await app.inject({ method: 'GET', url: '/probe', remoteAddress: remote });

    expect(res.statusCode).toBe(status);
    expect(res.json()).toStrictEqual(body);
    expect(sentWhenReported).toStrictEqual([true]);
  });

  it.each([
    ['a foreign socket', NEIGHBOUR, 403, { error: 'forbidden' }],
    ['an unreadable sender', PROXY, 400, { error: 'bad_request', code: 'sender_address' }],
  ] as const)(
    'answers %s unchanged even when reporting throws',
    async (_label, remote, status, body) => {
      const { app } = gateApp(() => {
        throw new Error('reporting broken');
      });

      const res = await app.inject({ method: 'GET', url: '/probe', remoteAddress: remote });

      expect(res.statusCode).toBe(status);
      expect(res.json()).toStrictEqual(body);
    },
  );
});
