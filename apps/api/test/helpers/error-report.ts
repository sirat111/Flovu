import { ErrorReportSchema, type ErrorReport } from '@fluvo/schemas';
import type { ReportLogger } from '../../src/error-report/logger.js';

// Hilfen für die Tests des Fehler-Meldewegs (ADR 0060): ein Logger, der jede Zeile festhält, eine Uhr,
// die der Test von Hand vorstellt, feste Kennungen und eine gültige Meldung als Vorlage.

export interface LogEntry {
  readonly level: 'error' | 'warn';
  readonly message: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface CapturedReportLog {
  readonly log: ReportLogger;
  readonly entries: LogEntry[];
  // Die Felder aller Zeilen mit dem angegebenen `event`, in Schreibreihenfolge.
  withEvent(event: string): Readonly<Record<string, unknown>>[];
  // Alle Zeilen als ein Text: zum Prüfen, dass ein Kontrollwert nirgends steht.
  text(): string;
}

export function capturedReportLog(): CapturedReportLog {
  const entries: LogEntry[] = [];
  const push = (level: LogEntry['level'], fields: object, message: string): void => {
    entries.push({ level, message, fields: Object.fromEntries(Object.entries(fields)) });
  };
  return {
    log: {
      error: (fields, message) => push('error', fields, message),
      warn: (fields, message) => push('warn', fields, message),
    },
    entries,
    withEvent: (event) =>
      entries.filter((entry) => entry.fields['event'] === event).map((entry) => entry.fields),
    text: () => JSON.stringify(entries),
  };
}

export interface ManualClock {
  readonly now: () => Date;
  advance(ms: number): void;
}

export function manualClock(start: Date): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current = new Date(current.getTime() + ms);
    },
  };
}

// Erkennbar erfundene UUIDs (Präfix 7e57e57e), fortlaufend.
export function testUuid(n: number, group = '0000'): string {
  return `7e57e57e-${group}-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export function sequentialIds(group = '0001'): () => string {
  let n = 0;
  return () => {
    n += 1;
    return testUuid(n, group);
  };
}

export const SERVER_VERSION = 'build-2026-11-16';
export const PREVIOUS_VERSION = 'build-2026-11-09';

// Eine gültige Meldung des Servers; Abweichungen kommen als Teilobjekt dazu.
export function errorReport(overrides: Partial<ErrorReport> = {}): ErrorReport {
  return ErrorReportSchema.parse({
    report_id: testUuid(1, 'aaaa'),
    source: 'server',
    kind: 'server.unexpected',
    error_type: 'TypeError',
    route: '/api/orders/:id/advance',
    version: SERVER_VERSION,
    at: '2026-11-16T09:30:00.000Z',
    ...overrides,
  });
}

// Ein Makrotask-Schritt: alle bis dahin fälligen Mikrotasks sind gelaufen. Keine Wartezeit.
export function settle(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}
