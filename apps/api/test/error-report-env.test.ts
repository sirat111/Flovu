import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parseErrorReportEnv } from '../src/error-report/env.js';

// Einstellungen des Meldewegs (ADR 0060 Abschnitte 1 und 6), einmal beim Start geprüft: Standard ist „nur
// Protokoll“; der Wächter braucht eine Melde-Adresse, nur `https:` und ohne Benutzer oder Passwort. Die
// Adresse ist ein Geheimnis — eine Fehlermeldung nennt nur den Feldnamen, nie den Wert.

const URL_OK = 'https://waechter.example.invalid/ping/7e57e57e';
const CONTROL = 'Kontrollwert-geheim-7e57';

// Alles, was ein geworfener Fehler preisgeben könnte: Meldung, Stack, Ursache, eigene Felder.
function thrownText(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return inspect(error, { depth: 10 });
  }
  throw new Error('expected a throw');
}

describe('error report settings from the environment', () => {
  it('logs only by default with the version dev', () => {
    expect(parseErrorReportEnv({})).toStrictEqual({ mode: 'log', version: 'dev' });
  });

  it('reads the watcher mode with address and technical content by default', () => {
    expect(
      parseErrorReportEnv({ FLOVU_ERROR_REPORT_MODE: 'watcher', FLOVU_ERROR_REPORT_URL: URL_OK }),
    ).toStrictEqual({ mode: 'watcher', url: URL_OK, content: 'technical', version: 'dev' });
  });

  it('reads status only as content', () => {
    expect(
      parseErrorReportEnv({
        FLOVU_ERROR_REPORT_MODE: 'watcher',
        FLOVU_ERROR_REPORT_URL: URL_OK,
        FLOVU_ERROR_REPORT_CONTENT: 'status_only',
      }),
    ).toMatchObject({ mode: 'watcher', content: 'status_only' });
  });

  it('reads the current and the previous version', () => {
    expect(
      parseErrorReportEnv({
        FLOVU_APP_VERSION: 'build-2026-11-16',
        FLOVU_PREVIOUS_APP_VERSION: 'build-2026-11-09',
      }),
    ).toStrictEqual({
      mode: 'log',
      version: 'build-2026-11-16',
      previousVersion: 'build-2026-11-09',
    });
  });

  it('accepts the log mode by name', () => {
    expect(parseErrorReportEnv({ FLOVU_ERROR_REPORT_MODE: 'log' })).toMatchObject({ mode: 'log' });
  });

  it('requires an address in the watcher mode', () => {
    const text = thrownText(() => parseErrorReportEnv({ FLOVU_ERROR_REPORT_MODE: 'watcher' }));

    expect(text).toContain('FLOVU_ERROR_REPORT_URL');
  });

  it.each([
    ['plain http', `http://waechter.example.invalid/ping/${CONTROL}`],
    ['a user and password', `https://fluvo:${CONTROL}@waechter.example.invalid/ping`],
    ['only a user', `https://${CONTROL}@waechter.example.invalid/ping`],
    ['no address at all', CONTROL],
    ['another scheme', `ftp://waechter.example.invalid/${CONTROL}`],
  ])('rejects an address with %s and never names its value', (_label, url) => {
    const text = thrownText(() =>
      parseErrorReportEnv({ FLOVU_ERROR_REPORT_MODE: 'watcher', FLOVU_ERROR_REPORT_URL: url }),
    );

    expect(text).toContain('FLOVU_ERROR_REPORT_URL');
    expect(text).not.toContain(CONTROL);
    expect(text).not.toContain('waechter.example.invalid');
  });

  it.each([
    ['FLOVU_ERROR_REPORT_MODE', { FLOVU_ERROR_REPORT_MODE: CONTROL }],
    [
      'FLOVU_ERROR_REPORT_CONTENT',
      {
        FLOVU_ERROR_REPORT_MODE: 'watcher',
        FLOVU_ERROR_REPORT_URL: URL_OK,
        FLOVU_ERROR_REPORT_CONTENT: CONTROL,
      },
    ],
    ['FLOVU_APP_VERSION', { FLOVU_APP_VERSION: `${CONTROL} Erika Beispielfrau` }],
    ['FLOVU_APP_VERSION', { FLOVU_APP_VERSION: `v${'1'.repeat(60)}` }],
    ['FLOVU_PREVIOUS_APP_VERSION', { FLOVU_PREVIOUS_APP_VERSION: `${CONTROL}/../x` }],
  ])('rejects an unknown value of %s and names only the field', (field, env) => {
    const text = thrownText(() => parseErrorReportEnv(env));

    expect(text).toContain(field);
    expect(text).not.toContain(CONTROL);
  });
});
