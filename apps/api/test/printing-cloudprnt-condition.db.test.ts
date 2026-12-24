import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  offerOfOnlyJob,
  placePrintedOrder,
  printerHealthOf,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  CLOUDPRNT_URL,
  STAR_MEDIA_TYPE,
  basicAuthorization,
  testPrinter,
  type TestPrinter,
} from './helpers/test-printer.js';
import { searchableFor } from './helpers/control-values.js';

// Die Abfrage eines Druckers (POST) merkt sich Lebenszeichen und gemeldeten Zustand (ADR 0058, Migration 0051): Der
// Adapter liest `statusCode` aus dem Body, die Route schreibt ihn in derselben Tenant-Transaktion, in der sie nach
// wartenden Auftraegen fragt. Ein Body ohne lesbaren Zustand, auch kaputtes JSON, aendert an der Antwort nichts — der
// Drucker geraet nie in eine Fehlerschleife; gelesen wird der Body erst nach dem Ausweis. Scheitert das Schreiben, wird
// das geloggt und gemeldet, die Abfrage antwortet trotzdem. Meldet der Drucker etwas, das sich nicht lesen laesst, steht
// das als Zeile nur mit Kennungen im Log, eine je Fenster. Weder der Statuscode noch der daraus gelesene Zustand noch
// sonst etwas aus dem Body steht im Log (Regel 8), auch nicht bei kaputtem, zu grossem oder falsch ausgezeichnetem Body.
// Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
// Erkennbar erfundener Kontrollwert in einem weiteren Feld des Geraets; er darf in keiner Logzeile stehen.
const CONTROL = 'Kontrollwert-Drucker-23125-erfunden';

// Was ein Star-Drucker bei Papiermangel schickt, mit erfundener MAC und dem Kontrollwert.
const PRINTER_FIELDS = {
  status: '23 86 00 00 00 00 00 00 00',
  printerMAC: '02:00:00:00:00:01',
  clientAction: CONTROL,
  statusCode: '410%20Out%20of%20paper',
};
const PRINTER_JSON = JSON.stringify(PRINTER_FIELDS);
// Abgeschnitten: kein gueltiges JSON, traegt aber Statuscode und Kontrollwert.
const BROKEN_JSON = PRINTER_JSON.slice(0, -3);
// Ueber der Grenze der Route (4 KiB), mit denselben Feldern.
const OVERSIZED_JSON = JSON.stringify({ ...PRINTER_FIELDS, padding: 'x'.repeat(5_000) });

// Was nur aus dem Body kommen kann; nichts davon darf in einer Logzeile stehen, weder als Wert noch als Feldname. Dazu
// der Zustand, den der Server aus dem Statuscode liest: Er gehoert in die Datenbank, nicht ins Log.
const BODY_TRACES = [
  CONTROL,
  'paper_out',
  'Out of paper',
  'Out%20of%20paper',
  'Out%20',
  '23 86 00',
  '02:00:00:00:00:01',
  'printerMAC',
  'clientAction',
  'padding',
  'xxxxxxxx',
];

const LogLineSchema = z.record(z.string(), z.unknown());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'trace',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

// Alle Felder einer Logzeile, auch verschachtelt, als Paare aus Name und Wert.
function fieldsOf(value: unknown, name = ''): Array<readonly [string, unknown]> {
  if (Array.isArray(value)) return value.flatMap((item) => fieldsOf(item, name));
  const record = LogLineSchema.safeParse(value);
  if (!record.success) return [[name, value]];
  return Object.entries(record.data).flatMap(([key, inner]) => [
    [key, inner] as const,
    ...fieldsOf(inner, key),
  ]);
}

// Jede Zeile ist JSON. Ohne Zeitstempel und Antwortdauer (sie koennen zufaellig `410` enthalten) traegt kein Wert die
// Zahl `410` aus dem Statuscode des Druckers; Kennungen sind UUIDs und koennen sie zufaellig enthalten, deshalb ist nur
// bei einer UUID die Zahl erlaubt — gegen die uebrigen Spuren des Bodys wird auch sie geprueft. Jedes Feld `statusCode`
// ist der HTTP-Status der Antwort als Zahl, nie der Text des Druckers.
function expectCleanLog(lines: readonly string[], responseStatus: number): void {
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const parsed = LogLineSchema.parse(JSON.parse(line));
    const { time: _time, responseTime: _responseTime, ...rest } = parsed;
    for (const [key, value] of fieldsOf(rest)) {
      for (const trace of BODY_TRACES) expect(key).not.toContain(trace);
      if (key === 'statusCode') expect(value).toBe(responseStatus);
      if (typeof value === 'object' && value !== null) continue;
      const text = String(value);
      for (const trace of BODY_TRACES) expect(text).not.toContain(trace);
      if (typeof value === 'string' && UUID.test(text)) continue;
      expect(searchableFor(text, '410')).not.toContain('410');
    }
  }
}

// Felder, die jede Zeile von pino und Fastify traegt; alles andere hat die Route selbst geschrieben.
const STANDARD_FIELDS = new Set(['level', 'time', 'pid', 'hostname', 'reqId', 'msg']);

function eventLines(lines: readonly string[], event: string): Array<Record<string, unknown>> {
  return lines
    .map((line) => LogLineSchema.parse(JSON.parse(line)))
    .filter((line) => line['event'] === event);
}

function ownFields(line: Record<string, unknown>): string[] {
  return Object.keys(line)
    .filter((key) => !STANDARD_FIELDS.has(key))
    .sort();
}

describe('CloudPRNT poll records the condition of the printer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  interface Setup {
    readonly restaurant: PrintingRestaurant;
    readonly credentials: PrinterCredentials;
    readonly clock: MovableClock;
    readonly app: FastifyInstance;
    readonly printer: TestPrinter;
  }

  async function setup(label: string, lines?: string[], reports?: ErrorReport[]): Promise<Setup> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const clock = movableClock(T0);
    const app = buildApp({
      deps: clock.deps,
      ...(lines === undefined ? {} : { log: collectingLog(lines) }),
      ...(reports === undefined
        ? {}
        : {
            errorReporter: () => ({ report: (report: ErrorReport) => void reports.push(report) }),
          }),
    });
    apps.push(app);
    return { restaurant, credentials, clock, app, printer: testPrinter(app, credentials) };
  }

  function rawPoll(
    s: Setup,
    body: { readonly payload: string; readonly contentType: string } | null,
  ) {
    return s.app.inject({
      method: 'POST',
      url: CLOUDPRNT_URL,
      headers: {
        authorization: basicAuthorization(s.credentials.deviceId, s.credentials.token),
        ...(body === null ? {} : { 'content-type': body.contentType }),
      },
      ...(body === null ? {} : { payload: body.payload }),
    });
  }

  it('a poll without a body answers as usual and records the sign of life', async () => {
    const s = await setup('Abfrage ohne Body');
    await placePrintedOrder(s.restaurant, 'takeaway', T0);

    const res = await rawPoll(s, null);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(
      await offerOfOnlyJob(reader, s.restaurant.tenantId, STAR_MEDIA_TYPE),
    );
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: null,
      printer_condition_at: null,
    });
  });

  it('a poll with JSON but no statusCode answers as usual and records the sign of life', async () => {
    const s = await setup('Abfrage ohne Statuscode');
    await placePrintedOrder(s.restaurant, 'takeaway', T0);

    const res = await s.printer.poll(null);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(
      await offerOfOnlyJob(reader, s.restaurant.tenantId, STAR_MEDIA_TYPE),
    );
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: null,
      printer_condition_at: null,
    });
  });

  it('a printer out of paper is recorded as paper_out, and as ok again once it reports so', async () => {
    const s = await setup('Papier leer');

    const res = await s.printer.poll('410%20Out%20of%20paper');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ jobReady: false, mediaTypes: [STAR_MEDIA_TYPE] });
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: T0.toISOString(),
    });

    s.clock.advance(3_000);
    await s.printer.poll('200%20OK');

    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: new Date(T0.getTime() + 3_000).toISOString(),
      printer_condition: 'ok',
      printer_condition_at: new Date(T0.getTime() + 3_000).toISOString(),
    });
  });

  it('the poll of a printer of A leaves the printer of B as it was', async () => {
    const a = await setup('Zwei Restaurants A');
    const b = await setup('Zwei Restaurants B');

    await a.printer.poll('420%20Cover%20Open');

    expect(await printerHealthOf(reader, a.restaurant.tenantId, a.credentials.deviceId)).toEqual(
      expect.objectContaining({ printer_condition: 'cover_open' }),
    );
    expect(await printerHealthOf(reader, b.restaurant.tenantId, b.credentials.deviceId)).toEqual({
      last_seen_at: null,
      printer_condition: null,
      printer_condition_at: null,
    });
  });

  it('a poll with broken JSON answers as usual and records only the sign of life', async () => {
    const s = await setup('Abfrage kaputtes JSON');
    await placePrintedOrder(s.restaurant, 'takeaway', T0);

    const res = await rawPoll(s, { contentType: 'application/json', payload: BROKEN_JSON });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(
      await offerOfOnlyJob(reader, s.restaurant.tenantId, STAR_MEDIA_TYPE),
    );
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: null,
      printer_condition_at: null,
    });
  });

  it('the body is read only after the printer has identified itself', async () => {
    const s = await setup('Abfrage kaputtes JSON ohne Ausweis');

    const res = await s.app.inject({
      method: 'POST',
      url: CLOUDPRNT_URL,
      headers: {
        authorization: basicAuthorization(s.credentials.deviceId, 'falscher-schluessel-erfunden'),
        'content-type': 'application/json',
      },
      payload: BROKEN_JSON,
    });

    expect(res.statusCode).toBe(401);
  });

  it('a body over the limit is refused and records nothing', async () => {
    const s = await setup('Abfrage zu gross');

    const res = await rawPoll(s, { contentType: 'application/json', payload: OVERSIZED_JSON });

    expect(res.statusCode).toBe(413);
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: null,
      printer_condition: null,
      printer_condition_at: null,
    });
  });

  it('a failing record of the poll does not fail the poll: logged and reported without its text', async () => {
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const s = await setup('Abfrage Schreiben scheitert', lines, reports);
    await placePrintedOrder(s.restaurant, 'takeaway', T0);
    const trigger = `cloudprnt_poll_fails_${s.credentials.deviceId.replace(/-/g, '')}`;
    // Ein echter Fehler der Datenbank beim Schreiben nur dieses Druckers; die Meldung traegt erfundene Personendaten.
    await migrator.query(`
      create function ${trigger}() returns trigger language plpgsql as $fn$
      begin
        raise exception 'Testkunde Abfrage (erfunden) +49 30 23125 129' using errcode = '55P03';
      end
      $fn$`);
    await migrator.query(`
      create trigger ${trigger} before update on devices for each row
        when (old.id = '${s.credentials.deviceId}') execute function ${trigger}()`);
    try {
      const res = await s.printer.poll('410%20Out%20of%20paper');

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(
        await offerOfOnlyJob(reader, s.restaurant.tenantId, STAR_MEDIA_TYPE),
      );
    } finally {
      await migrator.query(`drop trigger ${trigger} on devices`);
      await migrator.query(`drop function ${trigger}()`);
    }
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual({
      last_seen_at: null,
      printer_condition: null,
      printer_condition_at: null,
    });
    expect(reports).toEqual([
      {
        report_id: expect.any(String),
        source: 'server',
        kind: 'server.unexpected',
        error_type: expect.any(String),
        error_code: '55P03',
        route: '/api/cloudprnt',
        version: 'dev',
        at: T0.toISOString(),
        tenant_id: s.restaurant.tenantId,
        module: 'printing',
      },
    ]);
    const logged = lines.join('\n');
    expect(logged).toContain('cloudprnt.poll_record_failed');
    expect(logged).not.toContain('Testkunde');
    expect(searchableFor(logged, '23125')).not.toContain('23125');
    expectCleanLog(lines, 200);
  });

  it.each([
    ['broken JSON', BROKEN_JSON],
    ['a statusCode without a number', JSON.stringify({ ...PRINTER_FIELDS, statusCode: CONTROL })],
    ['a body that is no object', JSON.stringify([PRINTER_FIELDS])],
  ])(
    'an unreadable status (%s) is logged with ids only, once per window',
    async (_label, payload) => {
      const lines: string[] = [];
      const s = await setup('Abfrage Status unlesbar', lines);
      const unreadable = { contentType: 'application/json', payload };

      expect((await rawPoll(s, unreadable)).statusCode).toBe(200);
      s.clock.advance(3_000);
      expect((await rawPoll(s, unreadable)).statusCode).toBe(200);

      const logged = eventLines(lines, 'cloudprnt.poll_status_unreadable');
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({
        level: 40,
        tenant_id: s.restaurant.tenantId,
        device_id: s.credentials.deviceId,
      });
      expect(ownFields(logged[0] ?? {})).toEqual(['device_id', 'event', 'tenant_id']);

      s.clock.advance(60_000);
      await rawPoll(s, unreadable);
      expect(eventLines(lines, 'cloudprnt.poll_status_unreadable')).toHaveLength(2);
      expectCleanLog(lines, 200);
    },
  );

  it('a poll without a body or without a statusCode is not logged as unreadable', async () => {
    const lines: string[] = [];
    const s = await setup('Abfrage ohne Status Log', lines);

    await rawPoll(s, null);
    await s.printer.poll(null);
    await s.printer.poll('200%20OK');

    expect(eventLines(lines, 'cloudprnt.poll_status_unreadable')).toEqual([]);
  });

  it('a failing record is logged once per window, but reported every time', async () => {
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const s = await setup('Abfrage Schreiben scheitert oft', lines, reports);
    const trigger = `cloudprnt_poll_fails_${s.credentials.deviceId.replace(/-/g, '')}`;
    await migrator.query(`
      create function ${trigger}() returns trigger language plpgsql as $fn$
      begin
        raise exception 'Testkunde Abfrage (erfunden) +49 30 23125 130' using errcode = '55P03';
      end
      $fn$`);
    await migrator.query(`
      create trigger ${trigger} before update on devices for each row
        when (old.id = '${s.credentials.deviceId}') execute function ${trigger}()`);
    try {
      expect((await s.printer.poll()).statusCode).toBe(200);
      s.clock.advance(3_000);
      expect((await s.printer.poll()).statusCode).toBe(200);
      s.clock.advance(3_000);
      expect((await s.printer.poll()).statusCode).toBe(200);
      expect(eventLines(lines, 'cloudprnt.poll_record_failed')).toHaveLength(1);

      s.clock.advance(60_000);
      expect((await s.printer.poll()).statusCode).toBe(200);
    } finally {
      await migrator.query(`drop trigger ${trigger} on devices`);
      await migrator.query(`drop function ${trigger}()`);
    }
    expect(eventLines(lines, 'cloudprnt.poll_record_failed')).toHaveLength(2);
    expect(reports.map((report) => [report.kind, report.error_code])).toEqual([
      ['server.unexpected', '55P03'],
      ['server.unexpected', '55P03'],
      ['server.unexpected', '55P03'],
      ['server.unexpected', '55P03'],
    ]);
  });

  it('records the condition, but logs neither the status code nor anything else from the body', async () => {
    const lines: string[] = [];
    const s = await setup('Abfrage Log', lines);

    const res = await rawPoll(s, { contentType: 'application/json', payload: PRINTER_JSON });

    expect(res.statusCode).toBe(200);
    expect(await printerHealthOf(reader, s.restaurant.tenantId, s.credentials.deviceId)).toEqual(
      expect.objectContaining({ printer_condition: 'paper_out' }),
    );
    expectCleanLog(lines, 200);
  });

  it('logs nothing from a body with broken JSON', async () => {
    const lines: string[] = [];
    const s = await setup('Abfrage Log kaputt', lines);

    const res = await rawPoll(s, { contentType: 'application/json', payload: BROKEN_JSON });

    expect(res.statusCode).toBe(200);
    expectCleanLog(lines, 200);
  });

  it('logs nothing from a body sent as text/plain', async () => {
    const lines: string[] = [];
    const s = await setup('Abfrage Log Text', lines);

    await rawPoll(s, { contentType: 'text/plain', payload: PRINTER_JSON });
    await rawPoll(s, { contentType: 'text/plain', payload: BROKEN_JSON });

    expectCleanLog(lines, 200);
  });

  it('logs nothing from a body over the limit', async () => {
    const lines: string[] = [];
    const s = await setup('Abfrage Log zu gross', lines);

    const res = await rawPoll(s, { contentType: 'application/json', payload: OVERSIZED_JSON });

    // Abgelehnt wird wie bisher; die Antwort traegt dann diesen Status, gepruefte Zeilen sonst dasselbe.
    expect(res.statusCode).toBe(413);
    expectCleanLog(lines, 413);
  });
});
