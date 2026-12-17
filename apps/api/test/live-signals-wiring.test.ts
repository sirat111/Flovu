import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';
import { parseLine } from './helpers/log-capture.js';
import { fakeSignals, type FakeSignals } from './helpers/live-line.js';

// Verdrahtung der lauschenden Verbindung in `buildApp` (ADR 0076 Punkt 3): Sie startet mit `ready` und endet mit `close`.
// Ein Ausfall geht an den Meldeweg (ADR 0060), nur mit festem Grund und SQLSTATE. Keine Datenbank.

function appWith(signals: FakeSignals) {
  const reports: ErrorReport[] = [];
  const lines: string[] = [];
  const app = buildApp({
    live: { createSignals: signals.create },
    log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
  });
  const logged = (event: string) => lines.map(parseLine).filter((line) => line['event'] === event);
  return { app, reports, logged };
}

describe('buildApp live option', () => {
  it('starts listening when the app is ready and stops with it', async () => {
    const signals = fakeSignals();
    const { app } = appWith(signals);
    expect(signals.calls).toEqual([]);
    await app.ready();
    expect(signals.calls).toEqual(['start']);
    await app.close();
    expect(signals.calls).toEqual(['start', 'stop']);
  });

  it('reports a lost connection with a fixed reason and its code only', async () => {
    const signals = fakeSignals();
    const { app, reports, logged } = appWith(signals);
    try {
      await app.ready();
      signals.notice({ kind: 'lost', errorName: 'DatabaseError', errorCode: '57P01' });
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.live_signals_failed',
          error_type: 'connection_lost',
          error_code: '57P01',
          route: 'none',
        }),
      ]);
      expect(logged('live.signals_lost')).toEqual([
        expect.objectContaining({ level: 50, error_name: 'DatabaseError', error_code: '57P01' }),
      ]);
      signals.notice({ kind: 'connected' });
      expect(logged('live.signals_connected')).toHaveLength(1);
      expect(reports).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('reports an unreadable signal and a failing receiver without content', async () => {
    const signals = fakeSignals();
    const { app, reports } = appWith(signals);
    try {
      await app.ready();
      signals.notice({ kind: 'payload_unreadable' });
      signals.notice({ kind: 'subscriber_failed' });
      expect(reports.map((report) => [report.kind, report.error_type])).toEqual([
        ['server.live_signals_failed', 'payload_unreadable'],
        ['server.live_signals_failed', 'subscriber_failed'],
      ]);
    } finally {
      await app.close();
    }
  });

  it('does not make the health check depend on it', async () => {
    const signals = fakeSignals();
    signals.lose();
    const app = buildApp({
      deps: { ...defaultDeps(), checkDatabase: async () => undefined },
      live: { createSignals: signals.create },
    });
    try {
      const answer = await app.inject({ method: 'GET', url: '/api/health' });
      expect([answer.statusCode, answer.json()]).toEqual([200, { ok: true }]);
    } finally {
      await app.close();
    }
  });
});
