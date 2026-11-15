import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dockerEnvironment, exitNotice, silentLogNotice, tlsMountSource } from './serve-env.mjs';

const CALLER = {
  Path: 'C:\\Windows\\system32',
  SystemRoot: 'C:\\Windows',
  USERPROFILE: 'C:\\Users\\erfunden',
  APPDATA: 'C:\\Users\\erfunden\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\erfunden\\AppData\\Local',
  TEMP: 'C:\\Temp',
  PGHOST: 'localhost',
  PGPORT: '5433',
  PGDATABASE: 'fluvo',
  FLUVO_APP_USER: 'fluvo_app',
  FLUVO_APP_PASSWORD: 'erfunden-app',
  FLUVO_MIGRATOR_USER: 'fluvo_migrator',
  FLUVO_MIGRATOR_PASSWORD: 'erfunden-migrator',
  POSTGRES_PASSWORD: 'erfunden-superuser',
  FLUVO_OPERATOR_KEY: 'erfunden-operator',
  DOCKER_HOST: 'tcp://203.0.113.9:2375',
  DOCKER_CONTEXT: 'fremd',
  DOCKER_CONFIG: 'C:\\fremd',
  COMPOSE_PROJECT_NAME: 'fluvo',
};

describe('dockerEnvironment', () => {
  it('keeps what the Docker client needs to run and the named database values', () => {
    expect(dockerEnvironment(CALLER)).toEqual({
      Path: 'C:\\Windows\\system32',
      SystemRoot: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\erfunden',
      APPDATA: 'C:\\Users\\erfunden\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\erfunden\\AppData\\Local',
      TEMP: 'C:\\Temp',
      PGDATABASE: 'fluvo',
      FLUVO_APP_USER: 'fluvo_app',
      FLUVO_APP_PASSWORD: 'erfunden-app',
    });
  });

  it('never hands over migrator, superuser, operator or redirecting Docker values', () => {
    const env = dockerEnvironment(CALLER);
    for (const name of [
      'FLUVO_MIGRATOR_USER',
      'FLUVO_MIGRATOR_PASSWORD',
      'POSTGRES_PASSWORD',
      'FLUVO_OPERATOR_KEY',
      'DOCKER_HOST',
      'DOCKER_CONTEXT',
      'DOCKER_CONFIG',
      'PGHOST',
      'PGPORT',
    ]) {
      expect(env).not.toHaveProperty(name);
    }
  });

  it('passes the log level only when it is set', () => {
    expect(dockerEnvironment({ ...CALLER, FLUVO_LOG_LEVEL: 'debug' })).toMatchObject({
      FLUVO_LOG_LEVEL: 'debug',
    });
    expect(dockerEnvironment({ ...CALLER, FLUVO_LOG_LEVEL: '' })).not.toHaveProperty(
      'FLUVO_LOG_LEVEL',
    );
  });

  it('keeps PATH, HOME and XDG_RUNTIME_DIR on Unix', () => {
    expect(
      dockerEnvironment({ PATH: '/usr/bin', HOME: '/home/x', XDG_RUNTIME_DIR: '/run/user/1000' }),
    ).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/x',
      XDG_RUNTIME_DIR: '/run/user/1000',
    });
  });
});

describe('tlsMountSource', () => {
  it('makes a relative path absolute', () => {
    expect(tlsMountSource('certs/fluvo.pem', '/work')).toEqual({
      ok: true,
      path: resolve('/work', 'certs/fluvo.pem'),
    });
  });

  it('keeps an absolute path', () => {
    const absolute = resolve('/certs/fluvo.pem');
    expect(tlsMountSource(absolute, '/work')).toEqual({ ok: true, path: absolute });
  });

  // Das Komma trennt die Felder von `--mount`; ein Pfad damit könnte weitere Einstellungen einschleusen.
  it.each(['certs/a,readonly=false.pem', 'certs/a".pem'])('rejects %j', (value) => {
    expect(tlsMountSource(value, '/work')).toEqual({ ok: false });
  });
});

describe('exitNotice', () => {
  it.each([0, null])('says nothing after a normal end (%j)', (code) => {
    expect(exitNotice(code, { interrupted: false })).toBeNull();
  });

  it.each([1, 125, 130, 137])('says nothing after Strg+C, whatever the exit code (%j)', (code) => {
    expect(exitNotice(code, { interrupted: true })).toBeNull();
  });

  it.each([1, 125, 127, 137])('names the exit code and where to look (%j)', (code) => {
    const notice = exitNotice(code, { interrupted: false });
    expect(notice).toContain(`Exit-Code ${code}`);
    expect(notice).toContain('Vorrang');
    expect(notice).toContain('FLUVO_LOG_LEVEL');
    expect(notice).toContain('silent');
  });
});

describe('silentLogNotice', () => {
  it.each(['silent', 'SILENT'])('warns before the start when the log level is %s', (level) => {
    expect(silentLogNotice({ FLUVO_LOG_LEVEL: level })).toContain('FLUVO_LOG_LEVEL');
  });

  it.each([{}, { FLUVO_LOG_LEVEL: 'info' }, { FLUVO_LOG_LEVEL: '' }])(
    'says nothing otherwise: %j',
    (env) => {
      expect(silentLogNotice(env)).toBeNull();
    },
  );

  it('never repeats a value', () => {
    expect(silentLogNotice({ FLUVO_LOG_LEVEL: 'silent' })).not.toContain('=silent');
  });
});
