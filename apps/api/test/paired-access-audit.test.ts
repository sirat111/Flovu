import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { createErrorReportPoint } from '../src/error-report/point.js';
import {
  pairedAccessAudit,
  PairedAccessAuditFailed,
  RestaurantAccessLogWriteFailed,
} from '../src/restaurant-access-log.js';
import {
  StaffAccessStartNotRecorded,
  type StaffAccessAuditEntry,
  type StaffAccessAuditWrite,
} from '../src/staff-access/access-audit.js';
import { capturedReportLog, SERVER_VERSION, sequentialIds } from './helpers/error-report.js';

// Beginn und Ende eines Betreiber-Zugriffs stehen in zwei Protokollen (ADR 0075 Punkt 4): im Betreiber-Protokoll und im
// Event-Log des Restaurants. `pairedAccessAudit` setzt die beiden Schreiber zusammen, ohne Datenbank. Beim Beginn darf
// nie einer allein stehen bleiben; beim Ende wird jeder versucht, und kein Fehler geht verloren. Erfundene IDs.

const ENTRY: StaffAccessAuditEntry = {
  event: 'started',
  accountId: 'cccccccc-0000-4000-8000-000000000075',
  tenantId: 'dddddddd-0000-4000-8000-000000000004',
};
const ENDED: StaffAccessAuditEntry = { ...ENTRY, event: 'ended', reason: 'left' };
// Das ausgleichende Ende eines Beginns, den das Protokoll des Restaurants nicht annahm.
const NOT_RECORDED: StaffAccessAuditEntry = {
  ...ENTRY,
  event: 'ended',
  reason: 'start_not_recorded',
};

interface Call {
  readonly log: 'operator' | 'restaurant';
  readonly entry: StaffAccessAuditEntry;
}

// Ein Schreiber, der jeden Aufruf in `calls` festhält und für die genannten Ereignisse wirft.
function writer(
  log: Call['log'],
  calls: Call[],
  failOn: Readonly<Partial<Record<StaffAccessAuditEntry['event'], Error>>> = {},
): StaffAccessAuditWrite {
  return async (entry) => {
    calls.push({ log, entry });
    const failure = failOn[entry.event];
    if (failure !== undefined) throw failure;
  };
}

// Alle Fehler, die in einem geworfenen Wert erreichbar sind: er selbst, `cause` und `errors` (AggregateError).
function reachableErrors(thrown: unknown): unknown[] {
  const found: unknown[] = [];
  const visit = (value: unknown): void => {
    if (found.includes(value)) return;
    found.push(value);
    if (value instanceof AggregateError) for (const inner of value.errors) visit(inner);
    if (value instanceof Error && value.cause !== undefined) visit(value.cause);
  };
  visit(thrown);
  return found;
}

async function thrownBy(run: () => Promise<void>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the write to throw');
}

describe('pairedAccessAudit at the start of an access', () => {
  it('writes the operator log first, then the restaurant log, with the same entry', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(writer('operator', calls), writer('restaurant', calls));

    await audit(ENTRY);

    expect(calls).toEqual([
      { log: 'operator', entry: ENTRY },
      { log: 'restaurant', entry: ENTRY },
    ]);
  });

  it('does not call the restaurant log when the operator log fails, and passes the failure on', async () => {
    const calls: Call[] = [];
    const failure = new Error('erfundener Fehler im Betreiber-Protokoll');
    const audit = pairedAccessAudit(
      writer('operator', calls, { started: failure }),
      writer('restaurant', calls),
    );

    await expect(audit(ENTRY)).rejects.toBe(failure);
    expect(calls).toEqual([{ log: 'operator', entry: ENTRY }]);
  });

  // Sonst stünde im Betreiber-Protokoll ein Beginn ohne Ende, obwohl der Zugriff nie entstand.
  it('ends the access in the operator log when the restaurant log fails, then throws the original failure', async () => {
    const calls: Call[] = [];
    const failure = new Error('erfundener Fehler im Event-Log');
    const audit = pairedAccessAudit(
      writer('operator', calls),
      writer('restaurant', calls, { started: failure }),
    );

    await expect(audit(ENTRY)).rejects.toBe(failure);
    expect(calls).toEqual([
      { log: 'operator', entry: ENTRY },
      { log: 'restaurant', entry: ENTRY },
      { log: 'operator', entry: NOT_RECORDED },
    ]);
  });

  it('loses no failure when also the compensating end fails, and never hides the original one', async () => {
    const calls: Call[] = [];
    const original = new Error('erfundener Fehler im Event-Log');
    const compensation = new Error('erfundener Fehler beim Ausgleich');
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: compensation }),
      writer('restaurant', calls, { started: original }),
    );

    const thrown = await thrownBy(() => audit(ENTRY));

    expect(thrown).not.toBe(compensation);
    const reachable = reachableErrors(thrown);
    expect(reachable).toContain(original);
    expect(reachable).toContain(compensation);
    expect(calls.map((c) => [c.log, c.entry.event])).toEqual([
      ['operator', 'started'],
      ['restaurant', 'started'],
      ['operator', 'ended'],
    ]);
  });
});

describe('pairedAccessAudit at the end of an access', () => {
  it('writes the operator log first, then the restaurant log, with the same entry', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(writer('operator', calls), writer('restaurant', calls));

    await audit(ENDED);

    expect(calls).toEqual([
      { log: 'operator', entry: ENDED },
      { log: 'restaurant', entry: ENDED },
    ]);
  });

  it('still tries the restaurant log when the operator log fails, then throws', async () => {
    const calls: Call[] = [];
    const failure = new Error('erfundener Fehler im Betreiber-Protokoll');
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: failure }),
      writer('restaurant', calls),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    expect(reachableErrors(thrown)).toContain(failure);
    expect(calls).toEqual([
      { log: 'operator', entry: ENDED },
      { log: 'restaurant', entry: ENDED },
    ]);
  });

  it('throws when only the restaurant log fails, after the operator log is written', async () => {
    const calls: Call[] = [];
    const failure = new Error('erfundener Fehler im Event-Log');
    const audit = pairedAccessAudit(
      writer('operator', calls),
      writer('restaurant', calls, { ended: failure }),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    expect(reachableErrors(thrown)).toContain(failure);
    expect(calls.map((c) => c.log)).toEqual(['operator', 'restaurant']);
  });

  it('keeps both failures reachable when both logs fail', async () => {
    const calls: Call[] = [];
    const first = new Error('erfundener Fehler im Betreiber-Protokoll');
    const second = new Error('erfundener Fehler im Event-Log');
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: first }),
      writer('restaurant', calls, { ended: second }),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    const reachable = reachableErrors(thrown);
    expect(reachable).toContain(first);
    expect(reachable).toContain(second);
    expect(calls.map((c) => c.log)).toEqual(['operator', 'restaurant']);
  });
});

describe('pairedAccessAudit passes the entry on unchanged', () => {
  // Kommt ein Feld hinzu, darf es auf dem Weg zu den Schreibern nicht verloren gehen.
  it.each([ENTRY, ENDED])('hands every field of the $event entry to both logs', async (base) => {
    const entry = { ...base, via: 'erfundenes Zusatzfeld' };
    const seen: unknown[] = [];
    const record: StaffAccessAuditWrite = async (given) => {
      seen.push(given);
    };

    await pairedAccessAudit(record, record)(entry);

    expect(seen).toEqual([entry, entry]);
  });
});

// Ein Fehler, wie ihn drizzle für einen Fehler des Treibers wirft: der SQLSTATE steht in `cause.code`.
function driverFailure(code: string): Error {
  return new Error('erfundener Fehler der Datenbank', {
    cause: Object.assign(new Error('erfundener Fehler des Treibers'), { code }),
  });
}

// Der Meldeweg liest den SQLSTATE nur am Fehler selbst oder an seiner Ursache. Damit eine Störung mit Code ankommt,
// trägt jeder Fehler der Protokolle seinen Code dort, wo der Meldeweg ihn sucht.
describe('the code of a failure to write the logs', () => {
  it('a failure of both logs carries the code of the first failure that has one', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: new Error('erfundener Fehler ohne Code') }),
      writer('restaurant', calls, {
        ended: new RestaurantAccessLogWriteFailed(driverFailure('23503')),
      }),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    expect(thrown).toBeInstanceOf(PairedAccessAuditFailed);
    expect(Reflect.get(Object(thrown), 'code')).toBe('23503');
  });

  it('a failure of both logs takes the code from the cause of a failure, too', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: driverFailure('40001') }),
      writer('restaurant', calls, { ended: driverFailure('23503') }),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    expect(thrown).toBeInstanceOf(PairedAccessAuditFailed);
    expect(Reflect.get(Object(thrown), 'code')).toBe('40001');
  });

  it('a failure of both logs without any code has no code property', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: new Error('erfundener Fehler eins') }),
      writer('restaurant', calls, { ended: new Error('erfundener Fehler zwei') }),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    expect(thrown).toBeInstanceOf(PairedAccessAuditFailed);
    expect(Object.hasOwn(Object(thrown), 'code')).toBe(false);
  });

  it('a failure of the restaurant log is named, keeps its cause and carries the code of it', () => {
    const cause = driverFailure('23503');
    const failure = new RestaurantAccessLogWriteFailed(cause);

    expect(failure.name).toBe('RestaurantAccessLogWriteFailed');
    expect(failure.cause).toBe(cause);
    expect(failure.code).toBe('23503');
    expect(failure.message).not.toContain('erfunden');
    expect(Object.hasOwn(new RestaurantAccessLogWriteFailed(new Error('x')), 'code')).toBe(false);
  });

  it('reaches the report of a start that was not recorded', () => {
    const reports: ErrorReport[] = [];
    const point = createErrorReportPoint({
      reporter: { report: (report) => void reports.push(report) },
      log: capturedReportLog().log,
      now: () => new Date('2026-12-14T09:00:00.000Z'),
      newId: sequentialIds(),
      version: SERVER_VERSION,
    });

    point.server(
      'server.unexpected',
      new StaffAccessStartNotRecorded(new RestaurantAccessLogWriteFailed(driverFailure('23503'))),
    );

    expect(reports).toEqual([
      expect.objectContaining({ error_type: 'StaffAccessStartNotRecorded', error_code: '23503' }),
    ]);
  });

  it('a failure of both logs skips a code that is no SQLSTATE and carries the next valid one', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: connectionFailure() }),
      writer('restaurant', calls, { ended: driverFailure('23503') }),
    );

    const thrown = await thrownBy(() => audit(ENDED));

    expect(thrown).toBeInstanceOf(PairedAccessAuditFailed);
    expect(Reflect.get(Object(thrown), 'code')).toBe('23503');
  });

  it('a failure of the restaurant log carries only a SQLSTATE, from its cause if its own code is none', () => {
    const wrapped = Object.assign(
      new Error('erfundener Fehler mit Code der Verbindung', {
        cause: Object.assign(new Error('erfundener Fehler des Treibers'), { code: '23503' }),
      }),
      { code: 'ECONNREFUSED' },
    );
    expect(new RestaurantAccessLogWriteFailed(wrapped).code).toBe('23503');
    expect(Object.hasOwn(new RestaurantAccessLogWriteFailed(connectionFailure()), 'code')).toBe(
      false,
    );
  });
});

// Ein Fehler, wie ihn der Treiber bei einem Verbindungsausfall wirft: ein Code, aber kein SQLSTATE.
function connectionFailure(): Error {
  return Object.assign(new Error('erfundener Verbindungsausfall'), { code: 'ECONNREFUSED' });
}

function reportingPoint(): {
  readonly point: ReturnType<typeof createErrorReportPoint>;
  readonly reports: ErrorReport[];
} {
  const reports: ErrorReport[] = [];
  const point = createErrorReportPoint({
    reporter: { report: (report) => void reports.push(report) },
    log: capturedReportLog().log,
    now: () => new Date('2026-12-14T09:00:00.000Z'),
    newId: sequentialIds(),
    version: SERVER_VERSION,
  });
  return { point, reports };
}

// Wie die App ein gescheitertes Ende meldet (`onFailure` in `staffAccessFor`): feste Art, der Code kommt vom Fehler.
const END_CONTEXT = {
  route: 'none',
  tenantId: ENTRY.tenantId,
  errorType: 'customer_access_ended',
} as const;

// Über den echten Meldepunkt: Der SQLSTATE des Restaurant-Protokolls kommt in jeder Lage in der Meldung an.
describe('the SQLSTATE of a failed log in the report', () => {
  it('an end that fails at the restaurant log only', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls),
      writer('restaurant', calls, {
        ended: new RestaurantAccessLogWriteFailed(driverFailure('23503')),
      }),
    );
    const { point, reports } = reportingPoint();

    point.server('server.operator_audit_failed', await thrownBy(() => audit(ENDED)), END_CONTEXT);

    expect(reports).toEqual([
      expect.objectContaining({ error_type: 'customer_access_ended', error_code: '23503' }),
    ]);
  });

  it('an end that fails at both logs, the first without a SQLSTATE', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: connectionFailure() }),
      writer('restaurant', calls, {
        ended: new RestaurantAccessLogWriteFailed(driverFailure('23503')),
      }),
    );
    const { point, reports } = reportingPoint();

    point.server('server.operator_audit_failed', await thrownBy(() => audit(ENDED)), END_CONTEXT);

    expect(reports).toEqual([
      expect.objectContaining({ error_type: 'customer_access_ended', error_code: '23503' }),
    ]);
  });

  it('a start that fails at the restaurant log while the compensating end fails, too', async () => {
    const calls: Call[] = [];
    const audit = pairedAccessAudit(
      writer('operator', calls, { ended: driverFailure('40001') }),
      writer('restaurant', calls, {
        started: new RestaurantAccessLogWriteFailed(driverFailure('23503')),
      }),
    );
    const { point, reports } = reportingPoint();

    // So verpackt der Einlöse-Weg einen Beginn, der nicht geschrieben wurde.
    const thrown = await thrownBy(() => audit(ENTRY));
    point.server('server.unexpected', new StaffAccessStartNotRecorded(thrown));

    expect(reports).toEqual([
      expect.objectContaining({ error_type: 'StaffAccessStartNotRecorded', error_code: '23503' }),
    ]);
  });
});
