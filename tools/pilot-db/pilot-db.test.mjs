import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  backupFileName,
  checkBackupDir,
  checkPilotEnvironment,
  createBackupFile,
  dropRestoreDatabaseCommand,
  newestBackupName,
  parseSecurityCatalogue,
  pgDumpCommand,
  pgRestoreCommand,
  pgRestoreListCommand,
  pgRestoreReadAllCommand,
  psqlCommand,
  resolveRestoreFile,
  restoreTargetName,
  summarizeToolError,
} from './pilot-db.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const NOW = new Date('2026-11-11T14:30:05.123Z');

describe('checkBackupDir', () => {
  const repoRoot = 'C:\\Users\\someone\\code\\fluvo';
  const outside = 'C:\\Users\\someone\\fluvo-sicherung';
  // Ordner mit `.git`: das Repo selbst und ein zweites Repo daneben.
  const gitFolders = new Set([repoRoot.toLowerCase(), 'c:\\users\\someone\\code\\fluvo-pilot']);
  const options = (kinds, extra = {}) => ({
    repoRoot,
    platform: 'win32',
    kind: (p) => kinds[p] ?? 'missing',
    realpath: (p) => p,
    hasGitAt: (p) => gitFolders.has(p.toLowerCase()),
    cloudRoots: [],
    systemDrive: 'C:',
    ...extra,
  });

  it('accepts an existing absolute directory outside any repository', () => {
    expect(checkBackupDir(outside, options({ [outside]: 'directory' }))).toEqual({
      ok: true,
      dir: outside,
    });
  });

  // Unter Windows 11 Home lässt sich nur das Systemlaufwerk verschlüsseln.
  it('on Windows accepts only the system drive, in any letter case', () => {
    const lower = 'c:\\Users\\someone\\fluvo-sicherung';
    expect(checkBackupDir(lower, options({ [lower]: 'directory' })).ok).toBe(true);
    const other = 'D:\\fluvo-sicherung';
    const result = checkBackupDir(other, options({ [other]: 'directory' }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Systemlaufwerk');
    const viaLink = 'C:\\Users\\someone\\link-auf-d';
    expect(
      checkBackupDir(
        viaLink,
        options({ [viaLink]: 'directory' }, { realpath: (p) => (p === viaLink ? other : p) }),
      ).ok,
    ).toBe(false);
    expect(
      checkBackupDir(outside, options({ [outside]: 'directory' }, { systemDrive: undefined })).ok,
    ).toBe(false);
  });

  it('rejects a missing value, a relative path and a missing directory', () => {
    expect(checkBackupDir(undefined, options({})).ok).toBe(false);
    expect(checkBackupDir('', options({})).ok).toBe(false);
    expect(checkBackupDir('backups', options({ backups: 'directory' })).ok).toBe(false);
    expect(checkBackupDir(outside, options({})).ok).toBe(false);
  });

  it('rejects a path that is a file, not a directory', () => {
    expect(checkBackupDir(outside, options({ [outside]: 'file' })).ok).toBe(false);
  });

  it('rejects the repo itself and anything inside it, regardless of letter case on Windows', () => {
    const inside = 'c:\\USERS\\someone\\Code\\FLUVO\\backups';
    expect(checkBackupDir(inside, options({ [inside]: 'directory' })).ok).toBe(false);
    expect(checkBackupDir(repoRoot, options({ [repoRoot]: 'directory' })).ok).toBe(false);
  });

  it('rejects a folder inside any other git repository, found from the real path upwards', () => {
    const inOtherRepo = 'C:\\Users\\someone\\code\\fluvo-pilot\\sicherung';
    expect(checkBackupDir(inOtherRepo, options({ [inOtherRepo]: 'directory' })).ok).toBe(false);
    // Eine Verknüpfung außerhalb, deren Ziel im Repo liegt.
    const link = 'C:\\Users\\someone\\link';
    const target = 'C:\\Users\\someone\\code\\fluvo\\docs';
    expect(
      checkBackupDir(
        link,
        options({ [link]: 'directory' }, { realpath: (p) => (p === link ? target : p) }),
      ).ok,
    ).toBe(false);
  });

  it('accepts a sibling whose name only starts like the repo folder', () => {
    const sibling = 'C:\\Users\\someone\\code\\fluvo-sicherung';
    expect(checkBackupDir(sibling, options({ [sibling]: 'directory' })).ok).toBe(true);
  });

  it('rejects device paths and network shares', () => {
    for (const dir of [
      '\\\\?\\C:\\Sicherung',
      '\\\\.\\C:\\Sicherung',
      '\\\\server\\share\\sicherung',
    ]) {
      expect(checkBackupDir(dir, options({ [dir]: 'directory' })).ok).toBe(false);
    }
  });

  it('rejects a folder synchronised by OneDrive', () => {
    const synced = 'C:\\Users\\someone\\OneDrive\\Sicherung';
    const result = checkBackupDir(
      synced,
      options({ [synced]: 'directory' }, { cloudRoots: ['C:\\Users\\someone\\OneDrive'] }),
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('OneDrive');
  });

  it('returns the real path, so that writing and reading use what was checked', () => {
    const link = 'C:\\Users\\someone\\sicherung-link';
    const real = 'C:\\Users\\someone\\fluvo-sicherung';
    const result = checkBackupDir(
      link,
      options({ [link]: 'directory' }, { realpath: (p) => (p === link ? real : p) }),
    );
    expect(result).toEqual({ ok: true, dir: real });
  });

  it('stops when the real path cannot be determined instead of falling back to the given one', () => {
    const result = checkBackupDir(
      outside,
      options(
        { [outside]: 'directory' },
        {
          realpath: () => {
            throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
          },
        },
      ),
    );
    expect(result.ok).toBe(false);
  });
});

describe('checkPilotEnvironment', () => {
  it('accepts only a pilot database inside a pilot compose project', () => {
    expect(
      checkPilotEnvironment({ PGDATABASE: 'fluvo_pilot', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).ok,
    ).toBe(true);
  });

  it('rejects the development database, a missing project name and a non-pilot project', () => {
    expect(
      checkPilotEnvironment({ PGDATABASE: 'fluvo', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).ok,
    ).toBe(false);
    expect(checkPilotEnvironment({ PGDATABASE: 'fluvo_pilot' }).ok).toBe(false);
    expect(
      checkPilotEnvironment({ PGDATABASE: 'fluvo_pilot', COMPOSE_PROJECT_NAME: 'fluvo' }).ok,
    ).toBe(false);
  });
});

describe('backup and restore names', () => {
  it('names the file after the database and the UTC time of the injected clock', () => {
    expect(backupFileName('fluvo_pilot', NOW)).toBe('fluvo_pilot-20261111T143005Z.dump');
  });

  it('refuses a database name that is not a plain identifier', () => {
    expect(() => backupFileName('fluvo_pilot; drop', NOW)).toThrow();
    expect(() => backupFileName('../fluvo', NOW)).toThrow();
  });

  it('derives a new restore database name with "pilot" from the injected clock', () => {
    expect(restoreTargetName(NOW)).toBe('fluvo_pilot_restore_20261111_143005');
  });

  it('picks the newest backup of the given database only', () => {
    const names = [
      'fluvo_pilot-20261110T080000Z.dump',
      'fluvo_pilot-20261111T143005Z.dump',
      'fluvo_pilot_old-20261231T000000Z.dump',
      'notes.txt',
    ];
    expect(newestBackupName(names, 'fluvo_pilot', NOW)).toBe('fluvo_pilot-20261111T143005Z.dump');
    expect(newestBackupName(['other-20261111T143005Z.dump'], 'fluvo_pilot', NOW)).toBeUndefined();
  });

  it('never picks an unfinished .partial file or a backup stamped in the future', () => {
    const names = [
      'fluvo_pilot-20261110T080000Z.dump',
      'fluvo_pilot-20261111T143000Z.dump.partial',
      'fluvo_pilot-20261111T150000Z.dump',
      'fluvo_pilot-20991231T000000Z.dump',
    ];
    expect(newestBackupName(names, 'fluvo_pilot', NOW)).toBe('fluvo_pilot-20261110T080000Z.dump');
  });
});

describe('resolveRestoreFile', () => {
  const file = (name) => ({ name, kind: 'file' });
  const entries = [
    file('fluvo_pilot-20261110T080000Z.dump'),
    file('fluvo_pilot-20261111T143005Z.dump'),
    file('fremd.dump'),
    { name: 'fluvo_pilot-20261111T090000Z.dump', kind: 'symlink' },
  ];
  const options = { database: 'fluvo_pilot', entries, now: NOW };

  it('takes the newest backup without an argument', () => {
    expect(resolveRestoreFile(undefined, options)).toEqual({
      ok: true,
      name: 'fluvo_pilot-20261111T143005Z.dump',
    });
  });

  it('accepts a named backup of this database from the backup folder', () => {
    expect(resolveRestoreFile('fluvo_pilot-20261110T080000Z.dump', options).ok).toBe(true);
  });

  it('rejects paths, foreign names, missing files, links and future stamps', () => {
    for (const argument of [
      'C:\\anderswo\\fluvo_pilot-20261110T080000Z.dump',
      '..\\fluvo_pilot-20261110T080000Z.dump',
      'fremd.dump',
      'fluvo_pilot-20251231T000000Z.dump',
      'fluvo_pilot-20261111T090000Z.dump',
    ]) {
      expect(resolveRestoreFile(argument, options).ok).toBe(false);
    }
    const future = { ...options, entries: [...entries, file('fluvo_pilot-20991231T000000Z.dump')] };
    expect(resolveRestoreFile('fluvo_pilot-20991231T000000Z.dump', future).ok).toBe(false);
  });

  it('skips a link when choosing the newest backup', () => {
    const linkNewest = [
      file('fluvo_pilot-20261110T080000Z.dump'),
      { name: 'fluvo_pilot-20261111T143005Z.dump', kind: 'symlink' },
    ];
    expect(resolveRestoreFile(undefined, { ...options, entries: linkNewest })).toEqual({
      ok: true,
      name: 'fluvo_pilot-20261110T080000Z.dump',
    });
  });
});

describe('createBackupFile', () => {
  let dir;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('never overwrites an existing file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'fluvo-backup-test-'));
    const path = join(dir, 'fluvo_pilot-20261111T143005Z.dump');
    writeFileSync(path, 'earlier backup');
    await expect(createBackupFile(path)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(readFileSync(path, 'utf8')).toBe('earlier backup');
  });

  it('creates a new file readable only by the owner', async () => {
    const calls = [];
    await createBackupFile('x.dump', (...args) => {
      calls.push(args);
      return Promise.resolve('handle');
    });
    expect(calls).toEqual([['x.dump', 'wx', 0o600]]);
  });
});

describe('docker commands', () => {
  const commands = [
    pgDumpCommand('fluvo_pilot'),
    pgRestoreListCommand(),
    pgRestoreReadAllCommand(),
    pgRestoreCommand('fluvo_pilot_restore_20261111_143005'),
    dropRestoreDatabaseCommand('fluvo_pilot_restore_20261111_143005'),
    psqlCommand({
      user: 'fluvo_app',
      database: 'fluvo_pilot_restore_20261111_143005',
      variables: { target: 'x' },
    }),
  ];

  it('are argument arrays for docker compose exec without a shell', () => {
    for (const { command, args } of commands) {
      expect(command).toBe('docker');
      expect(Array.isArray(args)).toBe(true);
      expect(args.slice(0, 4)).toEqual(['compose', 'exec', '-T', 'db']);
      for (const arg of args) {
        expect(typeof arg).toBe('string');
        expect(arg).not.toMatch(/\s/);
      }
    }
  });

  it('dumps as the container superuser in custom format, the database as its own argument', () => {
    const { args } = pgDumpCommand('fluvo_pilot');
    expect(args).toEqual([
      'compose',
      'exec',
      '-T',
      'db',
      'pg_dump',
      '-U',
      'postgres',
      '-Fc',
      '-d',
      'fluvo_pilot',
    ]);
  });

  it('reads the whole archive once to prove it is complete', () => {
    expect(pgRestoreReadAllCommand().args).toEqual([
      'compose',
      'exec',
      '-T',
      'db',
      'pg_restore',
      '-f',
      '/dev/null',
    ]);
  });

  it('restores from stdin and stops at the first error', () => {
    const { args } = pgRestoreCommand('fluvo_pilot_restore_20261111_143005');
    expect(args).toContain('--exit-on-error');
    expect(args).toContain('postgres');
    expect(args.at(-1)).toBe('fluvo_pilot_restore_20261111_143005');
  });

  it('drops only restore databases', () => {
    expect(dropRestoreDatabaseCommand('fluvo_pilot_restore_20261111_143005').args).toContain(
      'target=fluvo_pilot_restore_20261111_143005',
    );
    expect(() => dropRestoreDatabaseCommand('fluvo_pilot')).toThrow();
    expect(() => dropRestoreDatabaseCommand('fluvo')).toThrow();
  });

  it('passes psql values as variables, never inside the SQL text', () => {
    const { args } = psqlCommand({
      user: 'fluvo_app',
      database: 'd',
      variables: { target: 'fluvo_pilot_restore_x' },
    });
    expect(args).toContain('ON_ERROR_STOP=1');
    const index = args.indexOf('target=fluvo_pilot_restore_x');
    expect(index).toBeGreaterThan(0);
    expect(args[index - 1]).toBe('-v');
  });

  it('refuse unsafe identifiers', () => {
    expect(() => pgDumpCommand('fluvo pilot')).toThrow();
    expect(() => pgRestoreCommand('x;y')).toThrow();
    expect(() =>
      psqlCommand({ user: 'fluvo_app', database: 'd', variables: { target: 'a b' } }),
    ).toThrow();
  });
});

describe('parseSecurityCatalogue', () => {
  it('reads the psql line', () => {
    expect(
      parseSecurityCatalogue(
        '0|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
      ),
    ).toEqual({
      unsealed: 0,
      total: 34,
      privileged: false,
      superuserOwned: 0,
      appOwned: 0,
      orderEventsPrivileges: 'INSERT,SELECT',
      orderEventsColumnPrivileges: '',
      tenantsPrivileges: 'SELECT',
      tenantsColumnPrivileges:
        'area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE',
      unsealedNames: [],
    });
  });

  it('rejects anything that is not exactly the expected shape', () => {
    for (const text of [
      '',
      '0|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE',
      'x|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|',
      '0|34|maybe|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|',
      '0|1.5|f|0|0|||||',
      '0|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE||extra',
    ]) {
      expect(() => parseSecurityCatalogue(text)).toThrow();
    }
  });
});

describe('summarizeToolError', () => {
  it('keeps only the first error line and hides quoted values and detail lines', () => {
    const stderr = [
      'pg_restore: while PROCESSING TOC:',
      'pg_restore: error: could not execute query: ERROR:  duplicate key value violates unique constraint "customers_phone_uq"',
      'DETAIL:  Key (phone)=(+49 30 23125 001) already exists.',
      'CONTEXT:  COPY customers, line 1: "Erika Beispiel\t+49 30 23125 001"',
    ].join('\n');
    const summary = summarizeToolError(stderr);
    expect(summary).toContain('duplicate key value');
    expect(summary).not.toContain('23125');
    expect(summary).not.toContain('Erika');
    expect(summary).not.toContain('customers_phone_uq');
  });

  it('cuts the line at the first quote, so embedded quotes cannot let values through', () => {
    const summary = summarizeToolError(
      'psql: error: ERROR:  invalid input "ab"c Erika" for type uuid\n',
    );
    expect(summary).toContain('invalid input');
    expect(summary).not.toContain('Erika');
    expect(summary).not.toContain('ab');
  });

  it('returns nothing when there is no error line', () => {
    expect(summarizeToolError('NOTICE:  irrelevant\n')).toBe('');
  });
});

describe('pilot-db cli', () => {
  // Der Kindprozess darf nie ein echtes Docker erreichen: PATH zeigt auf einen leeren Ordner (fehlt PATH
  // ganz, nimmt Node unter Windows den PATH des Elternprozesses), und das Arbeitsverzeichnis enthält
  // weder docker-compose.yml noch .env.
  const run = (args, values) => {
    const empty = mkdtempSync(join(tmpdir(), 'fluvo-pilot-db-cli-'));
    try {
      const env = { ...values, PATH: empty };
      if (process.env.SystemRoot !== undefined) env.SystemRoot = process.env.SystemRoot;
      return spawnSync(process.execPath, [cli, ...args], { cwd: empty, env, encoding: 'utf8' });
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  };
  const pilot = { PGDATABASE: 'fluvo_pilot', COMPOSE_PROJECT_NAME: 'fluvo-pilot' };

  it('refuses a backup folder inside the repo before calling docker', () => {
    const result = run(['backup'], { ...pilot, FLOVU_BACKUP_DIR: join(root, 'docs') });
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
    expect(result.stderr).toContain('Abbruch');
    expect(result.stderr).toContain('FLOVU_BACKUP_DIR');
  });

  it('refuses to back up a development database', () => {
    const result = run(['backup'], { PGDATABASE: 'fluvo', FLOVU_BACKUP_DIR: tmpdir() });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Abbruch');
  });

  it('refuses an unknown command', () => {
    expect(run(['wipe'], pilot).status).not.toBe(0);
  });
});
