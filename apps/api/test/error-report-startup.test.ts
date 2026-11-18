import { describe, expect, it } from 'vitest';
import { parseErrorReportEnv } from '../src/error-report/env.js';
import { warnIfLogOnlyBehindProxy, warnIfWatcherNotRearmed } from '../src/error-report/startup.js';
import { parseServerEnv } from '../src/server-env.js';
import { capturedReportLog } from './helpers/error-report.js';

// Im Internet-Betrieb hinter dem Türsteher soll ein Fehler nie nur im Protokoll landen, ohne dass es auffällt
// (ADR 0060, ADR 0061): Startet der Server dort mit dem Meldeweg „nur Protokoll“, schreibt er beim Start genau
// eine Warnzeile mit festem Code und ohne Werte. Direkt betrieben (Entwicklung, Vorführung) oder mit Wächter
// bleibt es still.

const PROXY_ENV = {
  FLOVU_TRANSPORT: 'proxy',
  FLOVU_HOST: '0.0.0.0',
  FLOVU_TRUSTED_PROXY: '10.154.0.2',
  FLOVU_PUBLIC_HOST: 'app.flovu.test',
};
const WATCHER_ENV = {
  FLOVU_ERROR_REPORT_MODE: 'watcher',
  FLOVU_ERROR_REPORT_URL: 'https://hc-ping.com/7e57e57e-0000-4000-8000-000000000001/fail',
};

function warningsFor(env: NodeJS.ProcessEnv) {
  const captured = capturedReportLog();
  warnIfLogOnlyBehindProxy(parseServerEnv(env), parseErrorReportEnv(env), captured.log);
  return captured;
}

describe('start-up warning for the log-only error report path', () => {
  it.each([
    ['without any setting', {}],
    ['with the log mode by name', { FLOVU_ERROR_REPORT_MODE: 'log' }],
  ])('writes exactly one warning behind the proxy %s', (_label, extra) => {
    const captured = warningsFor({ ...PROXY_ENV, ...extra });

    expect(captured.entries).toHaveLength(1);
    expect(captured.entries[0]?.level).toBe('warn');
    expect(captured.entries[0]?.fields).toStrictEqual({
      event: 'error_report_log_only_behind_proxy',
    });
    expect(captured.text()).not.toContain('10.154.0.2');
    expect(captured.text()).not.toContain('app.flovu.test');
  });

  it('stays silent behind the proxy with the watcher', () => {
    expect(warningsFor({ ...PROXY_ENV, ...WATCHER_ENV }).entries).toStrictEqual([]);
  });

  it.each([
    ['in the log mode', {}],
    ['with the watcher', WATCHER_ENV],
  ])('stays silent in direct operation %s', (_label, extra) => {
    expect(warningsFor({ ...extra }).entries).toStrictEqual([]);
  });
});

// Der Wächter benachrichtigt nur beim Wechsel auf „gestört“. Ohne Reset-Adresse bliebe er nach der ersten
// Meldung gestört und nähme jede weitere still an — das soll beim Start auffallen, ohne den Start zu verhindern.
describe('start-up warning for a watcher without reset address', () => {
  const RESET = 'https://hc-ping.com/7e57e57e-0000-4000-8000-000000000001';

  function rearmWarningsFor(env: NodeJS.ProcessEnv) {
    const captured = capturedReportLog();
    warnIfWatcherNotRearmed(parseErrorReportEnv(env), captured.log);
    return captured;
  }

  it.each([
    ['in direct operation', {}],
    ['behind the proxy', PROXY_ENV],
  ])('writes exactly one warning without values %s', (_label, extra) => {
    const captured = rearmWarningsFor({ ...extra, ...WATCHER_ENV });

    expect(captured.entries).toHaveLength(1);
    expect(captured.entries[0]?.level).toBe('warn');
    expect(captured.entries[0]?.fields).toStrictEqual({
      event: 'error_report_reset_url_missing',
    });
    expect(captured.text()).not.toContain('hc-ping.com');
    expect(captured.text()).not.toContain('7e57e57e');
  });

  it('stays silent with a reset address', () => {
    const env = { ...WATCHER_ENV, FLOVU_ERROR_REPORT_RESET_URL: RESET };

    expect(rearmWarningsFor(env).entries).toStrictEqual([]);
  });

  it('stays silent in the log mode, which has its own warning', () => {
    expect(rearmWarningsFor({ ...PROXY_ENV }).entries).toStrictEqual([]);
  });
});
