import type { FastifyBaseLogger } from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  PROBE_EVENT,
  appLogLines,
  atLevel,
  keyCount,
  parseLine,
  phoneForms,
  probeLine,
  valueAt,
  withoutClock,
} from './helpers/log-capture.js';

// Regel 8: Fehlermeldungen tragen oft Eingabewerte (pg nennt Schluessel und Werte). Ein Fehler wird deshalb
// in jeder Tiefe und unter jedem Schluessel nur mit Typ, Code und `message: '[redacted]'` geschrieben. Fehlt
// der Meldungstext oder ist er die Meldung des Fehlers, steht ein fester Text da, auch an den Stellen, an
// denen Fastify selbst loggt. Ein eigener fester Text der App bleibt.

const REDACTED = '[redacted]';
// Was von einem Fehler ins Log darf; `stack` traegt nur Programmstellen.
const ERROR_KEYS = ['type', 'code', 'message', 'stack'];

// Erfundene, erkennbar unechte Werte.
const PHONE = '+49 30 23125 421';
const STATUS_PHONE = '+49 30 23125 422';
const QUERY_DIGITS = '493023125423';
const CODE_PHONE = '+49 30 23125 431';
const FRAME_PHONE = '+49 30 23125 432';
const QUERY_PHONE = '+49 30 23125 433';
// Rufnummern mit Trennzeichen statt Leerzeichen; sie passen in das Muster eines kurzen Codes.
const SEPARATED_CODE_PHONE = '030-23125-123';
const DOTTED_CODE_PHONE = '030.23125.124';
// Teil der Meldung von `databaseFailure()`, an dem sich die Meldung im Klartext erkennen laesst.
const MESSAGE_TEXT = 'doppelter Schluessel';

class DatabaseFailure extends Error {}

// Nachbildung eines pg-Fehlers: Meldung und `detail` nennen den verletzten Wert.
function databaseFailure(): DatabaseFailure {
  return Object.assign(new DatabaseFailure(`doppelter Schluessel bei ${PHONE}`), {
    code: '23505',
    detail: `Key (contact_phone)=(${PHONE}) already exists.`,
    table: 'customers',
  });
}

function expectNoPhone(text: string, phone: string): void {
  const plain = withoutClock(text);
  for (const form of phoneForms(phone)) expect(plain).not.toContain(form);
  expect(plain).not.toContain('already exists');
}

function expectSerializedError(value: unknown): void {
  expect(value).toMatchObject({ type: 'DatabaseFailure', code: '23505', message: REDACTED });
  expect(value).not.toHaveProperty('detail');
  if (typeof value !== 'object' || value === null) return;
  for (const key of Object.keys(value)) expect(ERROR_KEYS).toContain(key);
}

async function logObject(payload: Record<string, unknown>): Promise<string> {
  const lines = await appLogLines((app) => {
    app.log.error({ event: PROBE_EVENT, ...payload }, 'probe error');
  });
  return probeLine(lines);
}

describe('apps/api logger writes an error only with type and code, wherever it sits', () => {
  it('under the key error', async () => {
    const line = await logObject({ error: databaseFailure() });

    expectNoPhone(line, PHONE);
    expectSerializedError(valueAt(parseLine(line), 'error'));
  });

  it('under ctx.err', async () => {
    const line = await logObject({ ctx: { err: databaseFailure() } });

    expectNoPhone(line, PHONE);
    expectSerializedError(valueAt(parseLine(line), 'ctx', 'err'));
  });

  it('inside a list', async () => {
    const line = await logObject({ failures: [databaseFailure(), databaseFailure()] });

    expectNoPhone(line, PHONE);
    const parsed = parseLine(line);
    expectSerializedError(valueAt(parsed, 'failures', 0));
    expectSerializedError(valueAt(parsed, 'failures', 1));
  });

  it('on level 4', async () => {
    const line = await logObject(atLevel(4, { failure: databaseFailure() }));

    expectNoPhone(line, PHONE);
    expectSerializedError(valueAt(parseLine(line), 'l1', 'l2', 'l3', 'failure'));
  });
});

describe('apps/api logger never uses the message of an error as the log message', () => {
  // Nur die eine Fehlerzeile des Aufrufs; ohne Anfrage schreibt Fastify keine weitere Zeile dieser Stufe.
  async function errorLine(
    write: (log: FastifyBaseLogger) => void,
  ): Promise<Record<string, unknown>> {
    const lines = await appLogLines((app) => {
      write(app.log);
    });
    const errorLines = lines.filter((line) => line.includes('"level":50'));
    expect(errorLines).toHaveLength(1);
    const [line = ''] = errorLines;
    expectNoPhone(line, PHONE);
    return parseLine(line);
  }

  function expectFixedMessage(parsed: Record<string, unknown>, err: Error): void {
    const msg = parsed['msg'];
    expect(typeof msg).toBe('string');
    expect(msg).not.toBe('');
    expect(msg).not.toBe(err.message);
    expectSerializedError(parsed['err']);
  }

  it('writes a fixed message for log.error(err)', async () => {
    const err = databaseFailure();
    expectFixedMessage(await errorLine((log) => log.error(err)), err);
  });

  it('writes a fixed message for log.error({ err })', async () => {
    const err = databaseFailure();
    expectFixedMessage(await errorLine((log) => log.error({ err })), err);
  });

  it('writes a fixed message when the text equals err.message', async () => {
    const err = databaseFailure();
    expectFixedMessage(await errorLine((log) => log.error({ err }, err.message)), err);
  });

  it('keeps a fixed text of the app beside an error object', async () => {
    const err = databaseFailure();
    const parsed = await errorLine((log) => log.error({ err }, 'order write failed'));

    expect(parsed['msg']).toBe('order write failed');
    expectSerializedError(parsed['err']);
  });

  it('keeps a fixed text of the app beside an error as first argument', async () => {
    const err = databaseFailure();
    const parsed = await errorLine((log) => log.error(err, 'order write failed'));

    expect(parsed['msg']).toBe('order write failed');
    expectSerializedError(parsed['err']);
  });
});

// Ein Fehler, dessen `statusCode` beim Lesen wirft, laesst die Fehlerbehandlung der App selbst scheitern; dann
// uebernimmt die eingebaute Fehlerbehandlung von Fastify und loggt den Fehler mit seiner Meldung als Text.
function failingStatusError(status: number | undefined): Error {
  const inner = new Error(`Status unlesbar bei ${STATUS_PHONE}`);
  if (status !== undefined) Object.assign(inner, { statusCode: status });
  const outer = new Error(`Absturz bei ${STATUS_PHONE}`);
  Object.defineProperty(outer, 'statusCode', {
    get(): never {
      throw inner;
    },
  });
  return outer;
}

function errorObjects(lines: readonly string[]): unknown[] {
  return lines.map((line) => parseLine(line)['err']).filter((err) => err !== undefined);
}

describe('apps/api logger keeps error messages out of lines Fastify writes itself', () => {
  it.each([
    ['500', undefined],
    ['4xx', 400],
  ] as const)(
    'writes no message of an error that reaches the framework error handler with %s',
    async (_label, status) => {
      const lines = await appLogLines(async (app) => {
        app.get('/api/log-probe/failing-status', async () => {
          throw failingStatusError(status);
        });
        await app.inject({ method: 'GET', url: '/api/log-probe/failing-status' });
      });

      expectNoPhone(lines.join('\n'), STATUS_PHONE);
      const errors = errorObjects(lines);
      expect(errors.length).toBeGreaterThan(0);
      for (const err of errors) expect(err).toMatchObject({ message: REDACTED });
    },
  );

  async function sentTwice(): Promise<string[]> {
    return appLogLines(async (app) => {
      app.get('/api/log-probe/twice', (_request, reply) => {
        void reply.send({ ok: true });
        void reply.send({ ok: true });
      });
      await app.inject({ method: 'GET', url: `/api/log-probe/twice?caller=${QUERY_DIGITS}` });
    });
  }

  // Fastify meldet die zweite Antwort mit einem Fehler, dessen Meldung die URL samt Query nennt, und ohne
  // eigenen Text; die Zeile bekaeme sonst diese Meldung als Text.
  it('writes a fixed message instead of the url for the already-sent error', async () => {
    const lines = await sentTwice();
    const alreadySent = lines.filter((line) => line.includes('FST_ERR_REP_ALREADY_SENT'));

    expect(alreadySent).toHaveLength(1);
    const [line = ''] = alreadySent;
    expect(withoutClock(line)).not.toContain(QUERY_DIGITS);
    expect(parseLine(line)['err']).toMatchObject({
      code: 'FST_ERR_REP_ALREADY_SENT',
      message: REDACTED,
    });
  });

  it('writes a fixed message for request.log.error(err) in a route', async () => {
    const err = databaseFailure();
    const lines = await appLogLines(async (app) => {
      app.get('/api/log-probe/request-error', async (request) => {
        request.log.error(err);
        return { ok: true };
      });
      await app.inject({ method: 'GET', url: '/api/log-probe/request-error' });
    });

    expectNoPhone(lines.join('\n'), PHONE);
    const errorLines = lines.filter((line) => line.includes('"level":50'));
    expect(errorLines).toHaveLength(1);
    const parsed = parseLine(errorLines[0] ?? '');
    expect(parsed['msg']).not.toBe(err.message);
    expectSerializedError(parsed['err']);
  });
});

describe('apps/api logger keeps the request fields of Fastify', () => {
  it('keeps reqId, req.method, req.route, res.statusCode and responseTime', async () => {
    const lines = await appLogLines(async (app) => {
      app.get('/api/log-probe/plain/:id', async () => ({ ok: true }));
      await app.inject({ method: 'GET', url: '/api/log-probe/plain/order-ref-path' });
    });
    const parsed = lines.map(parseLine);
    const incoming = parsed.find((line) => line['msg'] === 'incoming request');
    const completed = parsed.find((line) => line['msg'] === 'request completed');

    expect(incoming).toMatchObject({
      reqId: expect.any(String),
      req: { method: 'GET', route: '/api/log-probe/plain/:id' },
    });
    expect(completed).toMatchObject({
      reqId: expect.any(String),
      res: { statusCode: 200 },
      responseTime: expect.any(Number),
    });
    expect(lines.join('\n')).not.toContain('order-ref-path');
  });
});

// Die eine Zeile mit `event: PROBE_EVENT`, geschrieben mit dem App-Logger.
async function probeWith(write: (log: FastifyBaseLogger) => void): Promise<string> {
  const lines = await appLogLines((app) => {
    write(app.log);
  });
  return probeLine(lines);
}

function expectNoMessage(line: string): void {
  expect(line).not.toContain(MESSAGE_TEXT);
  expectNoPhone(line, PHONE);
}

describe('apps/api logger never writes the message of an error in plain text', () => {
  it('writes the message neither as msg field nor twice when it is passed as msg in the object', async () => {
    const err = databaseFailure();
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err, msg: err.message }));

    expectNoMessage(line);
    expect(line.match(/"msg":/g) ?? []).toHaveLength(1);
  });

  it.each(['error', 'cause'])(
    'writes no message when an error under %s is logged with its message as text',
    async (key) => {
      const err = databaseFailure();
      const line = await probeWith((log) =>
        log.warn({ event: PROBE_EVENT, [key]: err }, err.message),
      );

      expectNoMessage(line);
    },
  );

  it.each(['%s', 'failed: %s'])(
    'writes no message when it is passed as a format argument of %s',
    async (format) => {
      const err = databaseFailure();
      const line = await probeWith((log) =>
        log.error({ event: PROBE_EVENT, err }, format, err.message),
      );

      expectNoMessage(line);
    },
  );

  it('writes no code that is free text instead of a short identifier', async () => {
    const err = Object.assign(new Error('Absturz (erfunden)'), { code: `Kunde ${CODE_PHONE}` });
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe code'));

    expectNoPhone(line, CODE_PHONE);
  });

  it.each(['23505', 'FST_ERR_X', 'ECONNREFUSED'])('keeps the short code %s', async (code) => {
    const err = Object.assign(new Error('Absturz (erfunden)'), { code });
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe code'));

    expect(valueAt(parseLine(line), 'err', 'code')).toBe(code);
  });

  it.each([SEPARATED_CODE_PHONE, DOTTED_CODE_PHONE])(
    'writes no code that is a phone number with separators: %s',
    async (code) => {
      const err = Object.assign(new Error('Absturz (erfunden)'), { code });
      const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe code'));

      expect(withoutClock(line)).not.toContain(code);
      expect(withoutClock(line)).not.toContain(code.replace(/\D/g, ''));
      expect(valueAt(parseLine(line), 'err', 'code')).toBe(REDACTED);
    },
  );

  it.each(['23505', 'P0001', 'ECONNRESET', 'FST_ERR_X'])(
    'keeps the short code %s beside the check for separated digits',
    async (code) => {
      const err = Object.assign(new Error('Absturz (erfunden)'), { code });
      const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe code'));

      expect(valueAt(parseLine(line), 'err', 'code')).toBe(code);
    },
  );

  it('writes no rewritten stack line that carries a value', async () => {
    const err = new Error('Absturz (erfunden)');
    err.stack = [
      'Error: Absturz (erfunden)',
      `    at ${FRAME_PHONE}`,
      '    at handler (datei.ts:1:1)',
    ].join('\n');
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe stack'));

    expectNoPhone(line, FRAME_PHONE);
  });
});

// Nachbau von `DrizzleQueryError` aus drizzle-orm, in den @fluvo/db jeden Abfragefehler einwickelt
// (packages/db/src/database-error.ts). @fluvo/db exportiert die Klasse nicht, und apps/api haengt nicht selbst
// von drizzle-orm ab; der Logger sieht nur Klassenname, Meldung und `cause`, die hier dieselbe Form haben:
// die Meldung nennt SQL und Parameter, `cause` ist der pg-Fehler mit seinem SQLSTATE.
class DrizzleQueryError extends Error {
  readonly query: string;
  readonly params: unknown[];

  constructor(query: string, params: unknown[], cause: Error) {
    super(
      `Failed query: ${query}
params: ${params.map(String).join(',')}`,
      { cause },
    );
    this.query = query;
    this.params = params;
  }
}

function drizzleQueryError(cause: Error): Error {
  return new DrizzleQueryError(
    'insert into customers (phone_display) values ($1)',
    [QUERY_PHONE],
    cause,
  );
}

describe('apps/api logger keeps what makes an error useful', () => {
  it('writes the SQLSTATE of the cause of a DrizzleQueryError, without message, SQL or parameters', async () => {
    const cause = Object.assign(new Error(`duplicate key value ${QUERY_PHONE}`), {
      code: '23505',
      detail: `Key (phone_display)=(${QUERY_PHONE}) already exists.`,
    });
    const err = drizzleQueryError(cause);
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe drizzle'));

    const serialized = JSON.stringify(valueAt(parseLine(line), 'err'));
    expect(valueAt(parseLine(line), 'err', 'type')).toBe('DrizzleQueryError');
    expect(serialized).toContain('"23505"');
    expectNoPhone(line, QUERY_PHONE);
    for (const text of ['Failed query', 'insert into', 'duplicate key'])
      expect(line).not.toContain(text);
  });

  it('writes the code of the cause of a failed fetch', async () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED 203.0.113.9:443'), {
      code: 'ECONNREFUSED',
    });
    const err = new TypeError('fetch failed', { cause });
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe fetch'));

    expect(valueAt(parseLine(line), 'err', 'type')).toBe('TypeError');
    expect(JSON.stringify(valueAt(parseLine(line), 'err'))).toContain('"ECONNREFUSED"');
    expect(line).not.toContain('203.0.113.9');
  });

  it.each(['message', 'stack'])(
    'keeps type and code when only the getter of %s throws',
    async (key) => {
      const err = databaseFailure();
      Object.defineProperty(err, key, {
        get(): never {
          throw new Error(`unlesbar bei ${PHONE}`);
        },
      });
      const line = await probeWith((log) =>
        log.error({ event: PROBE_EVENT, err }, 'probe partial'),
      );

      expect(valueAt(parseLine(line), 'err')).toMatchObject({
        type: 'DatabaseFailure',
        code: '23505',
      });
      expectNoPhone(line, PHONE);
    },
  );

  it('keeps true and false beside field names that are redacted', async () => {
    const flags = { has_phone: true, missing_token: false };
    const line = await probeWith((log) =>
      log.info({ event: PROBE_EVENT, ...flags, ...atLevel(4, flags) }, 'probe flags'),
    );

    const parsed = parseLine(line);
    expect(parsed).toMatchObject(flags);
    expect(valueAt(parsed, 'l1', 'l2', 'l3')).toMatchObject(flags);
  });
});

// Ein fester Text der App, der zufaellig der Meldung des Fehlers gleicht, laesst sich von aussen nicht von der
// Meldung unterscheiden und wird wie sie ersetzt. Damit die Zeile trotzdem auffindbar bleibt, traegt sie ein
// `event`.
describe('apps/api logger lines of the app error handler', () => {
  it('carries an event on the line of a failed request', async () => {
    const lines = await appLogLines(async (app) => {
      app.get('/api/log-probe/crash', async () => {
        throw new Error('Absturz in der Route (erfunden)');
      });
      await app.inject({ method: 'GET', url: '/api/log-probe/crash' });
    });
    const failed = lines
      .map(parseLine)
      .filter((line) => line['level'] === 50 && line['err'] !== undefined);

    expect(failed).toHaveLength(1);
    expect(typeof failed[0]?.['event']).toBe('string');
  });
});

const MSG_PHONE = '+49 30 23125 442';
const DIGIT_CODE = '4930231254444';

describe('apps/api logger hides the message of an error that sits deeper', () => {
  it('writes no message of an error inside ctx that is repeated as text', async () => {
    const err = databaseFailure();
    const line = await probeWith((log) =>
      log.error({ event: PROBE_EVENT, ctx: { err } }, err.message),
    );

    expectNoMessage(line);
  });

  it('writes no message of the cause of an error that is repeated as text', async () => {
    const cause = databaseFailure();
    const err = new Error('x', { cause });
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, cause.message));

    expectNoMessage(line);
  });

  it('redacts a msg field inside the object', async () => {
    const line = await probeWith((log) =>
      log.error({ event: PROBE_EVENT, ctx: { msg: MSG_PHONE } }, 'probe msg'),
    );

    expectNoPhone(line, MSG_PHONE);
  });

  it('writes no stack line whose name and file carry a value', async () => {
    const err = new Error('Absturz (erfunden)');
    err.stack = [
      'Error: Absturz (erfunden)',
      '    at Kunde+493023125443 (Muellerstr:1:2)',
      '    at handler (datei.ts:1:1)',
    ].join('\n');
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe stack'));

    expect(withoutClock(line)).not.toContain('493023125443');
    expect(line).not.toContain('Muellerstr');
  });

  it('writes no code that is a long run of digits', async () => {
    const err = Object.assign(new Error('Absturz (erfunden)'), { code: DIGIT_CODE });
    const line = await probeWith((log) => log.error({ event: PROBE_EVENT, err }, 'probe code'));

    expect(withoutClock(line)).not.toContain(DIGIT_CODE);
  });
});

// Fastify legt fuer eine kaputte URL und einen zu langen Routenparameter den Logger der Anfrage selbst an, ohne
// den Weg ueber die Kind-Logger-Fabrik der App. Auch dort muss die Kennung der Anfrage als `reqId` stehen, damit
// sich die Zeilen dieser Anfrage zusammenfinden lassen.
describe('apps/api logger keeps the reqId on the error paths of Fastify', () => {
  it.each([
    ['a broken url', '/api/orders/%E0%A4%A'],
    ['a route parameter of 150 characters', `/api/orders/${'o'.repeat(150)}`],
  ])('writes reqId, not [reqId], in every line of a request with %s', async (_label, url) => {
    let status = 0;
    const lines = await appLogLines(async (app) => {
      const response = await app.inject({ method: 'GET', url });
      status = response.statusCode;
    });

    expect(status).toBeGreaterThanOrEqual(400);
    expect(status).toBeLessThan(500);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(keyCount(line, '[reqId]')).toBe(0);
      expect(parseLine(line)['reqId']).toEqual(expect.any(String));
    }
  });
});

const ROUTE_PHONE = '+49 30 23125 451';

// Unter `req` schreibt der Serializer nur Methode und Routen-MUSTER. Ein Objekt der App unter `req` kann an der
// Stelle des Musters aber beliebigen Text tragen.
describe('apps/api logger checks the route of a request object', () => {
  async function requestLine(route: string): Promise<string> {
    const lines = await appLogLines((app) => {
      app.log.info(
        { event: PROBE_EVENT, req: { method: 'GET', routeOptions: { url: route } } },
        'probe route',
      );
    });
    return probeLine(lines);
  }

  it('writes no phone that stands in the route of a request object', async () => {
    const line = await requestLine(`/x/${ROUTE_PHONE}`);

    expectNoPhone(line, ROUTE_PHONE);
  });

  it('keeps a plain route pattern of a request object', async () => {
    const line = await requestLine('/api/orders/:id');

    expect(valueAt(parseLine(line), 'req')).toEqual({ method: 'GET', route: '/api/orders/:id' });
  });
});
