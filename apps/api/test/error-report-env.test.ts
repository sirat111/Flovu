import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parseErrorReportEnv } from '../src/error-report/env.js';

// Einstellungen des Meldewegs (ADR 0060 Abschnitte 1 und 6), einmal beim Start geprüft: Standard ist „nur
// Protokoll“; der Wächter braucht eine Melde-Adresse, nur `https:` und ohne Benutzer oder Passwort. Die
// Adresse ist ein Geheimnis — eine Fehlermeldung nennt nur den Feldnamen, nie den Wert.

const URL_OK = 'https://waechter.example.invalid/ping/7e57e57e';
const RESET_OK = 'https://waechter.example.invalid/ping/7e57e57e-reset';
const CONTROL = 'Kontrollwert-geheim-7e57';
// Die erfundenen Adressen liegen auf einem Testrechner; er wird ausdrücklich erlaubt, wie eine Attrappe.
const TEST_HOSTS = { FLOVU_ERROR_REPORT_HOSTS: 'waechter.example.invalid' };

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
      parseErrorReportEnv({
        ...TEST_HOSTS,
        FLOVU_ERROR_REPORT_MODE: 'watcher',
        FLOVU_ERROR_REPORT_URL: URL_OK,
      }),
    ).toStrictEqual({ mode: 'watcher', url: URL_OK, content: 'technical', version: 'dev' });
  });

  it('reads status only as content', () => {
    expect(
      parseErrorReportEnv({
        ...TEST_HOSTS,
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
      parseErrorReportEnv({
        ...TEST_HOSTS,
        FLOVU_ERROR_REPORT_MODE: 'watcher',
        FLOVU_ERROR_REPORT_URL: url,
      }),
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
        ...TEST_HOSTS,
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
describe('error report settings: reset address', () => {
  function watcher(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
      ...TEST_HOSTS,
      FLOVU_ERROR_REPORT_MODE: 'watcher',
      FLOVU_ERROR_REPORT_URL: URL_OK,
      ...overrides,
    };
  }

  it('has no reset address unless one is set', () => {
    expect(parseErrorReportEnv(watcher())).not.toHaveProperty('resetUrl');
    expect(parseErrorReportEnv(watcher({ FLOVU_ERROR_REPORT_RESET_URL: '' }))).not.toHaveProperty(
      'resetUrl',
    );
  });

  it('reads the reset address in the watcher mode', () => {
    expect(parseErrorReportEnv(watcher({ FLOVU_ERROR_REPORT_RESET_URL: RESET_OK }))).toStrictEqual({
      mode: 'watcher',
      url: URL_OK,
      resetUrl: RESET_OK,
      content: 'technical',
      version: 'dev',
    });
  });

  it.each([
    ['plain http', `http://waechter.example.invalid/ping/${CONTROL}`],
    ['a user and password', `https://fluvo:${CONTROL}@waechter.example.invalid/ping`],
    ['no address at all', CONTROL],
    ['a foreign host', `https://andere.example.invalid/ping/${CONTROL}`],
  ])('rejects a reset address with %s and names only the field', (_label, url) => {
    const text = thrownText(() =>
      parseErrorReportEnv(watcher({ FLOVU_ERROR_REPORT_RESET_URL: url })),
    );

    expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
    expect(text).not.toContain(CONTROL);
    expect(text).not.toContain('example.invalid');
  });

  // Ein Erfolgs-Ping an die Melde-Adresse wäre eine zweite Fehlermeldung: der Wächter bliebe gestört.
  it.each([
    ['the report address itself', URL_OK],
    ['a fail address', `https://waechter.example.invalid/ping/${CONTROL}/fail`],
  ])('rejects %s as reset address', (_label, url) => {
    const text = thrownText(() =>
      parseErrorReportEnv(watcher({ FLOVU_ERROR_REPORT_RESET_URL: url })),
    );

    expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
    expect(text).not.toContain(CONTROL);
  });

  it.each([
    ['in the log mode', { FLOVU_ERROR_REPORT_MODE: 'log' }],
    ['without a mode', {}],
    ['without a report address', { FLOVU_ERROR_REPORT_MODE: 'watcher' }],
  ] satisfies [string, NodeJS.ProcessEnv][])(
    'refuses to start with a reset address %s and names only the field',
    (_label, env) => {
      const text = thrownText(() =>
        parseErrorReportEnv({
          ...TEST_HOSTS,
          ...env,
          FLOVU_ERROR_REPORT_RESET_URL: `https://waechter.example.invalid/ping/${CONTROL}`,
        }),
      );

      expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
      expect(text).not.toContain(CONTROL);
      expect(text).not.toContain('example.invalid');
    },
  );
});

describe('error report settings: heartbeat address', () => {
  const FIELD = 'FLOVU_ERROR_REPORT_HEARTBEAT_URL';
  const HOST = 'https://waechter.example.invalid';
  const HEARTBEAT_OK = `${HOST}/ping/7e57e57e-leben`;

  function watcher(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
      ...TEST_HOSTS,
      FLOVU_ERROR_REPORT_MODE: 'watcher',
      FLOVU_ERROR_REPORT_URL: `${URL_OK}/fail`,
      FLOVU_ERROR_REPORT_RESET_URL: RESET_OK,
      ...overrides,
    };
  }

  it('has no heartbeat address unless one is set', () => {
    expect(parseErrorReportEnv(watcher())).not.toHaveProperty('heartbeatUrl');
    expect(parseErrorReportEnv(watcher({ [FIELD]: '' }))).not.toHaveProperty('heartbeatUrl');
  });

  it('reads the heartbeat address in the watcher mode', () => {
    expect(parseErrorReportEnv(watcher({ [FIELD]: HEARTBEAT_OK }))).toMatchObject({
      mode: 'watcher',
      heartbeatUrl: HEARTBEAT_OK,
    });
  });

  // Ohne Reset-Adresse kommt schon die zweite Fehlermeldung still an: Das Lebenszeichen lobte einen Meldeweg, der
  // niemanden mehr benachrichtigt.
  it('needs a reset address and names both fields', () => {
    const text = thrownText(() =>
      parseErrorReportEnv(watcher({ [FIELD]: HEARTBEAT_OK, FLOVU_ERROR_REPORT_RESET_URL: '' })),
    );

    expect(text).toContain(FIELD);
    expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
    expect(text).not.toContain('example.invalid');
  });

  it('accepts two checks below the same ping key', () => {
    const env = watcher({
      FLOVU_ERROR_REPORT_URL: `${HOST}/schluessel/fehler/fail`,
      FLOVU_ERROR_REPORT_RESET_URL: `${HOST}/schluessel/fehler`,
      [FIELD]: `${HOST}/schluessel/fehler-leben`,
    });

    expect(parseErrorReportEnv(env)).toMatchObject({
      heartbeatUrl: `${HOST}/schluessel/fehler-leben`,
    });
  });

  it('rejects the check of a report address that signals the failure with an exit code', () => {
    const text = thrownText(() =>
      parseErrorReportEnv(
        watcher({
          FLOVU_ERROR_REPORT_URL: `${URL_OK}/1`,
          [FIELD]: URL_OK,
        }),
      ),
    );

    expect(text).toContain(FIELD);
  });

  // Ein Lebenszeichen an denselben Eintrag stellte einen offenen Alarm jeden Tag wieder auf „in Ordnung“.
  it.each([
    ['the report address', `${URL_OK}/fail`],
    ['the same check without the fail part', URL_OK],
    ['the same check with a slash at the end', `${URL_OK}/`],
    ['the same check in capitals', `${HOST}/ping/7E57E57E`],
    ['the same check with an exit code', `${URL_OK}/0`],
    ['the same check with a query', `${URL_OK}?rid=1`],
    ['the same check with an encoded letter', `${HOST}/ping/%37e57e57e`],
    ['the reset address', RESET_OK],
    ['the reset address with an exit code', `${RESET_OK}/0`],
    ['an address above both checks', `${HOST}/ping`],
    ['an address without a path', `${HOST}/`],
  ])('rejects %s as heartbeat address and names only the field', (_label, url) => {
    const text = thrownText(() => parseErrorReportEnv(watcher({ [FIELD]: url })));

    expect(text).toContain(FIELD);
    expect(text).not.toMatch(/FLOVU_ERROR_REPORT_URL\b/);
    expect(text).not.toContain('example.invalid');
    expect(text).not.toMatch(/7e57e57e/i);
  });

  it.each([
    ['a fail address', `${HOST}/ping/${CONTROL}/fail`],
    ['a start address', `${HOST}/ping/${CONTROL}/start`],
    ['a log address', `${HOST}/ping/${CONTROL}/log/`],
    ['an address with an exit code', `${HOST}/ping/${CONTROL}/1`],
    ['plain http', `http://waechter.example.invalid/ping/${CONTROL}`],
    ['a foreign host', `https://andere.example.invalid/ping/${CONTROL}`],
    ['no address at all', CONTROL],
  ])('rejects %s and names only the field', (_label, url) => {
    const text = thrownText(() => parseErrorReportEnv(watcher({ [FIELD]: url })));

    expect(text).toContain(FIELD);
    expect(text).not.toContain(CONTROL);
    expect(text).not.toContain('example.invalid');
  });

  it.each([
    ['in the log mode', { FLOVU_ERROR_REPORT_MODE: 'log' }],
    ['without a mode', {}],
    ['without a report address', { FLOVU_ERROR_REPORT_MODE: 'watcher' }],
  ] satisfies [string, NodeJS.ProcessEnv][])(
    'refuses to start with a heartbeat address %s',
    (_label, env) => {
      const text = thrownText(() =>
        parseErrorReportEnv({ ...TEST_HOSTS, ...env, [FIELD]: `${HOST}/ping/${CONTROL}` }),
      );

      expect(text).toContain(FIELD);
      expect(text).not.toContain(CONTROL);
    },
  );
});

describe('error report settings: allowed host names', () => {
  const PATH = `/ping/${CONTROL}`;

  function watcherAt(url: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
      FLOVU_ERROR_REPORT_MODE: 'watcher',
      FLOVU_ERROR_REPORT_URL: url,
      ...extra,
    };
  }

  it('accepts the ping host of the watcher by default', () => {
    const url = `https://hc-ping.com${PATH}/fail`;

    expect(parseErrorReportEnv(watcherAt(url))).toMatchObject({
      mode: 'watcher',
      url,
    });
  });

  it('accepts a reset address on the ping host by default', () => {
    const env = watcherAt(`https://hc-ping.com${PATH}/fail`, {
      FLOVU_ERROR_REPORT_RESET_URL: `https://hc-ping.com${PATH}`,
    });

    expect(parseErrorReportEnv(env)).toMatchObject({
      resetUrl: `https://hc-ping.com${PATH}`,
    });
  });

  // Groß geschrieben ist es derselbe Rechner (DNS unterscheidet nicht); verglichen wird der Name, wie die
  // URL ihn liest, und der ist klein geschrieben.
  it('accepts the allowed host written in capitals', () => {
    expect(parseErrorReportEnv(watcherAt(`https://HC-Ping.COM${PATH}`))).toMatchObject({
      mode: 'watcher',
    });
  });

  it.each([
    ['a foreign host', `https://waechter.example.invalid${PATH}`],
    ['the allowed name followed by more labels', `https://hc-ping.com.evil.test${PATH}`],
    ['the allowed name with a trailing dot', `https://hc-ping.com.${PATH}`],
    ['a sub-domain of the allowed name', `https://evil.hc-ping.com${PATH}`],
    ['the allowed name as a suffix', `https://evilhc-ping.com${PATH}`],
    ['the allowed name only in the path', `https://evil.test/hc-ping.com${PATH}`],
    ['the allowed name as a user', `https://hc-ping.com@evil.test${PATH}`],
    ['an explicit port', `https://hc-ping.com:8443${PATH}`],
    ['an IP address', `https://192.0.2.10${PATH}`],
    ['an encoded letter in the path', `https://hc-ping.com${PATH}/%66ail`],
  ])('rejects %s and names only the field', (_label, url) => {
    const text = thrownText(() => parseErrorReportEnv(watcherAt(url)));

    expect(text).toContain('FLOVU_ERROR_REPORT_URL');
    expect(text).not.toContain(CONTROL);
    expect(text).not.toContain('evil');
  });

  // Kodiert sähe die Adresse der Fehlermeldung nicht mehr wie eine aus.
  it('rejects an encoded letter in the reset address as well', () => {
    const text = thrownText(() =>
      parseErrorReportEnv(
        watcherAt(`https://hc-ping.com${PATH}/fail`, {
          FLOVU_ERROR_REPORT_RESET_URL: `https://hc-ping.com${PATH}/%66ail`,
        }),
      ),
    );

    expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
    expect(text).not.toContain(CONTROL);
  });

  it('rejects a foreign host for the reset address as well', () => {
    const text = thrownText(() =>
      parseErrorReportEnv(
        watcherAt(`https://hc-ping.com${PATH}/fail`, {
          FLOVU_ERROR_REPORT_RESET_URL: `https://hc-ping.com.evil.test${PATH}`,
        }),
      ),
    );

    expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
    expect(text).not.toMatch(/FLOVU_ERROR_REPORT_URL\b/);
    expect(text).not.toContain('evil');
  });

  it('takes the list of allowed hosts from the setting, exactly', () => {
    const env = {
      FLOVU_ERROR_REPORT_HOSTS: 'waechter.example.invalid,hc-ping.com',
    };

    expect(
      parseErrorReportEnv(watcherAt(`https://waechter.example.invalid${PATH}`, env)),
    ).toMatchObject({ mode: 'watcher' });
    expect(parseErrorReportEnv(watcherAt(`https://hc-ping.com${PATH}`, env))).toMatchObject({
      mode: 'watcher',
    });
    expect(() => parseErrorReportEnv(watcherAt(`https://example.invalid${PATH}`, env))).toThrow(
      /FLOVU_ERROR_REPORT_URL/,
    );
  });

  // Eine ungültige Liste erlaubt keinen Rechner, auch nicht die Vorgabe: Beide Felder werden genannt.
  it.each([
    ['the report address', {}],
    [
      'the reset address',
      { FLOVU_ERROR_REPORT_RESET_URL: `https://hc-ping.com/ping/${CONTROL}-reset` },
    ],
  ] satisfies [string, NodeJS.ProcessEnv][])(
    'rejects %s when the list of hosts is invalid',
    (_label, extra) => {
      const text = thrownText(() =>
        parseErrorReportEnv(
          watcherAt(`https://hc-ping.com${PATH}/fail`, {
            FLOVU_ERROR_REPORT_HOSTS: 'HC-PING.COM',
            ...extra,
          }),
        ),
      );

      expect(text).toContain('FLOVU_ERROR_REPORT_HOSTS');
      expect(text).toMatch(/FLOVU_ERROR_REPORT_URL\b/);
      if ('FLOVU_ERROR_REPORT_RESET_URL' in extra) {
        expect(text).toContain('FLOVU_ERROR_REPORT_RESET_URL');
      }
      expect(text).not.toContain(CONTROL);
    },
  );

  it('no longer allows the default host once the list is set', () => {
    const env = { FLOVU_ERROR_REPORT_HOSTS: 'waechter.example.invalid' };

    expect(() => parseErrorReportEnv(watcherAt(`https://hc-ping.com${PATH}`, env))).toThrow(
      /FLOVU_ERROR_REPORT_URL/,
    );
  });

  it.each([
    ['a wildcard', '*.example.invalid'],
    ['a port', 'hc-ping.com:443'],
    ['a scheme', 'https://hc-ping.com'],
    ['capitals', 'HC-PING.COM'],
    ['an empty entry', 'hc-ping.com,'],
    ['spaces', 'hc-ping.com, waechter.example.invalid'],
    ['an IP address', '192.0.2.10'],
    ['a single label', 'localhost'],
  ])('rejects a list of hosts with %s and names only the field', (_label, hosts) => {
    const text = thrownText(() =>
      parseErrorReportEnv(
        watcherAt(`https://hc-ping.com${PATH}`, {
          FLOVU_ERROR_REPORT_HOSTS: hosts,
        }),
      ),
    );

    expect(text).toContain('FLOVU_ERROR_REPORT_HOSTS');
    expect(text).not.toContain(CONTROL);
  });
});
