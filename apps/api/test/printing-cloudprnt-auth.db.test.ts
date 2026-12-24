import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  freshToken,
  seedDevice,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import {
  offerOfOnlyJob,
  placePrintedOrder,
  printJobStates,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  CLOUDPRNT_URL,
  OK_CODE,
  STAR_MEDIA_TYPE,
  basicAuthorization,
  testPrinter,
} from './helpers/test-printer.js';

// Ausweis an der CloudPRNT-Route (ADR 0058): Geraete-ID und Schluessel per HTTP Basic bei jeder Anfrage, nie in der
// URL. Jede Ablehnung sieht gleich aus — 401, `{ "error": "unauthorized" }`, `WWW-Authenticate: Basic realm="fluvo"` —,
// ob der Header fehlt, kaputt ist, die ID unbekannt oder keine UUID ist, der Schluessel falsch ist, der Drucker
// widerrufen ist, das Token einem Anmelde-Geraet gehoert oder der Schluessel zu einem anderen Drucker passt (kein
// Existenz-Orakel). Ein Sitzungs-Cookie ersetzt den Ausweis nicht. Eine Ablehnung aendert keinen Auftrag.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const REVOKED_AT = new Date('2026-09-15T08:00:00.000Z');

type Method = 'POST' | 'GET' | 'DELETE';
const METHODS: readonly Method[] = ['POST', 'GET', 'DELETE'];

interface Fixture {
  readonly restaurant: PrintingRestaurant;
  readonly printer: PrinterCredentials;
  readonly otherPrinter: PrinterCredentials;
  readonly revokedPrinter: PrinterCredentials;
  readonly tablet: PrinterCredentials;
  readonly cookie: string;
}

function encode(raw: string): string {
  return Buffer.from(raw, 'utf8').toString('base64');
}

// Jede Ablehnung als Kopfzeile (oder ohne). `null` heisst: kein Authorization-Header.
function rejectedHeaders(f: Fixture): ReadonlyArray<readonly [string, string | null]> {
  return [
    ['no header', null],
    ['an empty header', ''],
    ['another scheme', `Bearer ${f.printer.token}`],
    ['Basic without credentials', 'Basic '],
    ['Basic with invalid base64', 'Basic %%%nicht-base64%%%'],
    ['Basic without a colon', `Basic ${encode(`${f.printer.deviceId}${f.printer.token}`)}`],
    ['an unknown device id', basicAuthorization(randomUUID(), f.printer.token)],
    ['a device id that is no UUID', basicAuthorization('drucker-1', f.printer.token)],
    ['an empty key', basicAuthorization(f.printer.deviceId, '')],
    ['a wrong key', basicAuthorization(f.printer.deviceId, freshToken())],
    [
      'a key that differs only in its last character',
      basicAuthorization(
        f.printer.deviceId,
        `${f.printer.token.slice(0, -1)}${f.printer.token.endsWith('A') ? 'B' : 'A'}`,
      ),
    ],
    [
      'the key with one character more',
      basicAuthorization(f.printer.deviceId, `${f.printer.token}A`),
    ],
    [
      'the key with one character less',
      basicAuthorization(f.printer.deviceId, f.printer.token.slice(0, -1)),
    ],
    ['a revoked printer', basicAuthorization(f.revokedPrinter.deviceId, f.revokedPrinter.token)],
    ['the token of a sign-in device', basicAuthorization(f.tablet.deviceId, f.tablet.token)],
    [
      'the right key with the id of another printer',
      basicAuthorization(f.otherPrinter.deviceId, f.printer.token),
    ],
    [
      'the id with the key of another printer',
      basicAuthorization(f.printer.deviceId, f.otherPrinter.token),
    ],
  ];
}

function request(
  app: FastifyInstance,
  method: Method,
  headers: Record<string, string>,
): Promise<LightMyRequestResponse> {
  if (method === 'POST') {
    return app.inject({
      method,
      url: CLOUDPRNT_URL,
      headers: { ...headers, 'content-type': 'application/json' },
      payload: JSON.stringify({ status: '23 86 00', statusCode: OK_CODE }),
    });
  }
  const query =
    method === 'GET' ? `?type=${encodeURIComponent(STAR_MEDIA_TYPE)}` : `?code=${OK_CODE}`;
  return app.inject({ method, url: `${CLOUDPRNT_URL}${query}`, headers });
}

function expectRejected(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(401);
  expect(res.json()).toEqual({ error: 'unauthorized' });
  expect(res.headers['www-authenticate']).toBe('Basic realm="fluvo"');
}

// Die ganze Antwort ausser dem Datum: Status, Body Byte fuer Byte und alle Header. Zwei Ablehnungen mit gleichem
// Abdruck sind fuer den Drucker nicht unterscheidbar.
function fingerprint(res: LightMyRequestResponse): string {
  const headers = Object.entries(res.headers)
    .filter(([name]) => name !== 'date')
    .sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify([res.statusCode, res.rawPayload.toString('base64'), headers]);
}

describe('CloudPRNT: every rejected credential gets the same answer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let app: FastifyInstance;
  let f: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    const restaurant = await seedPrintingRestaurant(migrator, 'Ausweis');
    // Der aelteste Drucker bekommt die Auftraege; der zweite ist ein anderer Drucker desselben Restaurants.
    const printer = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const otherPrinter = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date(PRINTER_ADDED.getTime() + 60_000),
    });
    const revokedPrinter = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-08-01T08:00:00.000Z'),
      revokedAt: REVOKED_AT,
    });
    const tabletToken = freshToken();
    const tabletId = await seedDevice(migrator, restaurant.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(tabletToken),
    });
    const session = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: {
        id: restaurant.tenantId,
        name: 'Test-Pizzeria (erfunden)',
        timezone: 'Europe/Berlin',
      },
      now: T0,
    });
    f = {
      restaurant,
      printer,
      otherPrinter,
      revokedPrinter,
      tablet: { deviceId: tabletId, token: tabletToken },
      cookie: session.cookie,
    };
    // Grosszuegige Drosseln: hier geht es um die Antwort, nicht um die Bremse.
    app = buildApp({
      deps: movableClock(T0).deps,
      cloudPrntIpThrottle: { limit: 10_000, windowMs: 60_000, maxKeys: 100 },
      cloudPrntRejectedThrottle: { limit: 10_000, windowMs: 60_000, maxKeys: 100 },
      cloudPrntRejectedPairThrottle: { limit: 10_000, windowMs: 60_000, maxKeys: 100 },
    });
    await placePrintedOrder(restaurant, 'takeaway', T0);
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('the valid credential is accepted (control)', async () => {
    const res = await testPrinter(app, f.printer).poll();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(
      await offerOfOnlyJob(reader, f.restaurant.tenantId, STAR_MEDIA_TYPE),
    );
  });

  for (const method of METHODS) {
    it(`${method}: answers 401 alike to every rejected credential and changes no job`, async () => {
      const before = await printJobStates(reader, f.restaurant.tenantId);
      const answers: string[] = [];
      for (const [label, header] of rejectedHeaders(f)) {
        const res = await request(app, method, header === null ? {} : { authorization: header });
        expect(res.statusCode, label).toBe(401);
        expectRejected(res);
        answers.push(fingerprint(res));
      }
      // Keine Ablehnung unterscheidet sich von einer anderen, auch nicht im Byte.
      expect(new Set(answers).size).toBe(1);
      expect(await printJobStates(reader, f.restaurant.tenantId)).toEqual(before);
    });

    it(`${method}: a session cookie does not replace the printer credential`, async () => {
      const res = await request(app, method, { cookie: f.cookie });
      expectRejected(res);
    });
  }

  it('the other printer of the restaurant with its own key is accepted, but gets no job of the first', async () => {
    const res = await testPrinter(app, f.otherPrinter).poll();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ jobReady: false, mediaTypes: [STAR_MEDIA_TYPE] });
  });

  it('never echoes the device id or key in a rejection', async () => {
    const res = await request(app, 'GET', {
      authorization: basicAuthorization(f.printer.deviceId, `${f.printer.token}x`),
    });
    expectRejected(res);
    expect(res.body).not.toContain(f.printer.deviceId);
    expect(res.body).not.toContain(f.printer.token);
    expect(JSON.stringify(res.headers)).not.toContain(f.printer.token);
  });
});
