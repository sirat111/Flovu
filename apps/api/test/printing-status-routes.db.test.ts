import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { OrderPrintCopiesResponseSchema, PrintingStatusResponseSchema } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { KeyedThrottleConfig } from '../src/throttle.js';
import { unknownSessionCookie } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import {
  orderInput,
  placeOrder,
  POSTAL,
  seedPrintJob,
  setPrinterHealth,
  type OrderKind,
} from './helpers/printing-fixture.js';
import {
  CUSTOMER_TEXTS,
  NOW,
  seedReprintRestaurant,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Druckzustand fuer Annahme und Inhaber: `GET /api/printing/status` (Drucker und wartende Bons) und
// `GET /api/orders/:id/print-copies` (Zustand je Exemplar). Beide nur mit Sitzung; Restaurant nur aus der Sitzung. Eine
// fremde Bestellung antwortet wie eine unbekannte oder ungueltige ID mit 404; Drucker und Auftraege eines anderen
// Restaurants stehen nie im Status. Die Antwort besteht die strikten Schemas und traegt keine Personendaten — nur
// Nummer, Exemplar und Zeiten. Beide Wege zaehlen in der Drossel der Bestell-Lesewege. Erfundene Testdaten.

const ORDERED = new Date('2026-10-06T09:50:00.000Z');
const DELIVERY_TEXTS = ['Probeweg (erfunden)', POSTAL, '1D'];

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

interface Answer {
  readonly statusCode: number;
  readonly text: string;
  readonly json: unknown;
  readonly retryAfter: string | undefined;
}

async function get(
  url: string,
  cookie: string | null,
  app: FastifyInstance = buildApp({ deps: movableClock(NOW).deps }),
  keepOpen = false,
): Promise<Answer> {
  try {
    const res = await app.inject({
      method: 'GET',
      url,
      ...(cookie === null ? {} : { headers: { cookie } }),
    });
    let json: unknown = null;
    try {
      json = res.json();
    } catch {
      // Eine Antwort ohne JSON bleibt `null`; der Test prueft dann den Status.
      json = null;
    }
    const retryAfter = res.headers['retry-after'];
    return {
      statusCode: res.statusCode,
      text: res.body,
      json,
      retryAfter: typeof retryAfter === 'string' ? retryAfter : undefined,
    };
  } finally {
    if (!keepOpen) await app.close();
  }
}

const STATUS_URL = '/api/printing/status';

function copiesUrl(orderId: string): string {
  return `/api/orders/${orderId}/print-copies`;
}

describe('printing status routes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function order(f: ReprintRestaurant, kind: OrderKind = 'delivery'): Promise<string> {
    return placeOrder(f.restaurant, orderInput(f.restaurant, kind), ORDERED);
  }

  // Ein Bon, der seit 45 Sekunden auf den Drucker des Restaurants wartet.
  function waitingJob(f: ReprintRestaurant, orderId: string): Promise<string> {
    if (f.printer === null) throw new Error('test: restaurant has no printer');
    return seedPrintJob(migrator, f.tenantId, {
      orderId,
      deviceId: f.printer,
      copyLabel: 'station',
      bonType: 'initial',
      status: 'queued',
      createdAt: ago(45_000),
    });
  }

  function printerOk(f: ReprintRestaurant): Promise<void> {
    if (f.printer === null) throw new Error('test: restaurant has no printer');
    return setPrinterHealth(migrator, f.tenantId, f.printer, {
      lastSeenAt: ago(5_000),
      condition: 'ok',
      conditionAt: ago(600_000),
    });
  }

  describe('without a session', () => {
    it.each([
      ['no cookie', null],
      ['an unknown session', unknownSessionCookie()],
    ])('both routes answer 401 with %s', async (_label, cookie) => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await order(f);

      for (const url of [STATUS_URL, copiesUrl(orderId)]) {
        const answer = await get(url, cookie);
        expect(answer.statusCode).toBe(401);
        expect(answer.text).not.toContain(orderId);
      }
    });
  });

  describe('GET /api/printing/status', () => {
    it.each(['annahme', 'owner'] as const)(
      'answers the %s with the printer and the waiting jobs, strictly shaped',
      async (role) => {
        const f = await seedReprintRestaurant(migrator, { role });
        await printerOk(f);
        const orderId = await order(f);
        await waitingJob(f, orderId);

        const answer = await get(STATUS_URL, f.session.cookie);

        expect(answer.statusCode).toBe(200);
        const body = PrintingStatusResponseSchema.parse(answer.json);
        expect(body.printer).toEqual({ state: 'ok' });
        expect(body.waiting).toEqual([
          expect.objectContaining({
            order_id: orderId,
            copy_label: 'station',
            waiting_since: ago(45_000).toISOString(),
          }),
        ]);
        expect(body.waiting_more).toBe(0);
        expect(body.checked_at).toBe(NOW.toISOString());
      },
    );

    it('carries no personal data of the waiting order', async () => {
      const f = await seedReprintRestaurant(migrator);
      await printerOk(f);
      await waitingJob(f, await order(f));

      const answer = await get(STATUS_URL, f.session.cookie);

      expect(answer.statusCode).toBe(200);
      for (const text of [...CUSTOMER_TEXTS, ...DELIVERY_TEXTS]) {
        expect(answer.text).not.toContain(text);
      }
    });

    it('A sees neither the printer nor the waiting jobs of B', async () => {
      const a = await seedReprintRestaurant(migrator, { printer: false });
      const b = await seedReprintRestaurant(migrator);
      if (b.printer === null) throw new Error('test: B has no printer');
      await setPrinterHealth(migrator, b.tenantId, b.printer, {
        lastSeenAt: ago(5_000),
        condition: 'paper_out',
        conditionAt: ago(50_000),
      });
      const orderB = await order(b);
      await waitingJob(b, orderB);

      const ofA = await get(STATUS_URL, a.session.cookie);

      expect(ofA.statusCode).toBe(200);
      expect(PrintingStatusResponseSchema.parse(ofA.json)).toEqual({
        printer: { state: 'none' },
        waiting: [],
        waiting_more: 0,
        checked_at: NOW.toISOString(),
      });
      expect(ofA.text).not.toContain(orderB);
      expect(ofA.text).not.toContain(b.printer);

      // Kontrolle: B selbst sieht beides.
      const ofB = PrintingStatusResponseSchema.parse(
        (await get(STATUS_URL, b.session.cookie)).json,
      );
      expect(ofB.printer).toEqual(expect.objectContaining({ state: 'fault', cause: 'paper_out' }));
      expect(ofB.waiting.map((waiting) => waiting.order_id)).toEqual([orderB]);
    });
  });

  describe('GET /api/orders/:id/print-copies', () => {
    it.each(['annahme', 'owner'] as const)(
      'answers the %s with one line per copy of the order, strictly shaped',
      async (role) => {
        const f = await seedReprintRestaurant(migrator, { role });
        await printerOk(f);
        const orderId = await order(f, 'delivery');
        await waitingJob(f, orderId);

        const answer = await get(copiesUrl(orderId), f.session.cookie);

        expect(answer.statusCode).toBe(200);
        expect(OrderPrintCopiesResponseSchema.parse(answer.json)).toEqual({
          copies: [
            { copy_label: 'station', state: { state: 'not_printed', reason: 'still_waiting' } },
            { copy_label: 'fahrer_kunde', state: { state: 'not_requested' } },
          ],
        });
      },
    );

    it('carries no personal data of the order', async () => {
      const f = await seedReprintRestaurant(migrator);
      await printerOk(f);
      const orderId = await order(f, 'delivery');
      await waitingJob(f, orderId);

      const answer = await get(copiesUrl(orderId), f.session.cookie);

      expect(answer.statusCode).toBe(200);
      for (const text of [...CUSTOMER_TEXTS, ...DELIVERY_TEXTS]) {
        expect(answer.text).not.toContain(text);
      }
    });

    it('an order of B answers A with the same 404 as an unknown and a malformed id', async () => {
      const a = await seedReprintRestaurant(migrator);
      const b = await seedReprintRestaurant(migrator);
      const orderB = await order(b);
      await waitingJob(b, orderB);

      const answers: Answer[] = [];
      for (const id of [orderB, randomUUID(), 'not-a-uuid']) {
        answers.push(await get(copiesUrl(id), a.session.cookie));
      }

      for (const answer of answers) expect(answer.statusCode).toBe(404);
      expect(new Set(answers.map((answer) => answer.text)).size).toBe(1);
      expect(answers[0]?.text).not.toContain(orderB);

      // Kontrolle: B selbst bekommt den Zustand.
      expect((await get(copiesUrl(orderB), b.session.cookie)).statusCode).toBe(200);
    });
  });

  describe('throttle', () => {
    function small(): KeyedThrottleConfig {
      return { limit: 2, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 };
    }

    it.each([
      ['status', () => STATUS_URL],
      ['print copies', (orderId: string) => copiesUrl(orderId)],
    ] as const)(
      'the %s read counts in the order read budget and answers 429 beyond it',
      async (_label, urlOf) => {
        const f = await seedReprintRestaurant(migrator);
        const orderId = await order(f);
        const app = buildApp({ deps: movableClock(NOW).deps, orderReadThrottle: small() });
        try {
          const url = urlOf(orderId);
          expect((await get(url, f.session.cookie, app, true)).statusCode).toBe(200);
          expect(
            (await get(`/api/orders/${orderId}`, f.session.cookie, app, true)).statusCode,
          ).toBe(200);
          const limited = await get(url, f.session.cookie, app, true);
          expect(limited.statusCode).toBe(429);
          expect(limited.retryAfter).toBe('60');
          expect(limited.json).toEqual({ error: 'too_many_requests' });
        } finally {
          await app.close();
        }
      },
    );
  });
});
