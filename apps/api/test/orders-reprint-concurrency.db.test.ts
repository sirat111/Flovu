// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen die gehaltene Transaktion des
// Tests und die Anfrage der Route wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { requestReprint } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { raceSameKey } from './helpers/key-race.js';
import {
  deps,
  printedOrder,
  reprintBody,
  reprintedEventsOf,
  seedReprintRestaurant,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Derselbe Idempotenz-Schluessel im selben Augenblick in zwei Nachdruck-Anfragen: Beide finden ihn frei, die spaetere
// trifft beim Schreiben des Ereignisses auf die fruehere. Die Route meldet das als wiederholbaren Konflikt (409
// `request_in_progress` mit `Retry-After`), nie als Serverfehler, ohne Fehler-Log und ohne Meldung auf den Meldeweg.
// Die Wiederholung bekommt danach die Antwort des ersten Tipps. Die erste Anfrage laeuft als Kern-Befehl in einer
// Transaktion, die der Test offen haelt; die Reihenfolge erzwingt `raceSameKey` ohne feste Wartezeit. Erfundene
// Testdaten.

const REQUESTED = { ok: true, requested: true };
// pino schreibt `error` als Stufe 50 und `fatal` als 60.
const ERROR_LEVEL = 50;

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

function levelOf(line: string): number {
  const parsed: unknown = JSON.parse(line);
  if (typeof parsed !== 'object' || parsed === null) return 0;
  const level: unknown = Reflect.get(parsed, 'level');
  return typeof level === 'number' ? level : 0;
}

describe('POST /api/orders/:id/reprint with the same key in two requests at once', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let app: ReturnType<typeof buildApp>;
  const lines: string[] = [];
  const reports: ErrorReport[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    app = buildApp({
      deps,
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report: ErrorReport) => void reports.push(report) }),
    });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function postReprint(
    f: ReprintRestaurant,
    orderId: string,
    payload: Record<string, unknown>,
  ): Promise<LightMyRequestResponse> {
    return app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/reprint`,
      headers: { cookie: f.session.cookie },
      payload,
    });
  }

  it('the later request is 409 request_in_progress with Retry-After, its repeat gets 200; one event, no error log, no report', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'takeaway');
    const payload = reprintBody('single');
    const key = String(payload['idempotency_key']);
    const linesBefore = lines.length;
    const reportsBefore = reports.length;

    const { first, response } = await raceSameKey(
      migrator,
      f.tenantId,
      (tx) =>
        requestReprint(
          tx,
          { order_id: orderId, actor: f.session.actor, copy_label: 'single', idempotency_key: key },
          deps,
        ),
      () => postReprint(f, orderId, payload),
    );

    expect(first).toEqual({ ok: true, changed: true });
    expect(response.statusCode).toBe(409);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
    expect(await reprintedEventsOf(reader, f.tenantId, orderId)).toHaveLength(1);

    const repeat = await postReprint(f, orderId, payload);

    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toEqual(REQUESTED);
    const events = await reprintedEventsOf(reader, f.tenantId, orderId);
    expect(events.map((event) => event.idempotency_key)).toEqual([key]);
    const newLines = lines.slice(linesBefore);
    expect(newLines.filter((line) => levelOf(line) >= ERROR_LEVEL)).toEqual([]);
    expect(reports.slice(reportsBefore)).toEqual([]);
  });
});
