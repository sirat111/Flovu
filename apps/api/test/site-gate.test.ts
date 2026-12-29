import { randomBytes } from 'node:crypto';
import type { ServerErrorKind } from '@fluvo/schemas';
import { fastify, type FastifyInstance, type LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorReportPoint, ServerErrorContext } from '../src/error-report/point.js';
import { createSiteGate } from '../src/site-gate.js';
import { GUEST_ADDRESS_HEADER, SITE_KEY_HEADER } from '../src/site-key.js';
import {
  DEFAULT_SITE_ORDER_GUEST_THROTTLE,
  DEFAULT_SITE_PREVIEW_GUEST_THROTTLE,
  DEFAULT_SITE_REJECTED_KEY_THROTTLE,
} from '../src/throttle-defaults.js';
import { movableClock, type MovableClock } from './helpers/clock.js';

// Tuer des Website-Bereichs (ADR 0081 Punkte 2 und 6), ohne Datenbank an einer eigenen kleinen App: Erst entscheidet
// der Dienst-Schluessel, vor dem Body, mit einer neutralen, byte-gleichen Ablehnung; abgelehnte Schluessel zaehlen je
// Absender. Dann muss die Internet-Adresse des Gastes lesbar sein, denn nur nach ihr bremst der Weg je Anschluss. Der
// richtige Schluessel zaehlt nie. Weder Schluessel noch Gast-Adresse stehen je in einer Logzeile, Meldung oder Antwort.
// Schluessel entstehen im Test, Adressen stammen aus den Dokumentationsbereichen.

const KEY_A = randomBytes(24).toString('base64url');
const KEY_B = randomBytes(30).toString('base64url');
const WRONG_KEY = randomBytes(24).toString('base64url');
// `request.ip`: die Website, von der fuer `apps/api` alle Anfragen kommen, und ein zweiter Absender.
const SITE_SERVER = '198.51.100.20';
const OTHER_SENDER = '198.51.100.21';
// Internet-Adressen von Gaesten.
const GUEST = '203.0.113.7';
const OTHER_GUEST = '203.0.113.8';

const START = new Date('2026-12-29T18:00:00.000Z');
const MINUTE = 60_000;
const TEN_MINUTES = 600_000;

interface ReportCall {
  readonly kind: ServerErrorKind;
  readonly error: unknown;
  readonly context: ServerErrorContext | undefined;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly reports: ReportCall[];
  readonly lines: string[];
  readonly reached: { order: number; preview: number; unguarded: number };
}

interface Limits {
  readonly rejected?: number;
  readonly order?: number;
  readonly preview?: number;
}

const apps: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

// Zwei Wege hinter der Tuer, je mit eigener Bremse je Gast, und ein Weg mit Bremse, aber ohne Tuer.
function harness(limits: Limits = {}): Harness {
  const clock = movableClock(START);
  const reports: ReportCall[] = [];
  const report: ErrorReportPoint = {
    server: (kind, error, context) => {
      reports.push({ kind, error, context });
    },
    client: () => undefined,
  };
  const lines: string[] = [];
  const app = fastify({
    logger: {
      level: 'info',
      stream: {
        write: (line: string) => {
          lines.push(line);
        },
      },
    },
  });
  apps.push(app);
  const gate = createSiteGate({
    deps: clock.deps,
    keys: [KEY_A, KEY_B],
    rejectedKeyThrottle: { limit: limits.rejected ?? 3, windowMs: MINUTE, maxKeys: 100 },
    report,
  });
  const reached = { order: 0, preview: 0, unguarded: 0 };
  const guestLimit = (limit: number) => ({ limit, windowMs: TEN_MINUTES, maxKeys: 100 });
  app.register(async (site) => {
    site.addHook('onRequest', gate.admit);
    site.post(
      '/site/order',
      { preHandler: gate.limitGuests(guestLimit(limits.order ?? 2), 'site.order_guest_limited') },
      async () => {
        reached.order += 1;
        return { ok: true };
      },
    );
    site.post(
      '/site/preview',
      {
        preHandler: gate.limitGuests(guestLimit(limits.preview ?? 2), 'site.preview_guest_limited'),
      },
      async () => {
        reached.preview += 1;
        return { ok: true };
      },
    );
  });
  app.post(
    '/unguarded',
    { preHandler: gate.limitGuests(guestLimit(5), 'site.unguarded_guest_limited') },
    async () => {
      reached.unguarded += 1;
      return { ok: true };
    },
  );
  return { app, clock, reports, lines, reached };
}

interface Call {
  readonly key?: string | readonly string[];
  readonly guest?: string | readonly string[];
  readonly sender?: string;
  readonly url?: string;
  readonly payload?: string | object;
}

// Eine Liste steht fuer eine mehrfach gesendete Kopfzeile.
function headerValue(value: string | readonly string[]): string | string[] {
  return typeof value === 'string' ? value : [...value];
}

function send(app: FastifyInstance, call: Call = {}): Promise<LightMyRequestResponse> {
  const headers: Record<string, string | string[]> = { 'content-type': 'application/json' };
  if (call.key !== undefined) headers[SITE_KEY_HEADER] = headerValue(call.key);
  if (call.guest !== undefined) headers[GUEST_ADDRESS_HEADER] = headerValue(call.guest);
  return app.inject({
    method: 'POST',
    url: call.url ?? '/site/order',
    remoteAddress: call.sender ?? SITE_SERVER,
    headers,
    payload: call.payload ?? {},
  });
}

// Alles, was der Absender von einer Antwort sieht, ausser dem Zeitstempel.
function visible(response: LightMyRequestResponse) {
  const { date: _date, ...headers } = response.headers;
  return { status: response.statusCode, body: response.body, headers };
}

function warnLines(lines: readonly string[], event: string): Record<string, unknown>[] {
  return lines
    .map((line): unknown => JSON.parse(line))
    .filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === 'object' && entry !== null && Reflect.get(entry, 'event') === event,
    );
}

describe('createSiteGate: the key', () => {
  it('lets each of the keys through to the route', async () => {
    const h = harness();
    for (const key of [KEY_A, KEY_B]) {
      const response = await send(h.app, { key, guest: GUEST });
      expect(response.statusCode).toBe(200);
    }
    expect(h.reached.order).toBe(2);
  });

  it('refuses a missing, empty, wrong or twice sent key with the same 403, without echo', async () => {
    const h = harness({ rejected: 100 });
    const answers = [
      await send(h.app, { guest: GUEST }),
      await send(h.app, { key: '', guest: GUEST }),
      await send(h.app, { key: WRONG_KEY, guest: GUEST }),
      await send(h.app, { key: [KEY_A, KEY_A], guest: GUEST }),
      await send(h.app, { key: [KEY_A, KEY_B], guest: GUEST }),
    ];
    const [first, ...rest] = answers.map(visible);
    expect(first?.status).toBe(403);
    expect(first?.body).toBe(JSON.stringify({ error: 'forbidden' }));
    for (const other of rest) expect(other).toEqual(first);
    const shown = JSON.stringify(answers.map(visible));
    for (const secret of [WRONG_KEY, KEY_A, KEY_B, GUEST]) expect(shown).not.toContain(secret);
    expect(h.reached.order).toBe(0);
  });

  it('refuses before the body is read', async () => {
    const h = harness();
    const response = await send(h.app, { key: WRONG_KEY, guest: GUEST, payload: '{kein json' });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'forbidden' });
  });

  it('counts refused keys per sender and slows that sender down with 429 and Retry-After', async () => {
    const h = harness({ rejected: 3 });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await send(h.app, { key: WRONG_KEY, guest: GUEST })).statusCode).toBe(403);
    }
    const slowed = await send(h.app, { key: WRONG_KEY, guest: GUEST });
    expect(slowed.statusCode).toBe(429);
    expect(slowed.json()).toEqual({ error: 'too_many_requests' });
    const retryAfter = Number(slowed.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);

    // Ein anderer Absender hat sein eigenes Budget.
    expect((await send(h.app, { sender: OTHER_SENDER })).statusCode).toBe(403);

    h.clock.advance(MINUTE);
    expect((await send(h.app, { key: WRONG_KEY, guest: GUEST })).statusCode).toBe(403);
  });

  it('counts a missing key like a wrong one', async () => {
    const h = harness({ rejected: 2 });
    expect((await send(h.app, { guest: GUEST })).statusCode).toBe(403);
    expect((await send(h.app, { key: '', guest: GUEST })).statusCode).toBe(403);
    expect((await send(h.app, { guest: GUEST })).statusCode).toBe(429);
  });

  it('always lets the right key through, even while the same sender is slowed down', async () => {
    const h = harness({ rejected: 2 });
    for (let attempt = 0; attempt < 3; attempt += 1) await send(h.app, { key: WRONG_KEY });
    expect((await send(h.app, { key: WRONG_KEY })).statusCode).toBe(429);
    const response = await send(h.app, { key: KEY_B, guest: GUEST });
    expect(response.statusCode).toBe(200);
    expect(h.reached.order).toBe(1);
  });

  it('never counts the right key', async () => {
    const h = harness({ rejected: 2, order: 100 });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(200);
    }
    expect((await send(h.app, { key: WRONG_KEY })).statusCode).toBe(403);
    expect((await send(h.app, { key: WRONG_KEY })).statusCode).toBe(403);
    expect((await send(h.app, { key: WRONG_KEY })).statusCode).toBe(429);
  });

  it('warns and reports a refused key at most once a minute, with the number left out', async () => {
    const h = harness({ rejected: 100 });
    for (let attempt = 0; attempt < 5; attempt += 1) await send(h.app, { key: WRONG_KEY });

    expect(warnLines(h.lines, 'site.key_rejected')).toEqual([
      expect.objectContaining({ level: 40, event: 'site.key_rejected', suppressed: 0 }),
    ]);
    expect(h.reports.map((call) => [call.kind, call.error])).toEqual([
      ['server.site_key_rejected', null],
    ]);

    h.clock.advance(MINUTE);
    await send(h.app, { key: WRONG_KEY });

    expect(warnLines(h.lines, 'site.key_rejected')).toEqual([
      expect.objectContaining({ suppressed: 0 }),
      expect.objectContaining({ suppressed: 4 }),
    ]);
    expect(h.reports.map((call) => call.kind)).toEqual([
      'server.site_key_rejected',
      'server.site_key_rejected',
    ]);
  });

  it('checks the key before the guest address', async () => {
    const h = harness();
    const response = await send(h.app, { key: WRONG_KEY });
    expect(response.statusCode).toBe(403);
    expect(warnLines(h.lines, 'site.guest_address_unusable')).toEqual([]);
    expect(h.reports.map((call) => call.kind)).toEqual(['server.site_key_rejected']);
  });
});

describe('createSiteGate: the guest address', () => {
  it.each<[string, string | readonly string[] | undefined]>([
    ['missing', undefined],
    ['empty', ''],
    ['not an address', 'unbekannt'],
    ['an address out of range', '203.0.113.300'],
    ['an address with a port', `${GUEST}:443`],
    ['a list of two addresses', `${GUEST}, ${OTHER_GUEST}`],
    ['a header sent twice', [GUEST, OTHER_GUEST]],
  ])(
    'refuses a right key with a guest address that is %s: 400, route not reached',
    async (_, guest) => {
      const h = harness();
      const response = await send(h.app, {
        key: KEY_A,
        ...(guest === undefined ? {} : { guest }),
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_input' });
      expect(h.reached.order).toBe(0);
      expect(response.body).not.toContain(GUEST);
    },
  );

  it('accepts IPv4, IPv6 and IPv4 written as IPv6', async () => {
    const h = harness({ order: 100 });
    for (const guest of [GUEST, '2001:db8:0:1::7', `::ffff:${GUEST}`]) {
      expect((await send(h.app, { key: KEY_A, guest })).statusCode, guest).toBe(200);
    }
  });

  it('warns and reports an unusable guest address at most once a minute', async () => {
    const h = harness();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await send(h.app, { key: KEY_A, guest: 'unbekannt' });
    }
    expect(warnLines(h.lines, 'site.guest_address_unusable')).toEqual([
      expect.objectContaining({ level: 40, suppressed: 0 }),
    ]);
    expect(h.reports.map((call) => [call.kind, call.error])).toEqual([
      ['server.site_guest_address_unusable', null],
    ]);

    h.clock.advance(MINUTE);
    await send(h.app, { key: KEY_A });

    expect(warnLines(h.lines, 'site.guest_address_unusable')).toEqual([
      expect.objectContaining({ suppressed: 0 }),
      expect.objectContaining({ suppressed: 2 }),
    ]);
    expect(h.reports).toHaveLength(2);
  });

  it('does not count an unusable guest address as a refused key', async () => {
    const h = harness({ rejected: 1 });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await send(h.app, { key: KEY_A })).statusCode).toBe(400);
    }
    expect((await send(h.app, { key: WRONG_KEY })).statusCode).toBe(403);
  });
});

describe('createSiteGate: the brake per guest connection', () => {
  it('counts per guest address, never per sender', async () => {
    const h = harness({ order: 2 });
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(200);
    expect((await send(h.app, { key: KEY_A, guest: GUEST, sender: OTHER_SENDER })).statusCode).toBe(
      200,
    );
    // Dritter Versuch desselben Gastes, gleich ueber welchen Absender.
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(429);
    // Ein anderer Gast hinter demselben Absender hat sein eigenes Budget.
    expect((await send(h.app, { key: KEY_A, guest: OTHER_GUEST })).statusCode).toBe(200);
    expect(h.reached.order).toBe(3);
  });

  it('answers 429 with Retry-After and allows again after the window', async () => {
    const h = harness({ order: 1 });
    await send(h.app, { key: KEY_A, guest: GUEST });
    const slowed = await send(h.app, { key: KEY_A, guest: GUEST });
    expect(slowed.statusCode).toBe(429);
    expect(slowed.json()).toEqual({ error: 'too_many_requests' });
    const retryAfter = Number(slowed.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(600);

    h.clock.advance(TEN_MINUTES);
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(200);
  });

  it('counts IPv6 per /64', async () => {
    const h = harness({ order: 2 });
    expect((await send(h.app, { key: KEY_A, guest: '2001:db8:0:1::a' })).statusCode).toBe(200);
    expect((await send(h.app, { key: KEY_A, guest: '2001:db8:0:1:ffff::b' })).statusCode).toBe(200);
    expect((await send(h.app, { key: KEY_A, guest: '2001:DB8:0:1::c' })).statusCode).toBe(429);
    expect((await send(h.app, { key: KEY_A, guest: '2001:db8:0:2::a' })).statusCode).toBe(200);
  });

  it('counts an IPv4 address in IPv6 notation like the IPv4 address', async () => {
    const h = harness({ order: 1 });
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(200);
    expect((await send(h.app, { key: KEY_A, guest: `::ffff:${GUEST}` })).statusCode).toBe(429);
  });

  it('writes one warning line with the event per window', async () => {
    const h = harness({ order: 1 });
    await send(h.app, { key: KEY_A, guest: GUEST });
    await send(h.app, { key: KEY_A, guest: OTHER_GUEST });
    for (const guest of [GUEST, OTHER_GUEST, GUEST]) {
      expect((await send(h.app, { key: KEY_A, guest })).statusCode).toBe(429);
    }
    expect(warnLines(h.lines, 'site.order_guest_limited')).toHaveLength(1);
    expect(warnLines(h.lines, 'site.order_guest_limited')[0]).toMatchObject({ level: 40 });

    h.clock.advance(TEN_MINUTES);
    await send(h.app, { key: KEY_A, guest: GUEST });
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(429);
    expect(warnLines(h.lines, 'site.order_guest_limited')).toHaveLength(2);
  });

  it('gives each route its own counter', async () => {
    const h = harness({ order: 1, preview: 1 });
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(200);
    expect((await send(h.app, { key: KEY_A, guest: GUEST })).statusCode).toBe(429);
    const preview = await send(h.app, { key: KEY_A, guest: GUEST, url: '/site/preview' });
    expect(preview.statusCode).toBe(200);
    expect(warnLines(h.lines, 'site.preview_guest_limited')).toEqual([]);
  });

  it('is a programming error without the key check before it: 500, never let through', async () => {
    const h = harness();
    const response = await send(h.app, { key: KEY_A, guest: GUEST, url: '/unguarded' });
    expect(response.statusCode).toBe(500);
    expect(h.reached.unguarded).toBe(0);
    expect(response.body).not.toContain(GUEST);
    expect(response.body).not.toContain(KEY_A);
  });
});

describe('createSiteGate: nothing in the log', () => {
  it('names no key, no part of one and no guest address in any line, report or answer', async () => {
    const h = harness({ rejected: 2, order: 1 });
    const answers = [
      await send(h.app, { key: KEY_A, guest: GUEST }),
      await send(h.app, { key: KEY_B, guest: '2001:db8:4711:1::17' }),
      await send(h.app, { key: KEY_A, guest: GUEST }),
      await send(h.app, { key: WRONG_KEY, guest: OTHER_GUEST }),
      await send(h.app, { key: WRONG_KEY, guest: OTHER_GUEST }),
      await send(h.app, { key: WRONG_KEY, guest: OTHER_GUEST }),
      await send(h.app, { key: KEY_A, guest: `${OTHER_GUEST}, ${GUEST}` }),
      await send(h.app, { key: KEY_A, guest: GUEST, url: '/unguarded' }),
    ];
    expect(answers.map((answer) => answer.statusCode)).toEqual([
      200, 200, 429, 403, 403, 429, 400, 500,
    ]);
    const everything = [
      ...h.lines,
      JSON.stringify(h.reports),
      ...answers.map((answer) => JSON.stringify(visible(answer))),
    ].join('\n');
    for (const key of [KEY_A, KEY_B, WRONG_KEY]) {
      expect(everything).not.toContain(key.slice(0, 10));
      expect(everything).not.toContain(key.slice(-10));
    }
    for (const address of [GUEST, OTHER_GUEST, '2001:db8:4711']) {
      expect(everything).not.toContain(address);
    }
  });
});

describe('start values of the website brakes', () => {
  it('slow refused keys after 10 a minute per sender', () => {
    expect(DEFAULT_SITE_REJECTED_KEY_THROTTLE).toEqual({
      limit: 10,
      windowMs: 60_000,
      maxKeys: 10_000,
    });
  });

  it('allow 5 orders in 10 minutes per guest connection', () => {
    expect(DEFAULT_SITE_ORDER_GUEST_THROTTLE).toEqual({
      limit: 5,
      windowMs: 600_000,
      maxKeys: 10_000,
    });
  });

  it('allow 120 previews in 10 minutes per guest connection', () => {
    expect(DEFAULT_SITE_PREVIEW_GUEST_THROTTLE).toEqual({
      limit: 120,
      windowMs: 600_000,
      maxKeys: 10_000,
    });
  });
});
