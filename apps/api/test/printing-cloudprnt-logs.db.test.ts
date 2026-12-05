import { closeQuietly, connectMigrator, freshToken, type DbClient } from '@fluvo/db/testing';
import { encodeStarPrnt, starCloudPrnt, type PrintProvider } from '@fluvo/module-printing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  orderInput,
  placeOrder,
  placePrintedOrder,
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  setRestaurantContact,
  type PrinterCredentials,
} from './helpers/printing-fixture.js';
import {
  CLOUDPRNT_URL,
  OK_CODE,
  PRINTER_MAC,
  PRINTER_UID,
  basicAuthorization,
  testPrinter,
} from './helpers/test-printer.js';

// Regel 8 an der CloudPRNT-Route (ADR 0058): Der Drucker schickt bei GET und DELETE `uid`, `mac`, `type` und `code` in
// der Query, ein falsch eingestelltes Geraet womoeglich auch Zugangsdaten. Keine Logzeile und keine Antwort traegt
// Schluessel, Basic-Ausweis, `Authorization`, Query-String, MAC oder `uid`, und keine Logzeile Name, Rufnummer, Adresse
// oder Bon-Inhalt — auch nicht bei kaputtem JSON, 401, 404, 415, 429, einem nicht druckbaren Auftrag, einem Fehlercode
// des Druckers oder einem Serverfehler. Geloggt werden Routenmuster, Status, Ereignisnamen und IDs.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const LONG_AGO = new Date('2026-01-01T08:00:00.000Z');
const RESTAURANT_PHONE = '030 23125 303';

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

// Die erste Logzeile mit diesem Ereignis, als Objekt gelesen.
function eventLine(lines: readonly string[], event: string): Record<string, unknown> | undefined {
  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed === 'object' && parsed !== null && Reflect.get(parsed, 'event') === event) {
      return Object.fromEntries(Object.entries(parsed));
    }
  }
  return undefined;
}

// Zeitstempel und Antwortdauer sind beliebige Ziffernfolgen; sie werden vor der Suche entfernt.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
    .join('\n');
}

// Was nie in einer Logzeile oder Antwort stehen darf, die den Ausweis oder das Geraet betrifft.
function credentialTraces(credentials: PrinterCredentials): readonly string[] {
  const basic = basicAuthorization(credentials.deviceId, credentials.token);
  return [
    credentials.token,
    encodeURIComponent(credentials.token),
    basic,
    basic.slice('Basic '.length),
    'authorization',
    'Authorization',
    PRINTER_MAC,
    encodeURIComponent(PRINTER_MAC),
    'printerMAC',
    PRINTER_UID,
    'uid=',
    'mac=',
    'token=',
    'code=',
    'type=',
    OK_CODE,
  ];
}

// Der Star-Adapter, dessen erstes Kodieren wirft; die Meldung trägt nichts Verbotenes.
function failingOnFirstEncode(): PrintProvider {
  let calls = 0;
  return {
    ...starCloudPrnt,
    encode(lines) {
      calls += 1;
      if (calls === 1) throw new Error('test: encoding failed');
      return encodeStarPrnt(lines);
    },
  };
}

describe('CloudPRNT logs and answers carry no credential, device address or receipt content', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('through a whole working day of the printer, including every error answer', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Log');
    await setRestaurantContact(restaurant.tenantId, RESTAURANT_PHONE);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    // Ein geänderter Bon, dessen Kodieren scheitert (nicht druckbar), vor einer Lieferung mit zwei Exemplaren.
    const broken = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), T0);
    await seedPrintJob(migrator, restaurant.tenantId, {
      orderId: broken,
      deviceId: credentials.deviceId,
      copyLabel: 'single',
      bonType: 'changed',
      status: 'queued',
      createdAt: LONG_AGO,
    });
    await placePrintedOrder(restaurant, 'delivery', T0);

    const lines: string[] = [];
    const app: FastifyInstance = buildApp({
      deps: movableClock(T0).deps,
      printProvider: failingOnFirstEncode(),
      log: collectingLog(lines),
      cloudPrntRejectedThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100 },
    });
    const responses: LightMyRequestResponse[] = [];
    const statuses: number[] = [];
    const record = (res: LightMyRequestResponse): LightMyRequestResponse => {
      responses.push(res);
      statuses.push(res.statusCode);
      return res;
    };
    // Ein Geraet, das zusaetzlich seine Zugangsdaten in die URL setzt.
    const printer = testPrinter(app, credentials, {
      extraQuery: { token: encodeURIComponent(credentials.token) },
    });
    // Von einer anderen Adresse als der Drucker: Dort ist seine ID nicht bekannt, die Sperre greift (Adresse aus dem
    // Dokumentationsbereich).
    const guesser = testPrinter(
      app,
      { deviceId: credentials.deviceId, token: freshToken() },
      {
        extraQuery: { token: encodeURIComponent(credentials.token) },
        remoteAddress: '203.0.113.21',
      },
    );
    try {
      record(await printer.poll());
      record(
        await app.inject({
          method: 'POST',
          url: `${CLOUDPRNT_URL}?uid=${PRINTER_UID}&mac=${encodeURIComponent(PRINTER_MAC)}`,
          headers: {
            authorization: basicAuthorization(credentials.deviceId, credentials.token),
            'content-type': 'application/json',
          },
          payload: `{"printerMAC":"${PRINTER_MAC}","statusCode":"${OK_CODE}"`,
        }),
      );
      record(await printer.fetchJob('text/plain'));
      record(await printer.fetchJob()); // Geänderter Bon: Kodieren scheitert → 404
      record(await printer.fetchJob()); // Station
      record(await printer.fetchJob()); // Station noch einmal, unbestaetigt
      record(await printer.confirm('510%20Printer%20error'));
      record(await printer.fetchJob()); // Fahrer/Kunde
      record(await printer.confirm(OK_CODE));
      record(await guesser.poll());
      record(await guesser.fetchJob());
    } finally {
      await app.close();
    }

    expect(statuses).toEqual([200, 200, 415, 404, 200, 200, 200, 200, 200, 401, 429]);
    const log = withoutTime(lines);
    expect(log).toContain('/api/cloudprnt');
    // Was im Betrieb auffallen muss, steht mit Ereignis, Stufe und IDs im Log: nicht druckbar und fehlgeschlagen
    // als Fehler (pino: 50), erneut ausgeliefert und fremder Medientyp als Warnung (40).
    const ids = {
      device_id: credentials.deviceId,
      tenant_id: restaurant.tenantId,
    };
    expect(eventLine(lines, 'cloudprnt.job_unprintable')).toMatchObject({
      level: 50,
      ...ids,
      reason: 'render_failed',
    });
    expect(eventLine(lines, 'cloudprnt.job_failed')).toMatchObject({ level: 50, ...ids });
    expect(eventLine(lines, 'cloudprnt.job_refetched')).toMatchObject({ level: 40, ...ids });
    expect(eventLine(lines, 'cloudprnt.media_type_rejected')).toMatchObject({ level: 40, ...ids });
    for (const event of [
      'cloudprnt.job_unprintable',
      'cloudprnt.job_failed',
      'cloudprnt.job_refetched',
    ]) {
      expect(eventLine(lines, event)?.['job_id'], event).toEqual(expect.any(String));
    }
    for (const status of [200, 401, 404, 415, 429]) {
      expect(log).toContain(`"statusCode":${status}`);
    }
    for (const forbidden of [
      ...credentialTraces(credentials),
      'Basic ',
      'Testkunde Druck (erfunden)',
      '+49 30 23125 128',
      RESTAURANT_PHONE,
      'Probeweg',
      'Test-Pizzeria Druck',
      'GESAMT',
      'LIEFERUNG',
      'Tel.',
      'Exemplar',
    ]) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
    // Antworten: die Bons tragen Kundendaten (das ist ihr Zweck), aber nie Ausweis, MAC oder Query.
    for (const res of responses) {
      const text = res.rawPayload.toString('latin1');
      const headers = JSON.stringify(res.headers);
      for (const forbidden of credentialTraces(credentials)) {
        expect(text, `Antwort enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
        expect(headers, `Antwort-Header enthaelt Verbotenes: ${forbidden}`).not.toContain(
          forbidden,
        );
      }
    }
  });

  it('on a server error, neither the log nor the answer carries the credential or the device address', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Log Absturz');
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    // Eine Uhr, die mit Ausweis und MAC in der Meldung wirft: Sie trifft schon die erste Stufe (Drossel je Quelle),
    // noch vor Ausweis und Datenbank, und erzwingt so einen 500er in der Route.
    const crash = `absturz mit ${credentials.token} und ${PRINTER_MAC}`;
    const lines: string[] = [];
    const app = buildApp({
      deps: {
        now: (): Date => {
          throw new Error(crash);
        },
        newId: () => credentials.deviceId,
        randomBytes: (size: number) => Buffer.alloc(size),
      },
      log: collectingLog(lines),
    });
    const printer = testPrinter(app, credentials, {
      extraQuery: { token: encodeURIComponent(credentials.token) },
    });
    const responses: LightMyRequestResponse[] = [];
    try {
      responses.push(
        await printer.poll(),
        await printer.fetchJob(),
        await printer.confirm(OK_CODE),
      );
    } finally {
      await app.close();
    }

    expect(responses.map((res) => res.statusCode)).toEqual([500, 500, 500]);
    const log = withoutTime(lines);
    expect(log).toContain('"statusCode":500');
    for (const forbidden of [...credentialTraces(credentials), crash, 'absturz']) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
    for (const res of responses) {
      expect(res.json()).toEqual({ error: 'internal_error' });
      for (const forbidden of [...credentialTraces(credentials), 'absturz']) {
        expect(res.body).not.toContain(forbidden);
        expect(JSON.stringify(res.headers)).not.toContain(forbidden);
      }
    }
  });
});
