import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TARGETS,
  baseImageFromDockerfile,
  checkImageConfig,
  findForbiddenPaths,
} from './image-check.mjs';

// Prüf-Bausteine für das Ziel `backup` (ADR 0062 D4/D6): Das Sicherungs-Image baut auf dem gepinnten
// PostGIS-Image auf, läuft als dessen Nutzer `postgres`, startet nur das Sicherungsprogramm und enthält
// nichts vom Server, von den Werkzeugen oder den Migrationen.

const root = fileURLToPath(new URL('../..', import.meta.url));

// Die Einstellungen, die `docker image inspect` für das gebaute Ziel `backup` liefert. PG_MAJOR,
// PG_VERSION, PGDATA, der freigegebene Port 5432 und das Volume des Datenverzeichnisses stammen aus dem
// PostGIS-Basis-Image.
const BACKUP_CONFIG = {
  User: 'postgres',
  ExposedPorts: { '5432/tcp': {} },
  Env: [
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/postgresql/17/bin',
    'GOSU_VERSION=1.17',
    'LANG=en_US.utf8',
    'PG_MAJOR=17',
    'PG_VERSION=17.5-1.pgdg110+1',
    'PGDATA=/var/lib/postgresql/data',
    'POSTGIS_MAJOR=3',
    'POSTGIS_VERSION=3.5.2+dfsg-1.pgdg110+1',
    'NODE_ENV=production',
  ],
  Entrypoint: ['node', 'apps/backup/src/main.ts'],
  Cmd: ['serve'],
  Volumes: { '/var/lib/postgresql/data': {} },
  WorkingDir: '/app',
  StopSignal: 'SIGINT',
};

const rules = (violations) => violations.map((v) => v.rule);

describe('TARGETS', () => {
  it('knows the backup target next to app and ops', () => {
    expect([...TARGETS].sort()).toEqual(['app', 'backup', 'ops']);
  });
});

describe('checkImageConfig for target backup', () => {
  it('accepts the settings of the built backup image', () => {
    expect(checkImageConfig(BACKUP_CONFIG, 'backup')).toEqual([]);
  });

  it.each(['postgres', 'postgres:postgres'])('accepts user %s', (user) => {
    expect(checkImageConfig({ ...BACKUP_CONFIG, User: user }, 'backup')).toEqual([]);
  });

  // Das Programm braucht den Nutzer des Datenbank-Images: Ihm gehört /backups im Image.
  it.each(['', 'root', '0', '0:0', 'node', '1000'])('rejects user %j', (user) => {
    expect(rules(checkImageConfig({ ...BACKUP_CONFIG, User: user }, 'backup'))).toEqual(['user']);
  });

  it('rejects a missing user', () => {
    const { User: _unused, ...withoutUser } = BACKUP_CONFIG;
    expect(rules(checkImageConfig(withoutUser, 'backup'))).toEqual(['user']);
  });

  // ADR 0062: kein Port, keine Route. Die Freigabe von 5432/tcp erbt das Ziel vom PostGIS-Basis-Image
  // (D6); eine Dockerfile-Anweisung, die eine geerbte Freigabe zurücknimmt, gibt es nicht. Sie ist nur
  // eine Angabe im Image, kein lauschender Prozess: Im Container läuft kein Postgres, und die
  // Server-Aufstellung veröffentlicht für die Sicherung keinen Port. Geduldet wird deshalb genau diese
  // geerbte Freigabe; jede weitere ist ein Befund. Dass das Ziel selbst kein EXPOSE trägt, prüft
  // backup-target.test.mjs.
  it.each([[undefined], [{}], [{ '5432/tcp': {} }]])('accepts exposed ports %j', (ports) => {
    const { ExposedPorts: _unused, ...rest } = BACKUP_CONFIG;
    const config = ports === undefined ? rest : { ...rest, ExposedPorts: ports };
    expect(checkImageConfig(config, 'backup')).toEqual([]);
  });

  it.each([
    [{ '3000/tcp': {} }],
    [{ '5432/tcp': {}, '8080/tcp': {} }],
    [{ '5432/udp': {} }],
    [{ '80/tcp': {} }],
  ])('rejects exposed ports %j', (ports) => {
    expect(rules(checkImageConfig({ ...BACKUP_CONFIG, ExposedPorts: ports }, 'backup'))).toEqual([
      'ports',
    ]);
  });

  // Ebenso geerbt: das Datenverzeichnis des Basis-Images als Volume; die Server-Aufstellung legt dort
  // einen kleinen tmpfs darüber. /backups ist im Image ein Ordner, das Volume kommt aus der Aufstellung.
  it('rejects every volume except the inherited data folder of the base image', () => {
    for (const volumes of [
      { '/backups': {} },
      { '/var/lib/postgresql/data': {}, '/data': {} },
      { '/app': {} },
    ]) {
      expect(
        rules(checkImageConfig({ ...BACKUP_CONFIG, Volumes: volumes }, 'backup')),
        JSON.stringify(volumes),
      ).toEqual(['volumes']);
    }
  });

  it('accepts the base image variables PG_MAJOR, PG_VERSION and PGDATA', () => {
    expect(
      checkImageConfig(
        {
          ...BACKUP_CONFIG,
          Env: [
            'PG_MAJOR=17',
            'PG_VERSION=17.5',
            'PGDATA=/var/lib/postgresql/data',
            'NODE_ENV=production',
          ],
        },
        'backup',
      ),
    ).toEqual([]);
  });

  // Die Ausnahme gilt nur für die geerbten Angaben des Basis-Images, nicht für das Programm-Image.
  it('keeps rejecting PGDATA in target app', () => {
    const config = {
      User: 'node',
      WorkingDir: '/app',
      Env: ['NODE_ENV=production', 'PGDATA=/var/lib/postgresql/data'],
    };
    expect(checkImageConfig(config, 'app')).toEqual([
      expect.objectContaining({ rule: 'env', name: 'PGDATA' }),
    ]);
  });

  // Datenbank-Zugang und alle Einstellungen des Sicherungsprogramms kommen aus der Umgebung des Servers;
  // im Image steht keine, auch nicht der öffentliche age-Schlüssel oder das Ziel der Ablage.
  it.each([
    'PGHOST',
    'PGPORT',
    'PGUSER',
    'PGPASSWORD',
    'PGDATABASE',
    'PGPASSFILE',
    'PGSERVICEFILE',
    'DATABASE_URL',
    'POSTGRES_PASSWORD',
    'FLOVU_BACKUP_DB_HOST',
    'FLOVU_BACKUP_DB_PASSWORD',
    'FLOVU_BACKUP_PROBE_PASSWORD',
    'FLOVU_BACKUP_AGE_RECIPIENT',
    'FLOVU_BACKUP_STORAGE',
    'FLOVU_BACKUP_S3_BUCKET',
    'FLOVU_BACKUP_S3_ACCESS_KEY_ID',
    'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
    'FLOVU_BACKUP_HEARTBEAT_URL',
    'FLOVU_PG_TLS',
    'FLOVU_PG_TLS_CA_FILE',
  ])('rejects the variable %s', (name) => {
    const config = { ...BACKUP_CONFIG, Env: [...BACKUP_CONFIG.Env, `${name}=x`] };
    expect(checkImageConfig(config, 'backup')).toEqual([
      expect.objectContaining({ rule: 'env', name }),
    ]);
  });

  it('never repeats the value of a variable in its findings', () => {
    const value = `age1${'q'.repeat(58)}`;
    const config = {
      ...BACKUP_CONFIG,
      Env: [...BACKUP_CONFIG.Env, `FLOVU_BACKUP_AGE_RECIPIENT=${value}`],
    };
    const violations = checkImageConfig(config, 'backup');
    expect(violations).toHaveLength(1);
    expect(JSON.stringify(violations)).not.toContain(value);
  });

  it.each([
    [undefined],
    [[]],
    [['docker-entrypoint.sh']],
    [['node', 'apps/api/src/server.ts']],
    [['/bin/sh', '-c', 'node apps/backup/src/main.ts']],
    [['node', '--watch', 'apps/backup/src/main.ts']],
  ])('rejects entrypoint %j', (entrypoint) => {
    const { Entrypoint: _unused, ...rest } = BACKUP_CONFIG;
    const config = entrypoint === undefined ? rest : { ...rest, Entrypoint: entrypoint };
    expect(rules(checkImageConfig(config, 'backup'))).toEqual(['entrypoint']);
  });

  // Ohne Befehl läuft der Zeitplan (ADR 0062 D5); der Befehl des Basis-Images startete Postgres.
  it.each([[undefined], [[]], [['postgres']], [['once', 'serve']]])('rejects command %j', (cmd) => {
    const { Cmd: _unused, ...rest } = BACKUP_CONFIG;
    const config = cmd === undefined ? rest : { ...rest, Cmd: cmd };
    expect(rules(checkImageConfig(config, 'backup'))).toEqual(['cmd']);
  });

  it('requires NODE_ENV=production and no VITEST', () => {
    const env = BACKUP_CONFIG.Env.filter((entry) => !entry.startsWith('NODE_ENV='));
    expect(rules(checkImageConfig({ ...BACKUP_CONFIG, Env: env }, 'backup'))).toEqual(['node_env']);
    expect(
      rules(
        checkImageConfig(
          { ...BACKUP_CONFIG, Env: [...BACKUP_CONFIG.Env, 'VITEST=true'] },
          'backup',
        ),
      ),
    ).toEqual(['vitest']);
  });

  it('reports every violation, not only the first', () => {
    const config = {
      ...BACKUP_CONFIG,
      User: 'root',
      ExposedPorts: { '3000/tcp': {} },
      Entrypoint: ['docker-entrypoint.sh'],
      Cmd: ['postgres'],
    };
    expect(rules(checkImageConfig(config, 'backup')).sort()).toEqual([
      'cmd',
      'entrypoint',
      'ports',
      'user',
    ]);
  });
});

// Die Dateien des Sicherungsprogramms laut Repository, wie sie unter /app im Image liegen.
const programFiles = execFileSync('git', ['ls-files', '-z', '--', 'apps/backup/src'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file !== '' && !/\.test\.ts$/.test(file))
  .map((file) => `/app/${file}`);

// Laufzeit-Pakete an der Wurzel und im Paket des Sicherungsprogramms, wie pnpm sie anlegt.
const RUNTIME_PACKAGES = [
  '/app/node_modules/.modules.yaml',
  '/app/node_modules/.pnpm/@aws-sdk+client-s3@3.1169.0/node_modules/@aws-sdk/client-s3/package.json',
  '/app/node_modules/.pnpm/@aws-sdk+client-s3@3.1169.0/node_modules/@aws-sdk/client-s3/dist-cjs/index.js',
  '/app/node_modules/.pnpm/pg@8.23.1/node_modules/pg/lib/index.js',
  '/app/node_modules/.pnpm/zod@4.6.7/node_modules/zod/package.json',
  '/app/apps/backup/node_modules/pg',
  '/app/apps/backup/node_modules/zod',
  '/app/apps/backup/node_modules/@aws-sdk/client-s3',
];

const MANIFESTS = [
  '/app/package.json',
  '/app/pnpm-lock.yaml',
  '/app/pnpm-workspace.yaml',
  '/app/apps/backup/package.json',
];

describe('findForbiddenPaths for target backup', () => {
  it('allows the program files, the SQL queries, the manifests and the runtime packages', () => {
    expect(programFiles.length).toBeGreaterThan(5);
    expect(programFiles.some((file) => file.endsWith('.sql'))).toBe(true);
    expect(
      findForbiddenPaths([...programFiles, ...MANIFESTS, ...RUNTIME_PACKAGES], 'backup'),
    ).toEqual([]);
  });

  it('rejects tests, test helpers and fixtures of the backup program', () => {
    const tests = [
      '/app/apps/backup/test/config.test.ts',
      '/app/apps/backup/test/helpers/fakes.ts',
      '/app/apps/backup/__fixtures__/imports-core/src/x.ts',
      '/app/apps/backup/src/names.test.ts',
      '/app/apps/backup/src/storage/s3.spec.ts',
      '/app/apps/backup/src/__mocks__/storage.ts',
    ];
    expect(findForbiddenPaths([...programFiles, ...tests], 'backup')).toEqual(tests);
  });

  it('rejects every file of the shared packages, the server, the tablet app and the tools', () => {
    const foreign = [
      '/app/packages/schemas/package.json',
      '/app/packages/schemas/src/index.ts',
      '/app/packages/core/src/order.ts',
      '/app/packages/db/src/client.ts',
      '/app/packages/modules/printing/src/index.ts',
      '/app/apps/api/package.json',
      '/app/apps/api/src/server.ts',
      '/app/apps/api/ops/onboard.ts',
      '/app/apps/api/demo/enable-ts.mjs',
      '/app/apps/web-staff/package.json',
      '/app/apps/web-staff/dist/index.html',
      '/app/apps/web-staff/dist/assets/index-3f9a1c.js',
      '/app/tools/pilot-db/cli.mjs',
      '/app/tools/image-check/cli.mjs',
    ];
    expect(findForbiddenPaths([...programFiles, ...foreign], 'backup')).toEqual(foreign);
  });

  it('rejects migrations, their snapshots, the journal and the drizzle config', () => {
    const migrations = [
      '/app/packages/db/migrations/0001_initial.sql',
      '/app/packages/db/migrations/meta/0001_snapshot.json',
      '/app/packages/db/migrations/meta/_journal.json',
      '/app/packages/db/drizzle.config.ts',
    ];
    expect(findForbiddenPaths([...programFiles, ...migrations], 'backup')).toEqual(migrations);
  });

  it('rejects node_modules of other workspace packages', () => {
    const others = [
      '/app/apps/api/node_modules/fastify/package.json',
      '/app/packages/db/node_modules/pg/package.json',
      '/app/apps/backup/src/node_modules/x/index.js',
    ];
    expect(findForbiddenPaths([...RUNTIME_PACKAGES, ...others], 'backup')).toEqual(others);
  });

  it('rejects development tools in node_modules', () => {
    const tools = [
      '/app/node_modules/typescript/package.json',
      '/app/node_modules/vitest/package.json',
      '/app/node_modules/drizzle-kit/bin.cjs',
      '/app/node_modules/.pnpm/tsx@4.19.0/node_modules/tsx/package.json',
      '/app/apps/backup/node_modules/vitest',
    ];
    expect(findForbiddenPaths([...RUNTIME_PACKAGES, ...tools], 'backup')).toEqual(tools);
  });

  // Die Abfragen des Programms haben einen festen Ort; eine SQL-Datei anderswo ist kein Programmteil.
  it('allows SQL files only directly in the query folder of the program', () => {
    const elsewhere = [
      '/app/apps/backup/src/restore.sql',
      '/app/apps/backup/src/database/sql/nested/x.sql',
      '/app/apps/backup/schema.sql',
    ];
    expect(findForbiddenPaths([...programFiles, ...elsewhere], 'backup')).toEqual(elsewhere);
  });

  it('rejects backups, keys, environment files and hidden files', () => {
    const forbidden = [
      '/app/apps/backup/src/fluvo-fluvo-20261116T010000Z.dump.age',
      '/app/fluvo-2026-11-16.dump',
      '/app/apps/backup/package.json.bak',
      '/app/apps/backup/.env',
      '/app/.env.example',
      '/app/apps/backup/age-identity.key',
      '/app/apps/backup/.npmrc',
      '/app/apps/backup/tsconfig.json',
      '/app/.git/HEAD',
      '/backups/fluvo-fluvo-20261116T010000Z.dump.age',
    ];
    expect(findForbiddenPaths([...programFiles, ...forbidden], 'backup')).toEqual(forbidden);
  });
});

describe('baseImageFromDockerfile for target backup', () => {
  const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');

  it('reads the pinned database image as base of the backup image', () => {
    expect(baseImageFromDockerfile(dockerfile, 'backup')).toMatch(
      /^postgis\/postgis:[^@\s]+@sha256:[0-9a-f]{64}$/,
    );
  });

  it('keeps the Node image as base of app and ops', () => {
    for (const target of ['app', 'ops']) {
      expect(baseImageFromDockerfile(dockerfile, target)).toMatch(
        /^node:24\.[\d.]+-bookworm-slim@sha256:[0-9a-f]{64}$/,
      );
    }
  });

  it('refuses a database image without digest', () => {
    const node = `FROM node:99.9.9@sha256:${'a'.repeat(64)} AS app\n`;
    expect(() =>
      baseImageFromDockerfile(`${node}FROM postgis/postgis:99-9.9 AS backup\n`, 'backup'),
    ).toThrow();
    expect(() => baseImageFromDockerfile(node, 'backup')).toThrow();
  });
});
