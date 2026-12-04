import { describe, expect, it } from 'vitest';
import {
  CONDITION_VALID_FOR_MS,
  derivePrinterState,
  FAILED_JOB_SHOWN_FOR_MS,
  JOB_OVERDUE_REPORT_MS,
  JOB_WAITING_AFTER_MS,
  printJobCauseOf,
  PRINTER_SILENT_AFTER_MS,
  WAITING_LIST_LIMIT,
  type PrinterHealthInput,
} from '../src/index.js';

// Zustand der Drucker eines Restaurants, zusammengefasst fuer Annahme und Inhaber: ohne aktiven Drucker `none`; ein
// Drucker, der seit einer Minute oder laenger nicht abgefragt hat (oder nie), ist stumm; sonst gestoert, wenn er Papier
// leer, Deckel offen oder einen anderen Fehler meldet; sonst ok. Bei mehreren Druckern zaehlt der schlechteste: stumm
// vor gestoert vor ok. Ein gemeldeter Zustand gilt nur, wenn der Drucker ihn in der letzten Minute gemeldet hat; danach
// zaehlt er als ok (oder stumm). Die Ursache eines einzelnen Bons kommt allein von seinem Drucker. Die Uhr wird
// hereingereicht.

const NOW = new Date('2026-10-06T10:00:00.000Z');

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

function printer(health: Partial<PrinterHealthInput> = {}): PrinterHealthInput {
  return {
    last_seen_at: ago(5_000),
    condition: 'ok',
    condition_at: ago(600_000),
    condition_reported_at: ago(5_000),
    ...health,
  };
}

describe('printer health thresholds', () => {
  it('a job waits after 30 seconds, a printer is silent after a minute, a list shows 20, a report after 2 minutes', () => {
    expect(JOB_WAITING_AFTER_MS).toBe(30_000);
    expect(PRINTER_SILENT_AFTER_MS).toBe(60_000);
    expect(WAITING_LIST_LIMIT).toBe(20);
    expect(JOB_OVERDUE_REPORT_MS).toBe(120_000);
  });

  it('a reported condition holds for a minute, a failed job shows for twelve hours', () => {
    expect(CONDITION_VALID_FOR_MS).toBe(60_000);
    expect(FAILED_JOB_SHOWN_FOR_MS).toBe(12 * 3_600_000);
  });
});

describe('derivePrinterState', () => {
  it('is none without an active printer', () => {
    expect(derivePrinterState({ printers: [], now: NOW })).toEqual({ state: 'none' });
  });

  it('is ok for a printer that polled recently and reports ok', () => {
    expect(derivePrinterState({ printers: [printer()], now: NOW })).toEqual({ state: 'ok' });
  });

  it('is ok for a printer that polled recently without a readable condition', () => {
    expect(
      derivePrinterState({
        printers: [printer({ condition: null, condition_at: null })],
        now: NOW,
      }),
    ).toEqual({ state: 'ok' });
  });

  it('is silent with last_seen_at null for a printer that never polled', () => {
    expect(
      derivePrinterState({
        printers: [printer({ last_seen_at: null, condition: null, condition_at: null })],
        now: NOW,
      }),
    ).toEqual({ state: 'silent', last_seen_at: null });
  });

  it('is not yet silent 59 999 ms after the last poll', () => {
    expect(
      derivePrinterState({ printers: [printer({ last_seen_at: ago(59_999) })], now: NOW }),
    ).toEqual({ state: 'ok' });
  });

  it('is silent exactly 60 000 ms after the last poll, naming when it was seen', () => {
    const seen = ago(60_000);
    expect(derivePrinterState({ printers: [printer({ last_seen_at: seen })], now: NOW })).toEqual({
      state: 'silent',
      last_seen_at: seen.toISOString(),
    });
  });

  it('a silent printer stays silent even when its last condition was a fault', () => {
    const seen = ago(120_000);
    expect(
      derivePrinterState({
        printers: [printer({ last_seen_at: seen, condition: 'paper_out' })],
        now: NOW,
      }),
    ).toEqual({ state: 'silent', last_seen_at: seen.toISOString() });
  });

  it.each([
    ['paper_out', 'paper_out'],
    ['cover_open', 'cover_open'],
    ['fault', 'other'],
  ] as const)(
    'a printer reporting %s is at fault with cause %s since the change',
    (condition, cause) => {
      const since = ago(45_000);
      expect(
        derivePrinterState({
          printers: [printer({ condition, condition_at: since })],
          now: NOW,
        }),
      ).toEqual({ state: 'fault', cause, since: since.toISOString() });
    },
  );

  it('a fault last reported a minute ago or earlier no longer counts, the printer is ok', () => {
    expect(
      derivePrinterState({
        printers: [
          printer({
            condition: 'paper_out',
            condition_at: ago(300_000),
            condition_reported_at: ago(60_000),
          }),
        ],
        now: NOW,
      }),
    ).toEqual({ state: 'ok' });
  });

  it('a fault last reported 59 999 ms ago still counts', () => {
    expect(
      derivePrinterState({
        printers: [
          printer({
            condition: 'cover_open',
            condition_at: ago(300_000),
            condition_reported_at: ago(59_999),
          }),
        ],
        now: NOW,
      }),
    ).toEqual({ state: 'fault', cause: 'cover_open', since: ago(300_000).toISOString() });
  });

  it('a fault without a report time does not count', () => {
    expect(
      derivePrinterState({
        printers: [printer({ condition: 'fault', condition_reported_at: null })],
        now: NOW,
      }),
    ).toEqual({ state: 'ok' });
  });

  it('with several printers the worst counts: silent before fault before ok', () => {
    const silentSeen = ago(90_000);
    const faultSince = ago(10_000);
    const ok = printer();
    const fault = printer({ condition: 'cover_open', condition_at: faultSince });
    const silent = printer({ last_seen_at: silentSeen });

    expect(derivePrinterState({ printers: [ok, fault], now: NOW })).toEqual({
      state: 'fault',
      cause: 'cover_open',
      since: faultSince.toISOString(),
    });
    expect(derivePrinterState({ printers: [fault, ok], now: NOW })).toEqual({
      state: 'fault',
      cause: 'cover_open',
      since: faultSince.toISOString(),
    });
    expect(derivePrinterState({ printers: [ok, fault, silent], now: NOW })).toEqual({
      state: 'silent',
      last_seen_at: silentSeen.toISOString(),
    });
    expect(derivePrinterState({ printers: [ok, printer()], now: NOW })).toEqual({ state: 'ok' });
  });
});

describe('printJobCauseOf', () => {
  const okPrinter = { ...printer(), revoked: false };
  const queued = { status: 'queued', fetched_at: null } as const;

  it('a failed job is failed, whatever its printer', () => {
    expect(
      printJobCauseOf({
        job: { status: 'failed', fetched_at: null },
        printer: { ...printer({ last_seen_at: null }), revoked: true },
        now: NOW,
      }),
    ).toBe('failed');
  });

  it('a revoked printer comes first, then silent, then its reported fault', () => {
    expect(
      printJobCauseOf({
        job: queued,
        printer: { ...printer({ last_seen_at: null, condition: 'paper_out' }), revoked: true },
        now: NOW,
      }),
    ).toBe('printer_revoked');
    expect(
      printJobCauseOf({
        job: queued,
        printer: {
          ...printer({ last_seen_at: ago(60_000), condition: 'paper_out' }),
          revoked: false,
        },
        now: NOW,
      }),
    ).toBe('printer_silent');
  });

  it.each([
    ['paper_out', 'paper_out'],
    ['cover_open', 'cover_open'],
    ['fault', 'printer_fault'],
  ] as const)('a printer reporting %s gives %s, even for a fetched job', (condition, cause) => {
    expect(
      printJobCauseOf({
        job: { status: 'fetched', fetched_at: ago(90_000) },
        printer: { ...printer({ condition }), revoked: false },
        now: NOW,
      }),
    ).toBe(cause);
  });

  it('a stale fault is no cause', () => {
    expect(
      printJobCauseOf({
        job: queued,
        printer: {
          ...printer({ condition: 'paper_out', condition_reported_at: ago(60_000) }),
          revoked: false,
        },
        now: NOW,
      }),
    ).toBe('still_waiting');
  });

  it('a job fetched 30 seconds ago and not confirmed is fetched_unconfirmed, a younger one still waits', () => {
    expect(
      printJobCauseOf({
        job: { status: 'fetched', fetched_at: ago(30_000) },
        printer: okPrinter,
        now: NOW,
      }),
    ).toBe('fetched_unconfirmed');
    expect(
      printJobCauseOf({
        job: { status: 'fetched', fetched_at: ago(29_999) },
        printer: okPrinter,
        now: NOW,
      }),
    ).toBe('still_waiting');
    expect(printJobCauseOf({ job: queued, printer: okPrinter, now: NOW })).toBe('still_waiting');
  });
});
