import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertLocalTestDatabase } from '../../packages/db/test/helpers/assert-local-db.ts';
import { checkResetTarget } from '../db-guard/db-guard.mjs';
import { assertReference } from '../image-check/docker.mjs';
import {
  CONTAINER_ENV_NAMES,
  CONTAINER_NAME_PREFIX,
  OWNER_LABEL,
  PLATFORM_LABEL,
  THROWAWAY_DATABASE,
  checkChainEnv,
  createCredentials,
  dockerProcessEnv,
  dockerRunArgs,
  exitCodeFor,
  newContainerName,
  parseDockerPort,
  parseOwnedContainers,
  pinnedPostgisImage,
  selectOrphans,
  servePortFrom,
} from './throwaway-db.mjs';

// Reine Bausteine der Wegwerf-Datenbank: Zugangsdaten, Docker-Aufruf, Umgebung der Prüfkette,
// Lesen der Docker-Ausgaben. Ohne Docker und ohne Netz.

const composeFile = fileURLToPath(new URL('../../docker-compose.yml', import.meta.url));
const HEX = /^[0-9a-f]+$/;
const INIT_SCRIPT = 'C:\\erfunden\\repo\\docker\\postgres\\init\\20-fluvo-roles.sh';
const INIT_TARGET = '/docker-entrypoint-initdb.d/20-fluvo-roles.sh';
const BACKUP_INIT_SCRIPT = 'C:\\erfunden\\repo\\docker\\postgres\\init\\30-fluvo-backup-role.sh';
const BACKUP_INIT_TARGET = '/docker-entrypoint-initdb.d/30-fluvo-backup-role.sh';
const INIT_SCRIPTS = [INIT_SCRIPT, BACKUP_INIT_SCRIPT];
const CREDENTIALS = {
  superuserPassword: 'aa11aa11aa11aa11aa11aa11aa11aa11',
  appPassword: 'bb22bb22bb22bb22bb22bb22bb22bb22',
  migratorPassword: 'cc33cc33cc33cc33cc33cc33cc33cc33',
  backupPassword: 'dd44dd44dd44dd44dd44dd44dd44dd44',
  operatorPassword: 'ee55ee55ee55ee55ee55ee55ee55ee55',
};

// Wert nach einer Option, gleich ob als `--opt wert` oder `--opt=wert`.
function optionValues(args, ...names) {
  const values = [];
  args.forEach((arg, index) => {
    for (const name of names) {
      if (arg === name) values.push(args[index + 1]);
      else if (arg.startsWith(`${name}=`)) values.push(arg.slice(name.length + 1));
    }
  });
  return values;
}

describe('createCredentials', () => {
  it('creates five different hex passwords of at least 128 bit', () => {
    const credentials = createCredentials();
    const values = [
      credentials.superuserPassword,
      credentials.appPassword,
      credentials.migratorPassword,
      credentials.backupPassword,
      credentials.operatorPassword,
    ];
    for (const value of values) {
      expect(value).toMatch(HEX);
      expect(value.length).toBeGreaterThanOrEqual(32);
    }
    expect(new Set(values).size).toBe(5);
  });

  it('creates new passwords on every call', () => {
    const first = createCredentials();
    const second = createCredentials();
    expect(second.superuserPassword).not.toBe(first.superuserPassword);
    expect(second.appPassword).not.toBe(first.appPassword);
    expect(second.migratorPassword).not.toBe(first.migratorPassword);
    expect(second.backupPassword).not.toBe(first.backupPassword);
    expect(second.operatorPassword).not.toBe(first.operatorPassword);
  });

  it('draws at least 16 random bytes for each password from the given source', () => {
    const sizes = [];
    let fill = 0;
    const randomBytes = (size) => {
      sizes.push(size);
      fill += 1;
      return Buffer.alloc(size, fill);
    };
    const credentials = createCredentials(randomBytes);
    expect(sizes.length).toBeGreaterThanOrEqual(5);
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16);
    for (const value of Object.values(credentials)) {
      expect(value).toMatch(HEX);
      expect(value.length).toBeGreaterThanOrEqual(32);
    }
  });
});

describe('THROWAWAY_DATABASE', () => {
  it('passes the reset guard as a test database and never names the pilot', () => {
    expect(THROWAWAY_DATABASE.toLowerCase()).not.toContain('pilot');
    expect(checkResetTarget({ PGDATABASE: THROWAWAY_DATABASE })).toEqual({ ok: true });
    expect(() =>
      assertLocalTestDatabase({ PGHOST: '127.0.0.1', PGDATABASE: THROWAWAY_DATABASE }),
    ).not.toThrow();
  });
});

describe('newContainerName', () => {
  it('is a valid docker reference and different on every call', () => {
    const first = newContainerName();
    const second = newContainerName();
    expect(assertReference(first, 'Container')).toBe(first);
    expect(second).not.toBe(first);
  });
});

describe('pinnedPostgisImage', () => {
  it('takes the same image with tag and digest as the compose file', () => {
    const compose = readFileSync(composeFile, 'utf8');
    const pinned = /^\s*image:\s*(\S+:[^@\s]+@sha256:[0-9a-f]{64})\s*$/m.exec(compose)?.[1];
    expect(pinned).toBeDefined();
    expect(pinnedPostgisImage(compose)).toEqual({ ok: true, image: pinned });
  });

  it('refuses an image without digest', () => {
    const compose = 'services:\n  db:\n    image: postgis/postgis:17-3.5\n';
    expect(pinnedPostgisImage(compose).ok).toBe(false);
  });

  it('refuses a compose text without image', () => {
    expect(pinnedPostgisImage('services:\n  db:\n    restart: no\n').ok).toBe(false);
  });
});

describe('dockerRunArgs', () => {
  const image = `postgis/postgis:17-3.5@sha256:${'0'.repeat(64)}`;
  const args = dockerRunArgs({
    name: 'fluvo-throwaway-db-erfunden',
    image,
    ownerPid: 4242,
    initScripts: INIT_SCRIPTS,
  });

  // Ohne --rm: Scheitert die Einrichtung, bleibt das Protokoll lesbar; entfernt wird ohnehin selbst.
  it('starts a detached container that keeps its log until removed, with the given name and image', () => {
    expect(args[0]).toBe('run');
    expect(args).not.toContain('--rm');
    expect(args.some((arg) => arg === '-d' || arg === '--detach')).toBe(true);
    expect(optionValues(args, '--name')).toEqual(['fluvo-throwaway-db-erfunden']);
    expect(args).toContain(image);
  });

  it('keeps the data directory in memory', () => {
    const tmpfs = optionValues(args, '--tmpfs');
    expect(tmpfs.some((value) => value.split(':')[0] === '/var/lib/postgresql/data')).toBe(true);
  });

  it('publishes the database only on loopback with a free host port', () => {
    expect(optionValues(args, '-p', '--publish')).toEqual(['127.0.0.1::5432']);
  });

  it('labels the container with the owning process', () => {
    expect(optionValues(args, '--label', '-l')).toContain(`${OWNER_LABEL}=4242`);
  });

  it.each([
    [INIT_SCRIPT, INIT_TARGET],
    [BACKUP_INIT_SCRIPT, BACKUP_INIT_TARGET],
  ])('mounts the setup script %s read-only under its own name', (source, target) => {
    const mounts = optionValues(args, '--mount');
    const script = mounts.find((value) => value.includes(`target=${target}`));
    expect(script).toBeDefined();
    const parts = script.split(',');
    expect(parts).toContain('type=bind');
    expect(parts).toContain(`source=${source}`);
    expect(
      parts.some((part) => part === 'readonly' || part === 'ro' || part === 'readonly=true'),
    ).toBe(true);
  });

  it('has no volume, no network and no other mount', () => {
    for (const arg of args) {
      expect(arg === '-v' || arg === '--volume' || arg.startsWith('--volume=')).toBe(false);
      expect(arg === '--network' || arg.startsWith('--network=') || arg === '--net').toBe(false);
    }
    expect(optionValues(args, '--mount')).toHaveLength(2);
  });

  it('passes the container settings by name only, never with a value', () => {
    const passed = optionValues(args, '-e', '--env');
    expect([...passed].sort()).toEqual([...CONTAINER_ENV_NAMES].sort());
    for (const value of passed) expect(value).not.toContain('=');
    expect(args.some((arg) => arg.startsWith('--env-file'))).toBe(false);
  });
});

describe('CONTAINER_ENV_NAMES', () => {
  // Das Einrichtungs-Skript der Betreiber-Rolle (ADR 0069 A) liest Name und Passwort im Container.
  it('passes the operator role name and password into the container', () => {
    expect(CONTAINER_ENV_NAMES).toContain('FLOVU_OPERATOR_USER');
    expect(CONTAINER_ENV_NAMES).toContain('FLOVU_OPERATOR_PASSWORD');
  });
});

describe('dockerProcessEnv', () => {
  const parent = {
    PATH: '/erfunden/bin',
    DOCKER_HOST: 'tcp://erfunden.invalid:2375',
    docker_context: 'erfunden',
  };
  const env = dockerProcessEnv(parent, { credentials: CREDENTIALS, database: THROWAWAY_DATABASE });

  it('gives docker the values the container reads by name', () => {
    expect(env).toMatchObject({
      POSTGRES_PASSWORD: CREDENTIALS.superuserPassword,
      FLOVU_DB_NAME: THROWAWAY_DATABASE,
      FLOVU_APP_USER: 'fluvo_app',
      FLOVU_APP_PASSWORD: CREDENTIALS.appPassword,
      FLOVU_MIGRATOR_USER: 'fluvo_migrator',
      FLOVU_MIGRATOR_PASSWORD: CREDENTIALS.migratorPassword,
      FLOVU_BACKUP_USER: 'fluvo_backup',
      FLOVU_BACKUP_PASSWORD: CREDENTIALS.backupPassword,
      FLOVU_OPERATOR_USER: 'fluvo_operator',
      FLOVU_OPERATOR_PASSWORD: CREDENTIALS.operatorPassword,
    });
    for (const name of CONTAINER_ENV_NAMES) expect(env[name]).toBeTruthy();
  });

  it('drops every DOCKER_ override and keeps the rest', () => {
    expect(Object.keys(env).some((name) => name.toUpperCase().startsWith('DOCKER_'))).toBe(false);
    expect(env.PATH).toBe('/erfunden/bin');
  });

  it('leaves the given environment untouched', () => {
    expect(parent).toEqual({
      PATH: '/erfunden/bin',
      DOCKER_HOST: 'tcp://erfunden.invalid:2375',
      docker_context: 'erfunden',
    });
  });
});

describe('checkChainEnv', () => {
  const parent = {
    PATH: '/erfunden/bin',
    HOME: '/erfunden/home',
    PGHOST: 'db.erfunden.invalid',
    PGPORT: '5432',
    PGDATABASE: 'fluvo',
    PGUSER: 'erfunden',
    PGPASSWORD: 'erfunden-altes-passwort',
    PGPASSFILE: '/erfunden/pgpass',
    PGSERVICEFILE: '/erfunden/pg_service.conf',
    Pgsslmode: 'disable',
    COMPOSE_PROJECT_NAME: 'fluvo-pilot',
    DOCKER_HOST: 'tcp://erfunden.invalid:2375',
    FLOVU_APP_USER: 'alter_app',
    FLOVU_APP_PASSWORD: 'erfunden-alt-app',
    FLOVU_MIGRATOR_USER: 'alter_migrator',
    FLOVU_MIGRATOR_PASSWORD: 'erfunden-alt-migrator',
    POSTGRES_PASSWORD: 'erfunden-alt-superuser',
    FLOVU_BACKUP_PASSWORD: 'erfunden-alt-backup',
    FLOVU_OPERATOR_PASSWORD: 'erfunden-alt-operator',
  };
  const env = checkChainEnv(parent, {
    port: 55001,
    credentials: CREDENTIALS,
    database: THROWAWAY_DATABASE,
  });

  it('sets the eleven connection values to the throwaway database', () => {
    expect(env).toMatchObject({
      PGHOST: '127.0.0.1',
      PGPORT: '55001',
      PGDATABASE: THROWAWAY_DATABASE,
      FLOVU_APP_USER: 'fluvo_app',
      FLOVU_APP_PASSWORD: CREDENTIALS.appPassword,
      FLOVU_MIGRATOR_USER: 'fluvo_migrator',
      FLOVU_MIGRATOR_PASSWORD: CREDENTIALS.migratorPassword,
      FLOVU_BACKUP_USER: 'fluvo_backup',
      FLOVU_BACKUP_PASSWORD: CREDENTIALS.backupPassword,
      FLOVU_OPERATOR_USER: 'fluvo_operator',
      FLOVU_OPERATOR_PASSWORD: CREDENTIALS.operatorPassword,
    });
  });

  it('removes every other PG value, in any letter case', () => {
    const pg = Object.keys(env).filter((name) => name.toUpperCase().startsWith('PG'));
    expect(pg.sort()).toEqual(['PGDATABASE', 'PGHOST', 'PGPORT']);
  });

  it('removes the compose project, docker overrides and the superuser password', () => {
    expect(env).not.toHaveProperty('COMPOSE_PROJECT_NAME');
    expect(Object.keys(env).some((name) => name.toUpperCase().startsWith('DOCKER_'))).toBe(false);
    expect(Object.values(env)).not.toContain(CREDENTIALS.superuserPassword);
    expect(Object.values(env)).not.toContain('erfunden-alt-superuser');
  });

  it('carries none of the old database values', () => {
    for (const old of [
      'db.erfunden.invalid',
      'erfunden-altes-passwort',
      'alter_app',
      'erfunden-alt-app',
      'alter_migrator',
      'erfunden-alt-migrator',
      'erfunden-alt-backup',
      'erfunden-alt-operator',
    ]) {
      expect(Object.values(env)).not.toContain(old);
    }
  });

  it('removes values under the old setting names too, so they cannot point elsewhere (ADR 0063)', () => {
    const withOld = checkChainEnv(
      { ...parent, FLUVO_DB_NAME: 'fluvo_pilot', FLUVO_APP_PASSWORD: 'erfunden-ganz-alt' },
      { port: 55001, credentials: CREDENTIALS, database: THROWAWAY_DATABASE },
    );
    expect(Object.keys(withOld).filter((name) => name.startsWith('FLUVO_'))).toEqual([]);
  });

  it('keeps unrelated variables', () => {
    expect(env.PATH).toBe('/erfunden/bin');
    expect(env.HOME).toBe('/erfunden/home');
  });

  it('keeps the end-to-end port, so two runs can share one machine', () => {
    const withPort = checkChainEnv(
      {
        ...parent,
        FLOVU_E2E_PORT: '4199',
        FLOVU_E2E_DATABASE: 'fluvo_pilot',
        FLOVU_PORT: '4178',
        FLOVU_E2E_PORTX: '1',
      },
      { port: 55001, credentials: CREDENTIALS, database: THROWAWAY_DATABASE },
    );
    expect(withPort.FLOVU_E2E_PORT).toBe('4199');
    // Nur genau dieser Name kommt durch, kein anderer FLOVU_E2E_-Wert.
    expect(withPort).not.toHaveProperty('FLOVU_E2E_DATABASE');
    expect(withPort).not.toHaveProperty('FLOVU_PORT');
    expect(withPort).not.toHaveProperty('FLOVU_E2E_PORTX');
    expect(withPort.PGHOST).toBe('127.0.0.1');
  });

  it('hands on the port of the app only when one is given', () => {
    const options = { port: 55001, credentials: CREDENTIALS, database: THROWAWAY_DATABASE };
    expect(checkChainEnv(parent, { ...options, servePort: '3100' }).FLOVU_PORT).toBe('3100');
    expect(checkChainEnv(parent, options)).not.toHaveProperty('FLOVU_PORT');
  });

  it('passes the reset guard of the database tests', () => {
    expect(checkResetTarget(env)).toEqual({ ok: true });
    expect(() => assertLocalTestDatabase(env)).not.toThrow();
  });
});

describe('servePortFrom', () => {
  const SERVING = [
    'serve:e2e:env',
    'serve:printer:env',
    'serve:callbacks:env',
    'serve:betreiber:env',
  ];

  it.each(SERVING)('takes the port of the caller for %s', (script) => {
    expect(servePortFrom({ FLOVU_PORT: '3100' }, script)).toEqual({ ok: true, port: '3100' });
  });

  it.each([{}, { FLOVU_PORT: '' }])('leaves the port to the server without a value: %j', (env) => {
    expect(servePortFrom(env, 'serve:e2e:env')).toEqual({ ok: true, port: undefined });
  });

  it.each(['check', 'test:e2e', 'test:db', 'demo:voice'])(
    'ignores the port for %s, which serves no app',
    (script) => {
      expect(servePortFrom({ FLOVU_PORT: 'erfunden' }, script)).toEqual({
        ok: true,
        port: undefined,
      });
    },
  );

  it.each(['1', '65535'])('accepts the edge %s', (value) => {
    expect(servePortFrom({ FLOVU_PORT: value }, 'serve:e2e:env')).toMatchObject({ ok: true });
  });

  it.each(['0', '65536', '-1', '3e3', '0x1052', ' 3100', '3100;erfunden', 'erfunden'])(
    'refuses %j and names the setting, never the value',
    (value) => {
      const result = servePortFrom({ FLOVU_PORT: value }, 'serve:e2e:env');
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('FLOVU_PORT muss eine Portnummer von 1 bis 65535 sein.');
    },
  );
});

describe('parseDockerPort', () => {
  it('reads the loopback port', () => {
    expect(parseDockerPort('127.0.0.1:55001\n')).toEqual({ ok: true, port: 55001 });
  });

  it('reads IPv4 and IPv6 loopback lines, also with Windows line ends', () => {
    expect(parseDockerPort('127.0.0.1:55001\r\n[::1]:55001\r\n')).toEqual({
      ok: true,
      port: 55001,
    });
  });

  it('refuses a binding to every address', () => {
    expect(parseDockerPort('0.0.0.0:55001\n').ok).toBe(false);
    expect(parseDockerPort('127.0.0.1:55001\n[::]:55001\n').ok).toBe(false);
    expect(parseDockerPort('0.0.0.0:55001\n127.0.0.1:55001\n').ok).toBe(false);
  });

  it('refuses a binding to another address', () => {
    expect(parseDockerPort('192.0.2.10:55001\n').ok).toBe(false);
  });

  it('refuses empty or unreadable output', () => {
    expect(parseDockerPort('').ok).toBe(false);
    expect(parseDockerPort('127.0.0.1:abc\n').ok).toBe(false);
    expect(parseDockerPort('127.0.0.1:0\n').ok).toBe(false);
  });

  it('refuses output without an IPv4 loopback line', () => {
    expect(parseDockerPort('[::1]:55001\n').ok).toBe(false);
  });
});

describe('parseOwnedContainers', () => {
  it('reads name and owning process per line', () => {
    expect(
      parseOwnedContainers('fluvo-throwaway-db-aaa\t4242\r\nfluvo-throwaway-db-bbb\t5151\n\n'),
    ).toEqual([
      { name: 'fluvo-throwaway-db-aaa', ownerPid: 4242 },
      { name: 'fluvo-throwaway-db-bbb', ownerPid: 5151 },
    ]);
  });

  it('skips lines without a readable process', () => {
    expect(parseOwnedContainers('fluvo-throwaway-db-aaa\t\nfluvo-throwaway-db-bbb\tabc\n')).toEqual(
      [],
    );
  });
});

describe('selectOrphans', () => {
  const containers = [
    { name: 'fluvo-throwaway-db-own', ownerPid: 1000 },
    { name: 'fluvo-throwaway-db-dead', ownerPid: 4242 },
    { name: 'fluvo-throwaway-db-alive', ownerPid: 5151 },
    { name: 'fluvo-throwaway-db-dead-too', ownerPid: 6262 },
  ];
  const alive = new Set([1000, 5151]);

  it('picks the containers whose owning process is gone', () => {
    expect(selectOrphans(containers, { ownPid: 1000, isAlive: (pid) => alive.has(pid) })).toEqual([
      'fluvo-throwaway-db-dead',
      'fluvo-throwaway-db-dead-too',
    ]);
  });

  it('never picks its own container, even if its process looks gone', () => {
    expect(selectOrphans(containers, { ownPid: 1000, isAlive: () => false })).not.toContain(
      'fluvo-throwaway-db-own',
    );
  });

  it('picks nothing while every owner lives', () => {
    expect(selectOrphans(containers, { ownPid: 1000, isAlive: () => true })).toEqual([]);
  });

  it('never picks a container without the tool prefix, even with the label', () => {
    const foreign = [
      { name: 'fremder-container', ownerPid: 4242 },
      { name: 'x-fluvo-throwaway-db-aaa', ownerPid: 4242 },
      { name: `${CONTAINER_NAME_PREFIX}aaa`, ownerPid: 4242 },
    ];
    expect(selectOrphans(foreign, { ownPid: 1000, isAlive: () => false })).toEqual([
      `${CONTAINER_NAME_PREFIX}aaa`,
    ]);
  });
});

describe('dockerRunArgs platform label', () => {
  it('labels the container with the given platform', () => {
    const args = dockerRunArgs({
      name: 'fluvo-throwaway-db-erfunden',
      image: `postgis/postgis:17-3.5@sha256:${'0'.repeat(64)}`,
      ownerPid: 4242,
      initScripts: INIT_SCRIPTS,
      platform: 'erfunden-os',
    });
    expect(optionValues(args, '--label', '-l')).toContain(`${PLATFORM_LABEL}=erfunden-os`);
  });
});

describe('exitCodeFor', () => {
  it('passes 0 to 255 through', () => {
    expect(exitCodeFor(0)).toBe(0);
    expect(exitCodeFor(3)).toBe(3);
    expect(exitCodeFor(255)).toBe(255);
  });

  it('never turns a missing or out-of-range code into success', () => {
    // 256 und der Windows-Code für Strg+C erschienen in einer POSIX-Shell modulo 256.
    for (const code of [null, undefined, -1, 256, 512, 3221225786]) {
      expect(exitCodeFor(code)).not.toBe(0);
      expect(exitCodeFor(code)).toBeGreaterThan(0);
      expect(exitCodeFor(code)).toBeLessThanOrEqual(255);
    }
  });
});

describe('checkChainEnv and NODE_OPTIONS', () => {
  const run = (nodeOptions, name = 'NODE_OPTIONS') =>
    checkChainEnv(
      { PATH: '/erfunden/bin', [name]: nodeOptions },
      { port: 55001, credentials: CREDENTIALS, database: THROWAWAY_DATABASE },
    );

  it('drops every option that loads an environment file and keeps the rest', () => {
    const env = run(
      '--max-old-space-size=4096 --env-file=.env --env-file-if-exists=.env.local --env-file .env --require ./erfunden.cjs',
    );
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size=4096 --require ./erfunden.cjs');
  });

  it('removes NODE_OPTIONS when nothing else is left, in any letter case', () => {
    const env = run('--env-file=.env', 'Node_Options');
    expect(Object.keys(env).some((name) => name.toUpperCase() === 'NODE_OPTIONS')).toBe(false);
  });

  it('keeps NODE_OPTIONS untouched without an environment file option', () => {
    expect(run('--max-old-space-size=4096').NODE_OPTIONS).toBe('--max-old-space-size=4096');
  });
});
