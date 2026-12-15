import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { createErrorReportPoint } from '../../src/error-report/point.js';
import {
  OPERATOR_DB_REACHABLE,
  OPERATOR_DB_UNREACHABLE,
  probeOperatorDatabaseOnStart,
} from '../../src/operator/db-probe.js';
import { capturedReportLog, sequentialIds, SERVER_VERSION } from '../helpers/error-report.js';

// Beim Start fragt der Server einmal über den Betreiber-Zugang (fluvo_operator), ob die Datenbank ihn annimmt. Ein
// Fehlschlag verweigert den Start nicht — die Restaurants laufen weiter —, steht aber als feste Zeile mit SQLSTATE im
// Protokoll und geht über den Fehler-Meldeweg (ADR 0060) an den Wächter: abgelehnte Rolle (pg_hba), falsches Passwort,
// voll belegte Verbindungen. Nie mit Fehlertext.

interface Entry {
  readonly level: 'info' | 'error';
  readonly fields: Record<string, unknown>;
  readonly message: string;
}

function recorder() {
  const entries: Entry[] = [];
  return {
    entries,
    log: {
      info: (fields: Record<string, unknown>, message: string) => {
        entries.push({ level: 'info', fields, message });
      },
      error: (fields: Record<string, unknown>, message: string) => {
        entries.push({ level: 'error', fields, message });
      },
    },
  };
}

// Der echte Meldepunkt mit einer Anschlussstelle, die jede Meldung festhält: Eine Fehlerart, die die feste Liste nicht
// kennt, käme dort nie an.
function reporting() {
  const reports: ErrorReport[] = [];
  const captured = capturedReportLog();
  const point = createErrorReportPoint({
    reporter: { report: (report) => void reports.push(report) },
    log: captured.log,
    now: () => new Date('2026-12-11T08:00:00.000Z'),
    newId: sequentialIds(),
    version: SERVER_VERSION,
  });
  return { reports, captured, report: point.server.bind(point) };
}

// Wie node-pg einen abgelehnten Zugang meldet; der Text ist erfunden und darf nie im Protokoll stehen.
const SECRET_TEXT = 'erfundener-fehlertext-71c0';
function pgFailure(code: string): Error {
  return Object.assign(new Error(`${SECRET_TEXT} for user fluvo_operator`), { code });
}

describe('probeOperatorDatabaseOnStart', () => {
  it('asks nothing when the operator area is off', async () => {
    const { entries, log } = recorder();
    let asked = 0;
    const result = await probeOperatorDatabaseOnStart(false, {
      query: async () => {
        asked += 1;
      },
      log,
      report: reporting().report,
    });
    expect(result).toBe('off');
    expect(asked).toBe(0);
    expect(entries).toEqual([]);
  });

  it('asks once and logs a fixed line when the database accepts the operator role', async () => {
    const { entries, log } = recorder();
    let asked = 0;
    const result = await probeOperatorDatabaseOnStart(true, {
      query: async () => {
        asked += 1;
      },
      log,
      report: reporting().report,
    });
    expect(result).toBe('reachable');
    expect(asked).toBe(1);
    expect(entries).toEqual([
      { level: 'info', fields: { event: OPERATOR_DB_REACHABLE }, message: expect.any(String) },
    ]);
  });

  it.each([
    ['28P01', 'wrong password'],
    ['28000', 'role refused by pg_hba or missing'],
    ['53300', 'too many connections for the role'],
  ])(
    'logs %s (%s) under a fixed event name without the error text, and does not throw',
    async (code) => {
      const { entries, log } = recorder();
      const result = await probeOperatorDatabaseOnStart(true, {
        query: () => Promise.reject(pgFailure(code)),
        log,
        report: reporting().report,
      });
      expect(result).toBe('unreachable');
      expect(entries).toEqual([
        {
          level: 'error',
          fields: { event: OPERATOR_DB_UNREACHABLE, sqlstate: code },
          message: expect.any(String),
        },
      ]);
      expect(JSON.stringify(entries)).not.toContain(SECRET_TEXT);
    },
  );

  it('logs a missing SQLSTATE as null when the database does not answer at all', async () => {
    const { entries, log } = recorder();
    const refused = Object.assign(new Error(`connect ${SECRET_TEXT}`), { code: 'ECONNREFUSED' });
    const result = await probeOperatorDatabaseOnStart(true, {
      query: () => Promise.reject(refused),
      log,
      report: reporting().report,
    });
    expect(result).toBe('unreachable');
    expect(entries).toEqual([
      {
        level: 'error',
        fields: { event: OPERATOR_DB_UNREACHABLE, sqlstate: null },
        message: expect.any(String),
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain(SECRET_TEXT);
  });

  it('takes the SQLSTATE of a wrapped cause', async () => {
    const { entries, log } = recorder();
    const wrapped = new Error(`wrapped ${SECRET_TEXT}`, { cause: pgFailure('28000') });
    await probeOperatorDatabaseOnStart(true, {
      query: () => Promise.reject(wrapped),
      log,
      report: reporting().report,
    });
    expect(entries.map((entry) => entry.fields['sqlstate'])).toEqual(['28000']);
  });

  it('logs the failure even when the query throws synchronously', async () => {
    const { entries, log } = recorder();
    const result = await probeOperatorDatabaseOnStart(true, {
      query: () => {
        throw pgFailure('28P01');
      },
      log,
      report: reporting().report,
    });
    expect(result).toBe('unreachable');
    expect(entries.map((entry) => entry.fields['event'])).toEqual([OPERATOR_DB_UNREACHABLE]);
  });

  it.each(['28P01', '28000', '53300'])(
    'reports %s to the watcher under the fixed kind with only the SQLSTATE',
    async (code) => {
      const { log } = recorder();
      const { reports, captured, report } = reporting();
      await probeOperatorDatabaseOnStart(true, {
        query: () => Promise.reject(pgFailure(code)),
        log,
        report,
      });
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({
        source: 'server',
        kind: OPERATOR_DB_UNREACHABLE,
        error_code: code,
      });
      expect(reports[0]).not.toHaveProperty('tenant_id');
      expect(JSON.stringify(reports)).not.toContain(SECRET_TEXT);
      expect(JSON.stringify(reports)).not.toContain('fluvo_operator');
      expect(captured.entries).toEqual([]);
    },
  );

  it('reports a database that does not answer at all without an error code', async () => {
    const { log } = recorder();
    const { reports, captured, report } = reporting();
    const refused = Object.assign(new Error(`connect ${SECRET_TEXT}`), { code: 'ECONNREFUSED' });
    await probeOperatorDatabaseOnStart(true, { query: () => Promise.reject(refused), log, report });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: OPERATOR_DB_UNREACHABLE });
    expect(reports[0]).not.toHaveProperty('error_code');
    expect(JSON.stringify(reports)).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(reports)).not.toContain('ECONNREFUSED');
    expect(captured.entries).toEqual([]);
  });

  it('reports nothing when the operator area is off or the database accepts the role', async () => {
    const { log } = recorder();
    const { reports, report } = reporting();
    await probeOperatorDatabaseOnStart(false, { query: async () => undefined, log, report });
    await probeOperatorDatabaseOnStart(true, { query: async () => undefined, log, report });
    expect(reports).toEqual([]);
  });
});
