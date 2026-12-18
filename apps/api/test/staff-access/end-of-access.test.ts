import { fastify, type FastifyInstance } from 'fastify';
import type { ServerErrorKind } from '@fluvo/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerErrorContext } from '../../src/error-report/point.js';
import type { EndedStaffAccess } from '../../src/staff-access/access-audit.js';
import {
  createStaffAccessEnding,
  STAFF_ACCESS_END_REASONS,
  type StaffAccessEndReason,
  type StaffAccessEndSink,
} from '../../src/staff-access/end-of-access.js';

// Eine Stelle für jedes Ende eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 2 und 4): Jeder Weg, der
// eine Sitzung aus dem Speicher nimmt, reicht sie mit seinem Grund hierher. Die Stelle schreibt genau eine Logzeile
// mit Grund und Restaurant und gibt das Ende an jede Senke weiter (heute das Betreiber-Protokoll). Sie wirft nie: Der
// Zugriff ist schon beendet, wenn sie gerufen wird; eine scheiternde Senke hält die übrigen nicht auf.
//
// In keiner Logzeile stehen Konto, Sitzungswert, Ticket oder der Text eines Fehlers. Erfundene Kennungen mit dem
// Präfix 7e57e57e.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const FAILURE_TEXT = 'erfundene Stoerung einer Senke 0418';

// Meldepunkt für Tests, die nur Log und Senken ansehen; die Meldungen prüft ein eigener Block.
const SILENT_REPORT = { server: () => undefined };

const ACCESS_A: EndedStaffAccess = { accountId: ACCOUNT, tenantId: RESTAURANT_A };
const ACCESS_B: EndedStaffAccess = { accountId: ACCOUNT, tenantId: RESTAURANT_B };

interface SinkCall {
  readonly sink: string;
  readonly access: EndedStaffAccess;
  readonly reason: StaffAccessEndReason;
}

class InventedSinkOutage extends Error {
  override readonly name = 'InventedSinkOutage';
}

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

// Ein echter Fastify-Logger mit Mitschnitt, damit Stufen und Felder so geprüft werden, wie sie im Betrieb stehen.
function capturedLog(): { readonly instance: FastifyInstance; readonly lines: string[] } {
  const lines: string[] = [];
  const instance = fastify({
    logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
  });
  logger = instance;
  return { instance, lines };
}

const linesWith = (lines: readonly string[], event: string): string[] =>
  lines.filter((line) => line.includes(`"event":"${event}"`));

function fieldsOf(line: string | undefined): unknown {
  return JSON.parse(line ?? 'null');
}

function recordingSink(name: string, calls: SinkCall[]): StaffAccessEndSink {
  return async (access, reason) => {
    calls.push({ sink: name, access, reason });
  };
}

function expectNothingSecretIn(lines: readonly string[]): void {
  const text = lines.join('\n');
  for (const secret of [ACCOUNT, FAILURE_TEXT]) {
    expect(text, `enthaelt ${secret}`).not.toContain(secret);
  }
}

describe('the reasons for the end of an access', () => {
  it('are exactly left, displaced, expired, operator_session_ended, account_invalid and shutdown', () => {
    expect([...STAFF_ACCESS_END_REASONS]).toEqual([
      'left',
      'displaced',
      'expired',
      'operator_session_ended',
      'account_invalid',
      'shutdown',
    ]);
  });
});

describe('end', () => {
  it('writes one info line with reason and restaurant, never the account', async () => {
    const log = capturedLog();
    const ending = createStaffAccessEnding({
      sinks: [],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await ending.end(ACCESS_A, 'expired');
    const lines = linesWith(log.lines, 'staff_access.ended');
    expect(lines).toHaveLength(1);
    expect(fieldsOf(lines[0])).toMatchObject({
      level: 30,
      event: 'staff_access.ended',
      reason: 'expired',
      tenant_id: RESTAURANT_A,
    });
    expectNothingSecretIn(log.lines);
  });

  it('writes one line per end, each with its own reason and restaurant', async () => {
    const log = capturedLog();
    const ending = createStaffAccessEnding({
      sinks: [],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    for (const reason of STAFF_ACCESS_END_REASONS) await ending.end(ACCESS_A, reason);
    await ending.end(ACCESS_B, 'displaced');
    const seen = linesWith(log.lines, 'staff_access.ended').map((line) => {
      const fields = Object(fieldsOf(line));
      const reason: unknown = Reflect.get(fields, 'reason');
      const tenantId: unknown = Reflect.get(fields, 'tenant_id');
      return [reason, tenantId];
    });
    expect(seen).toEqual([
      ...STAFF_ACCESS_END_REASONS.map((reason) => [reason, RESTAURANT_A]),
      ['displaced', RESTAURANT_B],
    ]);
  });

  it('hands the access and the reason to every sink, in the given order', async () => {
    const log = capturedLog();
    const calls: SinkCall[] = [];
    const ending = createStaffAccessEnding({
      sinks: [recordingSink('first', calls), recordingSink('second', calls)],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await ending.end(ACCESS_A, 'account_invalid');
    expect(calls).toEqual([
      { sink: 'first', access: ACCESS_A, reason: 'account_invalid' },
      { sink: 'second', access: ACCESS_A, reason: 'account_invalid' },
    ]);
  });

  it('logs the end before the first sink runs', async () => {
    const log = capturedLog();
    const linesSeenBySink: number[] = [];
    const ending = createStaffAccessEnding({
      sinks: [
        async () => {
          linesSeenBySink.push(linesWith(log.lines, 'staff_access.ended').length);
        },
      ],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await ending.end(ACCESS_A, 'left');
    expect(linesSeenBySink).toEqual([1]);
  });

  it('waits for each sink before it resolves', async () => {
    const log = capturedLog();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finished = false;
    const ending = createStaffAccessEnding({
      sinks: [
        async () => {
          await held;
          finished = true;
        },
      ],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    let done = false;
    const running = ending.end(ACCESS_A, 'shutdown').then(() => {
      done = true;
    });
    // Eine Runde der Ereignisschleife, keine Wartezeit: Alles, was nicht auf die Senke wartet, wäre jetzt fertig.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(done).toBe(false);
    release();
    await running;
    expect(finished).toBe(true);
  });
});

// Ein Ende hält nichts mehr auf: Eine Senke, die scheitert, fällt laut auf, die übrigen schreiben trotzdem, und der
// Aufrufer bekommt keinen Fehler.
describe('end with a failing sink', () => {
  it('runs the other sinks, resolves and logs the failure with reason, restaurant and error class', async () => {
    const log = capturedLog();
    const calls: SinkCall[] = [];
    const ending = createStaffAccessEnding({
      sinks: [
        recordingSink('first', calls),
        async () => {
          throw new InventedSinkOutage(FAILURE_TEXT);
        },
        recordingSink('third', calls),
      ],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await expect(ending.end(ACCESS_B, 'expired')).resolves.toBeUndefined();
    expect(calls.map((call) => call.sink)).toEqual(['first', 'third']);
    const failures = linesWith(log.lines, 'staff_access.end_sink_failed');
    expect(failures).toHaveLength(1);
    expect(fieldsOf(failures[0])).toMatchObject({
      level: 50,
      event: 'staff_access.end_sink_failed',
      reason: 'expired',
      tenant_id: RESTAURANT_B,
      error_class: 'InventedSinkOutage',
    });
    // Das Ende selbst steht trotzdem genau einmal im Log.
    expect(linesWith(log.lines, 'staff_access.ended')).toHaveLength(1);
    expectNothingSecretIn(log.lines);
  });

  it('also survives a sink that throws before it returns a promise', async () => {
    const log = capturedLog();
    const calls: SinkCall[] = [];
    const throwsAtOnce: StaffAccessEndSink = () => {
      throw new InventedSinkOutage(FAILURE_TEXT);
    };
    const ending = createStaffAccessEnding({
      sinks: [throwsAtOnce, recordingSink('second', calls)],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await expect(ending.end(ACCESS_A, 'displaced')).resolves.toBeUndefined();
    expect(calls.map((call) => call.sink)).toEqual(['second']);
    expect(linesWith(log.lines, 'staff_access.end_sink_failed')).toHaveLength(1);
    expectNothingSecretIn(log.lines);
  });

  // Auch etwas, das kein Error ist, darf nur als Art im Log stehen, nie als Wert.
  it('names a thrown non-error only by its type', async () => {
    const log = capturedLog();
    const ending = createStaffAccessEnding({
      sinks: [() => Promise.reject(FAILURE_TEXT)],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await expect(ending.end(ACCESS_A, 'shutdown')).resolves.toBeUndefined();
    const failures = linesWith(log.lines, 'staff_access.end_sink_failed');
    expect(failures).toHaveLength(1);
    expect(fieldsOf(failures[0])).toMatchObject({
      level: 50,
      reason: 'shutdown',
      tenant_id: RESTAURANT_A,
      error_class: 'string',
    });
    expectNothingSecretIn(log.lines);
  });

  it('logs one failure line per failing sink', async () => {
    const log = capturedLog();
    const failing: StaffAccessEndSink = async () => {
      throw new InventedSinkOutage(FAILURE_TEXT);
    };
    const ending = createStaffAccessEnding({
      sinks: [failing, failing],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await ending.end(ACCESS_A, 'account_invalid');
    expect(linesWith(log.lines, 'staff_access.end_sink_failed')).toHaveLength(2);
  });
});

// Die bestehende Form `StaffAccessEndRecorder` (nur die Sitzung) bleibt; jede Stelle bekommt eine mit festem Grund.
describe('recorderFor', () => {
  it('ends with the fixed reason of the place it was made for', async () => {
    const log = capturedLog();
    const calls: SinkCall[] = [];
    const ending = createStaffAccessEnding({
      sinks: [recordingSink('only', calls)],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    const expired = ending.recorderFor('expired');
    const displaced = ending.recorderFor('displaced');
    await expired(ACCESS_A);
    await displaced(ACCESS_B);
    expect(calls).toEqual([
      { sink: 'only', access: ACCESS_A, reason: 'expired' },
      { sink: 'only', access: ACCESS_B, reason: 'displaced' },
    ]);
    const reasons = linesWith(log.lines, 'staff_access.ended').map((line) => {
      const reason: unknown = Reflect.get(Object(fieldsOf(line)), 'reason');
      return reason;
    });
    expect(reasons).toEqual(['expired', 'displaced']);
  });

  it('never throws, like the end it stands for', async () => {
    const log = capturedLog();
    const ending = createStaffAccessEnding({
      sinks: [() => Promise.reject(new InventedSinkOutage(FAILURE_TEXT))],
      log: log.instance.log,
      report: SILENT_REPORT,
    });
    await expect(ending.recorderFor('left')(ACCESS_A)).resolves.toBeUndefined();
    expectNothingSecretIn(log.lines);
  });
});

// Eine Senke, die trotz ihres Vertrags wirft, fällt nicht nur im Log auf: Der hereingereichte Meldepunkt bekommt genau
// eine Meldung mit festem Typ und dem Restaurant, nie mit Konto oder Fehlertext. So scheitert auch eine künftige Senke
// ohne eigene Meldung nicht still.
describe('end with a failing sink and a report point', () => {
  interface ReportCall {
    readonly kind: string;
    readonly error: unknown;
    readonly context: unknown;
  }

  function reportPoint(calls: ReportCall[]) {
    return {
      server: (kind: ServerErrorKind, error: unknown, context?: ServerErrorContext) => {
        calls.push({ kind, error, context });
      },
    };
  }

  it('reports the failure once, with a fixed type and the restaurant', async () => {
    const log = capturedLog();
    const reports: ReportCall[] = [];
    const thrown = new InventedSinkOutage(FAILURE_TEXT);
    const ending = createStaffAccessEnding({
      sinks: [
        async () => {
          throw thrown;
        },
      ],
      log: log.instance.log,
      report: reportPoint(reports),
    });
    await expect(ending.end(ACCESS_B, 'expired')).resolves.toBeUndefined();
    expect(reports).toEqual([
      {
        kind: 'server.operator_audit_failed',
        error: thrown,
        context: {
          route: 'none',
          tenantId: RESTAURANT_B,
          errorType: 'customer_access_end_sink_failed',
        },
      },
    ]);
    expect(JSON.stringify(reports.map((call) => call.context))).not.toContain(ACCOUNT);
  });

  // Ohne Meldepunkt fiele eine werfende Senke nur im Log auf; die Form der Optionen verlangt ihn deshalb.
  it('cannot be built without a report point', () => {
    const log = capturedLog();
    // @ts-expect-error -- Der Meldepunkt ist Pflicht; dieser Aufruf ohne ihn darf sich nicht übersetzen lassen.
    const ending = createStaffAccessEnding({ sinks: [], log: log.instance.log });
    expect(typeof ending.end).toBe('function');
  });

  it('reports nothing when every sink succeeds', async () => {
    const log = capturedLog();
    const reports: ReportCall[] = [];
    const ending = createStaffAccessEnding({
      sinks: [async () => undefined],
      log: log.instance.log,
      report: reportPoint(reports),
    });
    await ending.end(ACCESS_A, 'left');
    expect(reports).toEqual([]);
  });
});
