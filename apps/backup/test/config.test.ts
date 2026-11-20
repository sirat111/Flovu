import { describe, expect, it } from 'vitest';
import {
  loadConfig,
  loadDecryptConfig,
  loadFetchConfig,
  serveProblems,
  type BackupConfig,
} from '../src/config.ts';

// Die Umgebung ist eine Systemgrenze: Fehlt etwas oder passt es nicht, startet der Container nicht
// und nennt nur Variablennamen und Regel — nie den Wert, denn darunter sind Passwörter und die
// Melde-Adresse (ADR 0062 D3, D5).

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_TWICE = BECH32 + BECH32;
// Formal gültiger age-Empfänger (Muster, keine echte Prüfsumme): `age1` + 58 Zeichen Bech32.
const RECIPIENT = `age1${BECH32_TWICE.slice(0, 58)}`;

type Env = Record<string, string | undefined>;

const LOCAL_ONLY: Env = {
  FLOVU_BACKUP_DB_HOST: 'db',
  FLOVU_BACKUP_DB_NAME: 'fluvo',
  FLOVU_BACKUP_DB_PASSWORD: 'example-db-pw',
  FLOVU_BACKUP_PROBE_HOST: 'backup-probe-db',
  FLOVU_BACKUP_PROBE_PASSWORD: 'example-probe-pw',
  FLOVU_BACKUP_AGE_RECIPIENT: RECIPIENT,
  FLOVU_BACKUP_STORAGE: 'local-only',
};

const S3: Env = {
  ...LOCAL_ONLY,
  FLOVU_BACKUP_STORAGE: 's3',
  FLOVU_BACKUP_S3_ENDPOINT: 'https://s3.example.invalid',
  FLOVU_BACKUP_S3_REGION: 'eu-test-1',
  FLOVU_BACKUP_S3_BUCKET: 'fluvo-test-bucket',
  FLOVU_BACKUP_S3_ACCESS_KEY_ID: 'EXAMPLEACCESSKEY',
  FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: 'example-s3-key',
};

const DAY = 86_400;

function configOf(env: Env): BackupConfig {
  const result = loadConfig(env);
  if (!result.ok) throw new Error(`expected a valid config, got: ${result.problems.join(' | ')}`);
  return result.config;
}

function problemsOf(env: Env): string[] {
  const result = loadConfig(env);
  if (result.ok) throw new Error('expected config problems, got a valid config');
  return result.problems;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Ein Problem nennt die Variable als ganzes Wort (FLOVU_BACKUP_DB_PORT ist nicht ..._PROBE_PORT). */
function mentions(problems: readonly string[], name: string): boolean {
  const word = new RegExp(`(?<![A-Z0-9_])${escapeRegExp(name)}(?![A-Z0-9_])`);
  return problems.some((p) => word.test(p));
}

function expectProblemFor(env: Env, name: string): void {
  const problems = problemsOf(env);
  expect(mentions(problems, name), `no problem names ${name}: ${problems.join(' | ')}`).toBe(true);
}

describe('loadConfig: defaults', () => {
  it('fills every optional setting with its documented default', () => {
    expect(configOf(LOCAL_ONLY)).toEqual({
      source: {
        host: 'db',
        port: 5432,
        database: 'fluvo',
        user: 'fluvo_backup',
        password: 'example-db-pw',
        tls: { mode: 'off' },
      },
      probe: {
        host: 'backup-probe-db',
        port: 5432,
        user: 'postgres',
        password: 'example-probe-pw',
      },
      recipient: RECIPIENT,
      dir: '/backups',
      schedule: { intervalSeconds: 24 * 3600, anchorSecondsOfDay: 3600 },
      retention: { lockSeconds: 14 * DAY, keepSeconds: 30 * DAY, maxSeconds: 30 * DAY },
      storage: { kind: 'local-only' },
      heartbeat: { kind: 'off' },
      register: { heartbeat: { kind: 'off' }, alarmSeconds: 15 * 60 },
      lockWaitSeconds: 1800,
    } satisfies BackupConfig);
  });

  // COMPLIANCE als Standard: die Sperre kann niemand vorzeitig aufheben, auch nicht mit dem Schlüssel
  // des Servers — gegen genau diesen Angreifer schützt der zweite Ort.
  it('fills the s3 defaults: empty prefix, virtual-hosted style, compliance lock', () => {
    expect(configOf(S3).storage).toEqual({
      kind: 's3',
      endpoint: 'https://s3.example.invalid',
      region: 'eu-test-1',
      bucket: 'fluvo-test-bucket',
      prefix: '',
      accessKeyId: 'EXAMPLEACCESSKEY',
      secretAccessKey: 'example-s3-key',
      forcePathStyle: false,
      lockMode: 'COMPLIANCE',
    });
  });
});

describe('loadConfig: explicit values', () => {
  it('converts hours, days and the time of day into seconds', () => {
    const config = configOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_DB_PORT: '6543',
      FLOVU_BACKUP_DB_USER: 'backup_reader',
      FLOVU_BACKUP_PROBE_PORT: '6544',
      FLOVU_BACKUP_PROBE_USER: 'probe_admin',
      FLOVU_BACKUP_DIR: '/var/lib/fluvo-backups',
      FLOVU_BACKUP_INTERVAL_HOURS: '6',
      FLOVU_BACKUP_AT: '23:59',
      FLOVU_BACKUP_LOCK_DAYS: '7',
      FLOVU_BACKUP_KEEP_DAYS: '10',
      FLOVU_BACKUP_MAX_DAYS: '20',
      FLOVU_BACKUP_LOCK_WAIT_SECONDS: '60',
    });
    expect(config.source.port).toBe(6543);
    expect(config.source.user).toBe('backup_reader');
    expect(config.probe.port).toBe(6544);
    expect(config.probe.user).toBe('probe_admin');
    expect(config.dir).toBe('/var/lib/fluvo-backups');
    expect(config.schedule).toEqual({
      intervalSeconds: 6 * 3600,
      anchorSecondsOfDay: 23 * 3600 + 59 * 60,
    });
    expect(config.retention).toEqual({
      lockSeconds: 7 * DAY,
      keepSeconds: 10 * DAY,
      maxSeconds: 20 * DAY,
    });
    expect(config.lockWaitSeconds).toBe(60);
  });

  it('accepts the bounds of the ranges', () => {
    const low = configOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_DB_PORT: '1',
      FLOVU_BACKUP_INTERVAL_HOURS: '1',
      FLOVU_BACKUP_AT: '00:00',
      FLOVU_BACKUP_LOCK_WAIT_SECONDS: '1',
    });
    expect(low.source.port).toBe(1);
    expect(low.schedule).toEqual({ intervalSeconds: 3600, anchorSecondsOfDay: 0 });
    expect(low.lockWaitSeconds).toBe(1);

    const high = configOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_PROBE_PORT: '65535',
      FLOVU_BACKUP_INTERVAL_HOURS: '168',
      FLOVU_BACKUP_LOCK_WAIT_SECONDS: '86400',
    });
    expect(high.probe.port).toBe(65535);
    expect(high.schedule.intervalSeconds).toBe(168 * 3600);
    expect(high.lockWaitSeconds).toBe(86_400);
  });

  it('reads the s3 options for path style, lock mode and prefix', () => {
    const storage = configOf({
      ...S3,
      FLOVU_BACKUP_S3_PREFIX: 'fluvo/test-server/',
      FLOVU_BACKUP_S3_PATH_STYLE: 'true',
      FLOVU_BACKUP_S3_LOCK_MODE: 'COMPLIANCE',
    }).storage;
    expect(storage).toMatchObject({
      kind: 's3',
      prefix: 'fluvo/test-server/',
      forcePathStyle: true,
      lockMode: 'COMPLIANCE',
    });
  });

  it('reads an explicit false path style', () => {
    expect(configOf({ ...S3, FLOVU_BACKUP_S3_PATH_STYLE: 'false' }).storage).toMatchObject({
      forcePathStyle: false,
    });
  });

  it('accepts a database name with underscores up to 63 characters', () => {
    expect(configOf({ ...LOCAL_ONLY, FLOVU_BACKUP_DB_NAME: 'fluvo_pilot' }).source.database).toBe(
      'fluvo_pilot',
    );
    const longest = `f${'x'.repeat(62)}`;
    expect(configOf({ ...LOCAL_ONLY, FLOVU_BACKUP_DB_NAME: longest }).source.database).toBe(
      longest,
    );
    expect(configOf({ ...LOCAL_ONLY, FLOVU_BACKUP_DB_NAME: '_fluvo2' }).source.database).toBe(
      '_fluvo2',
    );
  });
});

describe('loadConfig: required settings', () => {
  const REQUIRED = [
    'FLOVU_BACKUP_DB_HOST',
    'FLOVU_BACKUP_DB_NAME',
    'FLOVU_BACKUP_DB_PASSWORD',
    'FLOVU_BACKUP_PROBE_HOST',
    'FLOVU_BACKUP_PROBE_PASSWORD',
    'FLOVU_BACKUP_AGE_RECIPIENT',
    'FLOVU_BACKUP_STORAGE',
  ];

  it.each(REQUIRED)('reports %s when it is missing', (name) => {
    expectProblemFor({ ...LOCAL_ONLY, [name]: undefined }, name);
  });

  it.each(REQUIRED)('treats an empty %s like a missing one', (name) => {
    expectProblemFor({ ...LOCAL_ONLY, [name]: '' }, name);
  });

  it('has no default storage: without FLOVU_BACKUP_STORAGE the container does not start', () => {
    const { FLOVU_BACKUP_STORAGE: _storage, ...withoutStorage } = LOCAL_ONLY;
    expectProblemFor(withoutStorage, 'FLOVU_BACKUP_STORAGE');
  });

  it('treats an empty optional setting like a missing one and uses the default', () => {
    const config = configOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_DB_PORT: '',
      FLOVU_BACKUP_DB_USER: '',
      FLOVU_BACKUP_DIR: '',
      FLOVU_BACKUP_AT: '',
      FLOVU_BACKUP_HEARTBEAT_URL: '',
    });
    expect(config.source.port).toBe(5432);
    expect(config.source.user).toBe('fluvo_backup');
    expect(config.dir).toBe('/backups');
    expect(config.schedule.anchorSecondsOfDay).toBe(3600);
    expect(config.heartbeat).toEqual({ kind: 'off' });
  });

  it('reports every problem at once, not only the first', () => {
    const problems = problemsOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_DB_HOST: undefined,
      FLOVU_BACKUP_PROBE_PASSWORD: undefined,
      FLOVU_BACKUP_DB_PORT: 'not-a-port',
    });
    expect(mentions(problems, 'FLOVU_BACKUP_DB_HOST')).toBe(true);
    expect(mentions(problems, 'FLOVU_BACKUP_PROBE_PASSWORD')).toBe(true);
    expect(mentions(problems, 'FLOVU_BACKUP_DB_PORT')).toBe(true);
  });

  it('rejects an unknown storage kind', () => {
    expectProblemFor({ ...LOCAL_ONLY, FLOVU_BACKUP_STORAGE: 'ftp' }, 'FLOVU_BACKUP_STORAGE');
  });
});

describe('loadConfig: s3 storage', () => {
  const S3_REQUIRED = [
    'FLOVU_BACKUP_S3_ENDPOINT',
    'FLOVU_BACKUP_S3_REGION',
    'FLOVU_BACKUP_S3_BUCKET',
    'FLOVU_BACKUP_S3_ACCESS_KEY_ID',
    'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
  ];

  it.each(S3_REQUIRED)('requires %s when the storage is s3', (name) => {
    expectProblemFor({ ...S3, [name]: undefined }, name);
  });

  it.each(S3_REQUIRED)('treats an empty %s like a missing one', (name) => {
    expectProblemFor({ ...S3, [name]: '' }, name);
  });

  it('does not require any s3 setting for local-only storage', () => {
    expect(configOf(LOCAL_ONLY).storage).toEqual({ kind: 'local-only' });
  });

  it.each([
    'http://s3.example.invalid',
    's3.example.invalid',
    'ftp://s3.example.invalid',
    'not a url',
  ])('requires an https endpoint, not %s', (endpoint) => {
    expectProblemFor({ ...S3, FLOVU_BACKUP_S3_ENDPOINT: endpoint }, 'FLOVU_BACKUP_S3_ENDPOINT');
  });

  it.each(['fluvo', '/fluvo/', 'fluvo/../other/', '../fluvo/', 'fluvo test/', '.fluvo/'])(
    'rejects the s3 prefix %j',
    (prefix) => {
      expectProblemFor({ ...S3, FLOVU_BACKUP_S3_PREFIX: prefix }, 'FLOVU_BACKUP_S3_PREFIX');
    },
  );

  it.each(['fluvo/', 'fluvo/test-server/', 'Fluvo_2026.backups/daily/'])(
    'accepts the s3 prefix %j',
    (prefix) => {
      expect(configOf({ ...S3, FLOVU_BACKUP_S3_PREFIX: prefix }).storage).toMatchObject({ prefix });
    },
  );

  it.each(['yes', '1', 'TRUE '])('rejects the path style value %j', (value) => {
    expectProblemFor({ ...S3, FLOVU_BACKUP_S3_PATH_STYLE: value }, 'FLOVU_BACKUP_S3_PATH_STYLE');
  });

  it.each(['governance', 'LEGAL_HOLD', 'NONE'])('rejects the lock mode %j', (value) => {
    expectProblemFor({ ...S3, FLOVU_BACKUP_S3_LOCK_MODE: value }, 'FLOVU_BACKUP_S3_LOCK_MODE');
  });
});

// Schieber des Löschregisters (ADR 0066 Abschnitt 7): eigener Check beim Wächter, weil er jede Minute meldet und
// die Sicherung einmal am Tag; Alarm, wenn ein Eintrag länger als die Schwelle nicht abgelegt ist.
describe('loadConfig: deletion register', () => {
  const OK_URL = 'https://heartbeat.example.invalid/ping/register-token';
  const FAIL_URL = 'https://heartbeat.example.invalid/ping/register-token/fail';

  it('takes both register addresses and a threshold in minutes', () => {
    expect(
      configOf({
        ...S3,
        FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: OK_URL,
        FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: FAIL_URL,
        FLOVU_BACKUP_REGISTER_ALARM_MINUTES: '30',
      }).register,
    ).toEqual({
      heartbeat: { kind: 'http', okUrl: OK_URL, failUrl: FAIL_URL },
      alarmSeconds: 1800,
    });
  });

  it('requires both register addresses or none, each with https', () => {
    expectProblemFor(
      { ...S3, FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: OK_URL },
      'FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL',
    );
    expectProblemFor(
      { ...S3, FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: FAIL_URL },
      'FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL',
    );
    expectProblemFor(
      {
        ...S3,
        FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: 'http://heartbeat.example.invalid/x',
        FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: FAIL_URL,
      },
      'FLOVU_BACKUP_REGISTER_HEARTBEAT_URL',
    );
  });

  it('accepts a threshold between 2 minutes and a day only', () => {
    for (const bad of ['1', '1441', 'viel', '-5']) {
      expectProblemFor(
        { ...S3, FLOVU_BACKUP_REGISTER_ALARM_MINUTES: bad },
        'FLOVU_BACKUP_REGISTER_ALARM_MINUTES',
      );
    }
    expect(
      configOf({ ...S3, FLOVU_BACKUP_REGISTER_ALARM_MINUTES: '2' }).register.alarmSeconds,
    ).toBe(120);
  });

  // Ohne eigenen Wächter merkte niemand, dass eine Löschung den zweiten Ort nie erreicht: Wer bei s3 den Zeitplan
  // startet, braucht die Adressen; die Sicherung vor einem Deploy (`once`) und local-only nicht.
  it('requires the register addresses for serve with s3, and only there', () => {
    expect(serveProblems(configOf(S3))).toEqual([
      'FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: Pflicht bei s3 für den Zeitplan (serve)',
    ]);
    expect(serveProblems(configOf(LOCAL_ONLY))).toEqual([]);
    expect(
      serveProblems(
        configOf({
          ...S3,
          FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: OK_URL,
          FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: FAIL_URL,
        }),
      ),
    ).toEqual([]);
  });

  it('never repeats a register address in a problem', () => {
    const text = problemsOf({
      ...S3,
      FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: 'http://heartbeat.example.invalid/register-secret-token',
    }).join(' | ');
    expect(text).not.toContain('register-secret-token');
  });
});

describe('loadConfig: heartbeat', () => {
  const OK_URL = 'https://heartbeat.example.invalid/ping/test-token';

  it('is off without FLOVU_BACKUP_HEARTBEAT_URL', () => {
    expect(configOf(LOCAL_ONLY).heartbeat).toEqual({ kind: 'off' });
  });

  // Die Adresse für „gescheitert“ hängt vom Wächter-Dienst ab; geraten, ginge die Meldung ins Leere.
  it('requires the failure address together with the heartbeat address', () => {
    expectProblemFor(
      { ...LOCAL_ONLY, FLOVU_BACKUP_HEARTBEAT_URL: OK_URL },
      'FLOVU_BACKUP_HEARTBEAT_FAIL_URL',
    );
  });

  it('uses an explicit failure address', () => {
    expect(
      configOf({
        ...LOCAL_ONLY,
        FLOVU_BACKUP_HEARTBEAT_URL: OK_URL,
        FLOVU_BACKUP_HEARTBEAT_FAIL_URL: 'https://heartbeat.example.invalid/failed/test-token',
      }).heartbeat,
    ).toEqual({
      kind: 'http',
      okUrl: OK_URL,
      failUrl: 'https://heartbeat.example.invalid/failed/test-token',
    });
  });

  it.each(['http://heartbeat.example.invalid/ping', 'heartbeat.example.invalid/ping', 'not a url'])(
    'requires an https heartbeat address, not %s',
    (url) => {
      expectProblemFor(
        {
          ...LOCAL_ONLY,
          FLOVU_BACKUP_HEARTBEAT_URL: url,
          FLOVU_BACKUP_HEARTBEAT_FAIL_URL: 'https://heartbeat.example.invalid/fail',
        },
        'FLOVU_BACKUP_HEARTBEAT_URL',
      );
    },
  );

  it('requires an https failure address', () => {
    expectProblemFor(
      {
        ...LOCAL_ONLY,
        FLOVU_BACKUP_HEARTBEAT_URL: OK_URL,
        FLOVU_BACKUP_HEARTBEAT_FAIL_URL: 'http://heartbeat.example.invalid/fail',
      },
      'FLOVU_BACKUP_HEARTBEAT_FAIL_URL',
    );
  });

  it('rejects a failure address without a heartbeat address', () => {
    expectProblemFor(
      { ...LOCAL_ONLY, FLOVU_BACKUP_HEARTBEAT_FAIL_URL: 'https://heartbeat.example.invalid/fail' },
      'FLOVU_BACKUP_HEARTBEAT_FAIL_URL',
    );
  });
});

describe('loadConfig: retention rule lock < keep <= max', () => {
  it('accepts keep equal to max', () => {
    expect(
      configOf({
        ...LOCAL_ONLY,
        FLOVU_BACKUP_LOCK_DAYS: '5',
        FLOVU_BACKUP_KEEP_DAYS: '20',
        FLOVU_BACKUP_MAX_DAYS: '20',
      }).retention,
    ).toEqual({ lockSeconds: 5 * DAY, keepSeconds: 20 * DAY, maxSeconds: 20 * DAY });
  });

  it('rejects a lock as long as the retention', () => {
    const problems = problemsOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_LOCK_DAYS: '30',
      FLOVU_BACKUP_KEEP_DAYS: '30',
    });
    expect(mentions(problems, 'FLOVU_BACKUP_LOCK_DAYS')).toBe(true);
    expect(mentions(problems, 'FLOVU_BACKUP_KEEP_DAYS')).toBe(true);
  });

  it('rejects a lock longer than the retention', () => {
    const problems = problemsOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_LOCK_DAYS: '20',
      FLOVU_BACKUP_KEEP_DAYS: '10',
    });
    expect(mentions(problems, 'FLOVU_BACKUP_LOCK_DAYS')).toBe(true);
    expect(mentions(problems, 'FLOVU_BACKUP_KEEP_DAYS')).toBe(true);
  });

  it('rejects a retention longer than the maximum', () => {
    const problems = problemsOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_KEEP_DAYS: '31',
      FLOVU_BACKUP_MAX_DAYS: '30',
    });
    expect(mentions(problems, 'FLOVU_BACKUP_KEEP_DAYS')).toBe(true);
    expect(mentions(problems, 'FLOVU_BACKUP_MAX_DAYS')).toBe(true);
  });

  it.each(['FLOVU_BACKUP_LOCK_DAYS', 'FLOVU_BACKUP_KEEP_DAYS', 'FLOVU_BACKUP_MAX_DAYS'])(
    'requires %s to be a whole number of at least one',
    (name) => {
      for (const value of ['0', '-3', '1.5', 'thirty']) {
        expectProblemFor({ ...LOCAL_ONLY, [name]: value }, name);
      }
    },
  );
});

describe('loadConfig: value rules', () => {
  it.each(['FLOVU_BACKUP_DB_PORT', 'FLOVU_BACKUP_PROBE_PORT'])(
    'requires %s to be a port 1-65535',
    (name) => {
      for (const value of ['0', '65536', '-1', '54.32', 'abc', '5432x']) {
        expectProblemFor({ ...LOCAL_ONLY, [name]: value }, name);
      }
    },
  );

  it.each(['0', '169', '1.5', '-24', 'daily'])('rejects the interval %j hours', (value) => {
    expectProblemFor(
      { ...LOCAL_ONLY, FLOVU_BACKUP_INTERVAL_HOURS: value },
      'FLOVU_BACKUP_INTERVAL_HOURS',
    );
  });

  it.each(['24:00', '1:00', '01:60', '0100', '01:00:00', '1am', '-1:00'])(
    'rejects the time of day %j',
    (value) => {
      expectProblemFor({ ...LOCAL_ONLY, FLOVU_BACKUP_AT: value }, 'FLOVU_BACKUP_AT');
    },
  );

  it.each(['0', '86401', '2.5', 'half an hour'])('rejects the lock wait %j seconds', (value) => {
    expectProblemFor(
      { ...LOCAL_ONLY, FLOVU_BACKUP_LOCK_WAIT_SECONDS: value },
      'FLOVU_BACKUP_LOCK_WAIT_SECONDS',
    );
  });

  it.each([
    ['too short', `age1${BECH32_TWICE.slice(0, 57)}`],
    ['too long', `age1${BECH32_TWICE.slice(0, 59)}`],
    ['with a character outside bech32', `age1b${BECH32_TWICE.slice(0, 57)}`],
    ['in upper case', `AGE1${BECH32_TWICE.slice(0, 58).toUpperCase()}`],
    ['as an ssh key', 'ssh-ed25519 AAAAexample'],
    ['as a private key', `AGE-SECRET-KEY-1${BECH32_TWICE.slice(0, 58).toUpperCase()}`],
  ])('rejects an age recipient %s', (_case, value) => {
    expectProblemFor(
      { ...LOCAL_ONLY, FLOVU_BACKUP_AGE_RECIPIENT: value },
      'FLOVU_BACKUP_AGE_RECIPIENT',
    );
  });

  it.each(['Fluvo', '1fluvo', 'fluvo-pilot', 'fluvo pilot', 'fluvo;drop', `f${'x'.repeat(63)}`])(
    'rejects the database name %j',
    (value) => {
      expectProblemFor({ ...LOCAL_ONLY, FLOVU_BACKUP_DB_NAME: value }, 'FLOVU_BACKUP_DB_NAME');
    },
  );

  it.each(['backups', './backups', '/backups/../etc', '/../backups', '/backups/..'])(
    'rejects the backup folder %j',
    (value) => {
      expectProblemFor({ ...LOCAL_ONLY, FLOVU_BACKUP_DIR: value }, 'FLOVU_BACKUP_DIR');
    },
  );
});

describe('loadConfig: problems never contain values', () => {
  // Erkennbare Werte, die in keinem Problem-Text auftauchen dürfen.
  const MARKERS = {
    dbPw: 'leakdbpw71f3',
    probePw: 'leakprobepw29a',
    accessKeyId: 'LEAKACCESSID4D1E',
    s3Key: 'leaks3key88b0',
    endpoint: 'leakendpoint3e7c',
    okToken: 'leakoktoken5a61',
    failToken: 'leakfailtoken0d94',
    privateKey: 'LEAKPRIVATEKEY6B2F',
    prefix: 'leakprefix9c0e',
    host: 'leakhost1a7d',
  };

  it('names variables and rules, but no password, key or address', () => {
    const problems = problemsOf({
      FLOVU_BACKUP_DB_HOST: MARKERS.host,
      FLOVU_BACKUP_DB_NAME: 'Not-A-Valid-Name',
      FLOVU_BACKUP_DB_PASSWORD: MARKERS.dbPw,
      FLOVU_BACKUP_DB_PORT: '99999',
      FLOVU_BACKUP_PROBE_HOST: 'backup-probe-db',
      FLOVU_BACKUP_PROBE_PASSWORD: MARKERS.probePw,
      FLOVU_BACKUP_AGE_RECIPIENT: `AGE-SECRET-KEY-1${MARKERS.privateKey}`,
      FLOVU_BACKUP_STORAGE: 's3',
      FLOVU_BACKUP_S3_ENDPOINT: `http://${MARKERS.endpoint}.example.invalid`,
      FLOVU_BACKUP_S3_ACCESS_KEY_ID: MARKERS.accessKeyId,
      FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: MARKERS.s3Key,
      FLOVU_BACKUP_S3_PREFIX: `/${MARKERS.prefix}`,
      FLOVU_BACKUP_HEARTBEAT_URL: `http://heartbeat.example.invalid/ping/${MARKERS.okToken}`,
      FLOVU_BACKUP_HEARTBEAT_FAIL_URL: `http://heartbeat.example.invalid/fail/${MARKERS.failToken}`,
      FLOVU_BACKUP_LOCK_DAYS: '40',
    });

    // Gegenprobe: die Konfiguration ist an vielen Stellen falsch, es gibt also etwas zu melden.
    for (const name of [
      'FLOVU_BACKUP_DB_NAME',
      'FLOVU_BACKUP_DB_PORT',
      'FLOVU_BACKUP_AGE_RECIPIENT',
      'FLOVU_BACKUP_S3_ENDPOINT',
      'FLOVU_BACKUP_S3_REGION',
      'FLOVU_BACKUP_S3_BUCKET',
      'FLOVU_BACKUP_S3_PREFIX',
      'FLOVU_BACKUP_HEARTBEAT_URL',
      'FLOVU_BACKUP_HEARTBEAT_FAIL_URL',
      'FLOVU_BACKUP_LOCK_DAYS',
    ]) {
      expect(mentions(problems, name), `no problem names ${name}`).toBe(true);
    }

    const text = problems.join('\n');
    for (const marker of Object.values(MARKERS)) {
      expect(text).not.toContain(marker);
    }
    expect(text).not.toContain('Not-A-Valid-Name');
    expect(text).not.toContain('99999');
    expect(text).not.toContain('heartbeat.example.invalid');
  });

  it('does not repeat a recipient that looks like a private key', () => {
    const text = problemsOf({
      ...LOCAL_ONLY,
      FLOVU_BACKUP_AGE_RECIPIENT: `AGE-SECRET-KEY-1${MARKERS.privateKey}`,
    }).join('\n');
    expect(text).not.toContain(MARKERS.privateKey);
  });
});

// Öffnen einer Sicherung im Ernstfall braucht nur den Ordner: Es darf nicht an Zugängen zu Datenbank,
// Probe oder Speicher scheitern, die es nie benutzt.
describe('loadDecryptConfig', () => {
  it('needs nothing but the folder and uses the default folder without any setting', () => {
    expect(loadDecryptConfig({})).toEqual({ ok: true, dir: '/backups' });
  });

  it('reads the folder', () => {
    expect(loadDecryptConfig({ FLOVU_BACKUP_DIR: '/srv/restore' })).toEqual({
      ok: true,
      dir: '/srv/restore',
    });
  });

  it('ignores invalid settings it does not use', () => {
    expect(
      loadDecryptConfig({
        FLOVU_BACKUP_DB_PORT: 'not-a-port',
        FLOVU_BACKUP_STORAGE: 'tape',
        FLOVU_BACKUP_AGE_RECIPIENT: 'not-a-recipient',
        FLOVU_BACKUP_LOCK_DAYS: '40',
        FLOVU_BACKUP_DIR: '/backups',
      }),
    ).toEqual({ ok: true, dir: '/backups' });
  });

  it.each(['backups', '/backups/../etc'])(
    'rejects the folder %j with name and rule only',
    (value) => {
      const result = loadDecryptConfig({ FLOVU_BACKUP_DIR: value });
      expect(result.ok).toBe(false);
      const problems = result.ok ? [] : result.problems;
      expect(mentions(problems, 'FLOVU_BACKUP_DIR')).toBe(true);
      expect(problems.join('\n')).not.toContain(value);
    },
  );

  it('stops on an old setting name like every other start', () => {
    const result = loadDecryptConfig({ FLUVO_BACKUP_DIR: '/backups' });
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.problems).toEqual([expect.stringContaining('FLUVO_BACKUP_DIR')]);
  });
});

// Holen vom zweiten Ort im Ernstfall: Ordner und Ort des Speichers aus der Umgebung, der Lese-Zugang
// nie — der kommt nur über stdin. Datenbank, Probe und der Zugang des Servers spielen keine Rolle.
describe('loadFetchConfig', () => {
  const LOCATION: Env = {
    FLOVU_BACKUP_S3_ENDPOINT: 'https://s3.example.invalid',
    FLOVU_BACKUP_S3_REGION: 'eu-test-1',
    FLOVU_BACKUP_S3_BUCKET: 'fluvo-test-bucket',
  };

  it('needs only the location of the storage and uses the default folder', () => {
    expect(loadFetchConfig(LOCATION)).toEqual({
      ok: true,
      config: {
        dir: '/backups',
        storage: {
          endpoint: 'https://s3.example.invalid',
          region: 'eu-test-1',
          bucket: 'fluvo-test-bucket',
          prefix: '',
          forcePathStyle: false,
        },
      },
    });
  });

  it('reads folder, prefix and path style', () => {
    const result = loadFetchConfig({
      ...LOCATION,
      FLOVU_BACKUP_DIR: '/srv/restore',
      FLOVU_BACKUP_S3_PREFIX: 'test-server/',
      FLOVU_BACKUP_S3_PATH_STYLE: 'true',
    });
    expect(result).toEqual({
      ok: true,
      config: {
        dir: '/srv/restore',
        storage: {
          endpoint: 'https://s3.example.invalid',
          region: 'eu-test-1',
          bucket: 'fluvo-test-bucket',
          prefix: 'test-server/',
          forcePathStyle: true,
        },
      },
    });
  });

  it('never takes the access of the server, and ignores settings it does not use', () => {
    const result = loadFetchConfig({
      ...LOCATION,
      FLOVU_BACKUP_S3_ACCESS_KEY_ID: 'SERVERKEYID4716',
      FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: 'Server-Geheim-4717',
      FLOVU_BACKUP_STORAGE: 'local-only',
      FLOVU_BACKUP_DB_PORT: 'not-a-port',
      FLOVU_BACKUP_AGE_RECIPIENT: 'not-a-recipient',
      FLOVU_BACKUP_LOCK_DAYS: '40',
    });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/SERVERKEYID4716|Server-Geheim-4717/);
  });

  it('names every missing part of the location at once', () => {
    const result = loadFetchConfig({});
    expect(result.ok).toBe(false);
    const problems = result.ok ? [] : result.problems;
    for (const name of [
      'FLOVU_BACKUP_S3_ENDPOINT',
      'FLOVU_BACKUP_S3_REGION',
      'FLOVU_BACKUP_S3_BUCKET',
    ]) {
      expect(mentions(problems, name)).toBe(true);
    }
    expect(problems).toHaveLength(3);
  });

  it.each([
    ['FLOVU_BACKUP_S3_ENDPOINT', 'http://s3.example.invalid'],
    ['FLOVU_BACKUP_S3_PREFIX', '../elsewhere/'],
    ['FLOVU_BACKUP_S3_PATH_STYLE', 'yes'],
    ['FLOVU_BACKUP_DIR', 'backups'],
  ])('rejects %s=%j with name and rule only', (name, value) => {
    const result = loadFetchConfig({ ...LOCATION, [name]: value });
    expect(result.ok).toBe(false);
    const problems = result.ok ? [] : result.problems;
    expect(mentions(problems, name)).toBe(true);
    expect(problems.join('\n')).not.toContain(value);
  });

  it('stops on an old setting name like every other start', () => {
    const result = loadFetchConfig({ ...LOCATION, FLUVO_BACKUP_S3_BUCKET: 'fluvo-test-bucket' });
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.problems).toEqual([
      expect.stringContaining('FLUVO_BACKUP_S3_BUCKET'),
    ]);
  });
});
