// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientErrorReportBatchSchema } from '@fluvo/schemas';
import { z } from '@fluvo/schemas/zod';
import { readParsed, timedRequest } from '../api/http';
import { createTransportSignal, type TransportEvent } from '../connectivity/transport-signal';
import {
  createClientErrorReporter,
  installClientErrorReporter,
  type ClientErrorReporter,
} from './client-error-report';

// Anbindung des Meldewegs (ADR 0060 Abschnitt 4) an die Stellen der Tablet-App, an denen Unerwartetes
// auffällt: ein 200-Körper, der nicht zum Schema passt, ein werfender Leser einer Antwort und ein werfender
// Zuhörer des Transport-Signals. Erwartbares (Fehlerantworten, kein Netz) wird nicht gemeldet. Die Meldung
// selbst läuft am Transport-Signal vorbei, sonst könnte ein werfender Zuhörer eine Schleife erzeugen.

const CONTROL = 'Kontrollwert-Erika-Mustermann-030-23125-999';
const ORDER_ID = '6f1c2a54-0d3b-4c8e-9a71-3b5e2f8d4c10';

const failingParser = z.never();
const anyBody = z.unknown();

function responseAt(url: string, body: string, status = 200): Response {
  const res = new Response(body, { status, headers: { 'content-type': 'application/json' } });
  // Eine selbst gebaute Response hat keine Adresse; fetch setzt sie auf die absolute Adresse der Anfrage.
  Object.defineProperty(res, 'url', { value: url });
  return res;
}

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.restoreAllMocks();
});

describe('readParsed meldet einen Schema-Bruch', () => {
  it('meldet einen 200-Körper mit unerwarteter Form mit dem Routen-Muster der Adresse', async () => {
    const res = responseAt(`http://localhost:5173/api/orders/${ORDER_ID}?q=${CONTROL}`, '{"x":1}');

    expect(await readParsed(res, failingParser)).toBeUndefined();

    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/orders/:id' }),
    );
  });

  it('meldet einen 200-Körper mit kaputtem JSON', async () => {
    const res = responseAt('http://localhost:5173/api/menu', `{"x": ${CONTROL}`);

    expect(await readParsed(res, anyBody)).toBeUndefined();

    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/menu' }),
    );
  });

  it('meldet nichts, wenn der Körper passt', async () => {
    const res = responseAt('http://localhost:5173/api/menu', '{"x":1}');

    expect(await readParsed(res, anyBody)).toEqual({ x: 1 });

    expect(report).not.toHaveBeenCalled();
  });

  it('meldet nichts, wenn nur ein unbekanntes Feld überlesen wird, und reicht es nicht weiter', async () => {
    const res = responseAt('http://localhost:5173/api/menu', `{"x":1,"added":"${CONTROL}"}`);

    expect(await readParsed(res, z.object({ x: z.number() }).strict())).toEqual({ x: 1 });

    expect(report).not.toHaveBeenCalled();
  });

  it('meldet weiter einen Körper, dem neben einem unbekannten Feld ein Pflichtfeld fehlt', async () => {
    const res = responseAt('http://localhost:5173/api/menu', '{"added":1}');

    expect(await readParsed(res, z.object({ x: z.number() }).strict())).toBeUndefined();

    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      'client.schema_mismatch',
      expect.objectContaining({ route: '/api/menu' }),
    );
  });

  it('meldet nichts bei einer Antwort, die nicht 200 ist', async () => {
    const res = responseAt('http://localhost:5173/api/orders', `{"x": ${CONTROL}`, 409);

    expect(await readParsed(res, failingParser)).toBeUndefined();

    expect(report).not.toHaveBeenCalled();
  });
});

describe('timedRequest meldet einen werfenden Leser', () => {
  it('meldet `client.unexpected`, wenn der Leser einer Antwort wirft', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));

    const result = await timedRequest(fetchImpl, '/api/orders', {}, 60_000, () => {
      throw new TypeError(CONTROL);
    });

    expect(result).toEqual({ status: 'error' });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toBe('client.unexpected');
  });

  it('meldet nichts, wenn fetch ohne Netz ablehnt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('offline');
    });

    const result = await timedRequest(fetchImpl, '/api/orders', {}, 60_000, () => 'gelesen');

    expect(result).toEqual({ status: 'network' });
    expect(report).not.toHaveBeenCalled();
  });
});

describe('Transport-Signal meldet einen werfenden Zuhörer', () => {
  it('meldet `client.transport_listener` und benachrichtigt die übrigen Zuhörer weiter', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const signal = createTransportSignal();
    const events: TransportEvent[] = [];
    signal.subscribe(() => {
      throw new Error(CONTROL);
    });
    signal.subscribe((event) => events.push(event));

    signal.report('answered');

    expect(events).toEqual(['answered']);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toBe('client.transport_listener');
  });

  it('das Melden selbst erzeugt kein Transport-Ereignis (kein Kreislauf)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const scheduled: (() => void)[] = [];
    let clock = 1_000_000;
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const reporter = createClientErrorReporter({
      fetchImpl,
      version: '2026.11.16-test',
      now: () => clock,
      schedule: (callback) => {
        scheduled.push(callback);
      },
      isOnline: () => true,
      limits: { aggregateMs: 1_000 },
    });
    installClientErrorReporter(reporter);

    const signal = createTransportSignal();
    const events: TransportEvent[] = [];
    const throwing = vi.fn(() => {
      throw new Error(CONTROL);
    });
    signal.subscribe(throwing);
    signal.subscribe((event) => events.push(event));

    signal.report('answered');
    clock += 1_000;
    for (const callback of scheduled.splice(0)) callback();
    await reporter.flush();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = fetchImpl.mock.calls[0]?.[1]?.body;
    const batch = ClientErrorReportBatchSchema.parse(
      JSON.parse(typeof body === 'string' ? body : ''),
    );
    expect(batch.reports.map((entry) => entry.kind)).toEqual(['client.transport_listener']);
    expect(events).toEqual(['answered']);
    expect(throwing).toHaveBeenCalledTimes(1);
  });
});
