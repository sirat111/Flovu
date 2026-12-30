import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CREATE_RESTORE_DATABASE_SQL,
  DROP_RESTORE_DATABASE_SQL,
  GRANT_RESTORE_DATABASE_SQL,
  LIST_DATABASES_SQL,
  MIGRATION_STATE_SQL,
  OWNERSHIP_SQL,
  SECURITY_CATALOGUE_SQL,
  TENANT_CONTEXT_PROBE_SQL,
} from './pilot-db.mjs';
import { backup, restoreCheck } from './workflow.mjs';

// Die Abläufe mit einem aufzeichnenden Ersatz für Docker: jeder Aufruf wird festgehalten und
// bekommt eine vorbereitete Antwort. So lässt sich die Reihenfolge prüfen, ohne eine Datenbank.

const repoRoot = realpathSync.native(fileURLToPath(new URL('../..', import.meta.url)));
const NOW = new Date('2026-11-11T14:30:05.123Z');
const TARGET = 'fluvo_pilot_restore_20261111_143005';
const BACKUP = 'fluvo_pilot-20261110T080000Z.dump';
const FINAL = 'fluvo_pilot-20261111T143005Z.dump';
const LEFTOVER = 'fluvo_pilot_restore_20261101_090000';

function stepOf(args, input) {
  const tool = args[4];
  if (tool === 'pg_dump') return 'dump';
  if (tool === 'pg_restore') {
    if (args.includes('--list')) return 'list';
    if (args.includes('/dev/null')) return 'readAll';
    return 'restore';
  }
  const database = args[args.indexOf('-d') + 1];
  const sqlSteps = [
    [CREATE_RESTORE_DATABASE_SQL, 'create'],
    [GRANT_RESTORE_DATABASE_SQL, 'grant'],
    [DROP_RESTORE_DATABASE_SQL, 'drop'],
    [SECURITY_CATALOGUE_SQL, 'catalogue'],
    [TENANT_CONTEXT_PROBE_SQL, 'probe'],
    [LIST_DATABASES_SQL, 'databases'],
  ];
  for (const [sql, name] of sqlSteps) if (input === sql) return name;
  if (input === OWNERSHIP_SQL) return database === TARGET ? 'ownershipTarget' : 'ownershipSource';
  if (input === MIGRATION_STATE_SQL)
    return database === TARGET ? 'migrationTarget' : 'migrationSource';
  return 'unknown';
}

const OK = { code: 0, stdout: '', stderr: '' };
const OWNERSHIP =
  'tenants|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=r/fluvo_migrator}\ntenants|policies|1\n';
const DEFAULTS = {
  dump: { ...OK, bytes: 'PGDMP-fake' },
  list: {
    ...OK,
    stdout:
      '; Archive\n1; 2615 1 SCHEMA - public\n2; 0 0 TABLE DATA public tenants fluvo_migrator\n',
  },
  readAll: OK,
  databases: { ...OK, stdout: 'postgres\nfluvo_pilot\n' },
  create: OK,
  grant: OK,
  restore: OK,
  catalogue: {
    ...OK,
    stdout:
      '0|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
  },
  probe: { ...OK, stderr: 'NOTICE:  tenant_context_required\n' },
  migrationSource: { ...OK, stdout: '42|1794400000000\n' },
  migrationTarget: { ...OK, stdout: '42|1794400000000\n' },
  ownershipSource: { ...OK, stdout: OWNERSHIP },
  ownershipTarget: { ...OK, stdout: OWNERSHIP },
  drop: OK,
};

// `overrides[step]` ist eine Antwort oder eine Funktion (Aufrufnummer des Schritts) → Antwort.
// `before[step]` läuft vor der Antwort, etwa um einen Abbruch mit Strg+C nachzustellen.
function fakeDocker(overrides = {}, before = {}) {
  const steps = [];
  const calls = [];
  const seen = {};
  const run = async ({ command, args }, { input, output } = {}) => {
    const step = stepOf(args, input);
    seen[step] = (seen[step] ?? 0) + 1;
    steps.push(step);
    calls.push({ command, args, step });
    // Eingabe wie ein echtes Werkzeug ganz lesen, damit keine Datei mehr offen ist, wenn der Test aufräumt.
    if (input !== undefined && typeof input !== 'string') {
      for await (const chunk of input) void chunk;
    }
    if (before[step] !== undefined) await before[step](seen[step]);
    const override =
      typeof overrides[step] === 'function' ? overrides[step](seen[step]) : overrides[step];
    const answer = { ...DEFAULTS[step], ...override };
    if (output !== undefined) {
      await new Promise((resolve, reject) => {
        output.on('error', reject);
        output.end(answer.bytes ?? '', resolve);
      });
    }
    return { code: answer.code ?? 0, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '' };
  };
  return { run, steps, calls };
}

let dir;
let printed;
let errors;
let interrupts;
const pilotEnv = () => ({
  PGDATABASE: 'fluvo_pilot',
  COMPOSE_PROJECT_NAME: 'fluvo-pilot',
  FLOVU_APP_USER: 'fluvo_app',
  FLOVU_MIGRATOR_USER: 'fluvo_migrator',
  FLOVU_BACKUP_DIR: dir,
  // Unter Windows muss der Sicherungsordner auf dem Systemlaufwerk liegen; der Temp-Ordner tut das.
  SystemDrive: process.env.SystemDrive,
});
const context = (docker, env = pilotEnv()) => ({
  env,
  now: () => NOW,
  run: docker.run,
  print: (text) => printed.push(text),
  printError: (text) => errors.push(text),
  repoRoot,
  onInterrupt: (handler) => {
    interrupts.add(handler);
    return () => interrupts.delete(handler);
  },
});
// Wie der Signal-Handler der CLI: alle angemeldeten Aufräumarbeiten ausführen.
const interrupt = async () => {
  for (const handler of [...interrupts]) await handler();
};

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'fluvo-pilot-workflow-')));
  printed = [];
  errors = [];
  interrupts = new Set();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const FULL_RUN = [
  'databases',
  'create',
  'grant',
  'restore',
  'catalogue',
  'probe',
  'migrationSource',
  'migrationTarget',
  'ownershipSource',
  'ownershipTarget',
  'drop',
  'databases',
];

describe('restoreCheck', () => {
  beforeEach(() => {
    writeFileSync(join(dir, BACKUP), 'PGDMP-fake');
  });

  it('drops the restore database after a passing check', async () => {
    const docker = fakeDocker();
    await restoreCheck(context(docker), []);
    expect(docker.steps).toEqual(FULL_RUN);
    const drop = docker.calls.find((c) => c.step === 'drop');
    expect(drop.args).toContain(`target=${TARGET}`);
    expect(printed.join('\n')).toContain('Prüfung bestanden');
    expect(interrupts.size).toBe(0);
  });

  it('drops the restore database also when pg_restore fails half way', async () => {
    const docker = fakeDocker({
      restore: { code: 1, stderr: 'pg_restore: error: could not execute query\n' },
    });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(/Abbruch/);
    expect(docker.steps.filter((s) => s === 'drop')).toHaveLength(1);
  });

  it('drops the restore database when a check fails', async () => {
    const docker = fakeDocker({
      catalogue: {
        stdout:
          '2|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|orders,tenants\n',
      },
    });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(/orders, tenants/);
    expect(docker.steps).toContain('drop');
  });

  it('drops a failed copy even with --keep', async () => {
    const docker = fakeDocker({
      catalogue: {
        stdout:
          '2|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|orders,tenants\n',
      },
    });
    await expect(restoreCheck(context(docker), ['--keep'])).rejects.toThrow(/Abbruch/);
    expect(docker.steps).toContain('drop');
  });

  it('keeps a passed copy with --keep, says so clearly and tells on stderr how to remove it', async () => {
    const docker = fakeDocker();
    await restoreCheck(context(docker), ['--keep']);
    expect(docker.steps).not.toContain('drop');
    expect(printed.join('\n')).toContain('Prüfung bestanden');
    const hints = errors.join('\n');
    expect(hints).toContain(TARGET);
    expect(hints).toContain(`DROP DATABASE ${TARGET} WITH (FORCE)`);
  });

  it('drops its own copy once when interrupted, and not again afterwards', async () => {
    const docker = fakeDocker({}, { restore: interrupt });
    await restoreCheck(context(docker), []).catch(() => {
      // Wie nach Strg+C: Der Ablauf darf danach scheitern; geprüft wird nur das Aufräumen.
    });
    expect(docker.steps.filter((s) => s === 'drop')).toHaveLength(1);
    // Nach dem Verwerfen fasst der Ablauf die Kopie nicht mehr an.
    const afterDrop = docker.steps.slice(docker.steps.indexOf('drop') + 1);
    expect(afterDrop.filter((s) => s !== 'databases')).toEqual([]);
  });

  it('reports copies left behind by earlier runs, with the command to remove them, without dropping them', async () => {
    const docker = fakeDocker({ databases: { stdout: `postgres\nfluvo_pilot\n${LEFTOVER}\n` } });
    await restoreCheck(context(docker), []);
    const hints = errors.join('\n');
    expect(hints).toContain(LEFTOVER);
    expect(hints).toContain(`DROP DATABASE ${LEFTOVER} WITH (FORCE)`);
    const drops = docker.calls.filter((c) => c.step === 'drop');
    expect(drops).toHaveLength(1);
    expect(drops[0].args).toContain(`target=${TARGET}`);
  });

  // Nach dem Ernstfall-Umbenennen heißt die Pilot-DB wieder fluvo_pilot; wer stattdessen PGDATABASE auf
  // die Kopie umgestellt hat, darf für die laufende Datenbank nie einen Löschbefehl bekommen.
  it('never offers to drop the running database, even when it carries the restore prefix', async () => {
    const running = LEFTOVER;
    writeFileSync(join(dir, `${running}-20261110T080000Z.dump`), 'PGDMP-fake');
    const docker = fakeDocker({ databases: { stdout: `postgres\n${running}\n` } });
    await restoreCheck(context(docker, { ...pilotEnv(), PGDATABASE: running }), []);
    const hints = errors.join('\n');
    expect(hints).not.toContain(`DROP DATABASE ${running}`);
    expect(hints).toContain(`${running} ist in Betrieb`);
  });

  it('cleans up a copy whose creation was still running when interrupted', async () => {
    let pending;
    const docker = fakeDocker(
      {},
      {
        create: () => {
          pending = interrupt();
        },
      },
    );
    await restoreCheck(context(docker), []).catch(() => {
      // Wie nach Strg+C: geprüft wird nur das Aufräumen.
    });
    await pending;
    expect(docker.steps.filter((s) => s === 'drop')).toHaveLength(1);
    expect(docker.steps).not.toContain('restore');
  });

  it('creates nothing and drops nothing when interrupted before the copy exists', async () => {
    const docker = fakeDocker({}, { databases: (n) => (n === 1 ? interrupt() : undefined) });
    await restoreCheck(context(docker), []).catch(() => {
      // Wie nach Strg+C: geprüft wird nur das Aufräumen.
    });
    expect(docker.steps).not.toContain('create');
    expect(docker.steps).not.toContain('drop');
  });

  it('skips the source comparison with a clear note when the source database is missing', async () => {
    const docker = fakeDocker({ databases: { stdout: 'postgres\n' } });
    await restoreCheck(context(docker), []);
    expect(docker.steps).not.toContain('ownershipSource');
    expect(docker.steps).toContain('catalogue');
    expect(docker.steps).toContain('probe');
    expect([...printed, ...errors].join('\n')).toMatch(/Vergleich mit fluvo_pilot übersprungen/);
  });

  it('skips the source comparison when the source has another migration state', async () => {
    const docker = fakeDocker({ migrationSource: { stdout: '43|1794500000000\n' } });
    await restoreCheck(context(docker), []);
    expect(docker.steps).not.toContain('ownershipSource');
    expect([...printed, ...errors].join('\n')).toMatch(/Vergleich mit fluvo_pilot übersprungen/);
  });

  it('fails when owners, privileges or policies differ from the source, and still drops', async () => {
    const docker = fakeDocker({
      ownershipTarget: {
        stdout:
          'tenants|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=r/fluvo_migrator}\ntenants|policies|0\n',
      },
    });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(/tenants/);
    expect(docker.steps).toContain('drop');
  });

  it('fails when the ownership listing comes back empty', async () => {
    const docker = fakeDocker({ ownershipSource: { stdout: '' }, ownershipTarget: { stdout: '' } });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(/Abbruch/);
    expect(docker.steps).toContain('drop');
  });

  it('fails when the runtime role may do more than SELECT and INSERT on order_events', async () => {
    for (const stdout of [
      '0|34|f|0|0|DELETE,INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
      '0|34|f|0|0|INSERT,SELECT|UPDATE|SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
    ]) {
      const docker = fakeDocker({ catalogue: { stdout } });
      await expect(restoreCheck(context(docker), [])).rejects.toThrow(/order_events/);
      expect(docker.steps).toContain('drop');
    }
  });

  it('fails when the runtime role may do more on tenants than read and set the pickup time', async () => {
    for (const stdout of [
      '0|34|f|0|0|INSERT,SELECT||INSERT,SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
      '0|34|f|0|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,name:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
    ]) {
      const docker = fakeDocker({ catalogue: { stdout } });
      await expect(restoreCheck(context(docker), [])).rejects.toThrow(/tenants/);
      expect(docker.steps).toContain('drop');
    }
  });

  it('fails when a superuser or the runtime role owns objects', async () => {
    for (const stdout of [
      '0|34|f|1|0|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
      '0|34|f|0|1|INSERT,SELECT||SELECT|area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE|\n',
    ]) {
      const docker = fakeDocker({ catalogue: { stdout } });
      await expect(restoreCheck(context(docker), [])).rejects.toThrow(/Abbruch/);
      expect(docker.steps).toContain('drop');
    }
  });

  it('never drops a database it could not create', async () => {
    const docker = fakeDocker({
      create: { code: 3, stderr: 'ERROR:  database "x" already exists\n' },
    });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(/Abbruch/);
    expect(docker.steps).not.toContain('drop');
  });

  it('reports a failed drop loudly', async () => {
    const docker = fakeDocker({ drop: { code: 1, stderr: 'ERROR:  boom\n' } });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(new RegExp(TARGET));
  });

  it('refuses to run outside a pilot environment before calling docker', async () => {
    const docker = fakeDocker();
    const env = { ...pilotEnv(), COMPOSE_PROJECT_NAME: 'fluvo' };
    await expect(restoreCheck(context(docker, env), [])).rejects.toThrow(/Abbruch/);
    const dev = { ...pilotEnv(), PGDATABASE: 'fluvo', COMPOSE_PROJECT_NAME: undefined };
    await expect(restoreCheck(context(docker, dev), [])).rejects.toThrow(/Abbruch/);
    expect(docker.steps).toEqual([]);
  });

  it('accepts only backups of this database from the backup folder', async () => {
    const docker = fakeDocker();
    const elsewhere = mkdtempSync(join(tmpdir(), 'fluvo-pilot-foreign-'));
    try {
      const foreign = join(elsewhere, BACKUP);
      writeFileSync(foreign, 'PGDMP-crafted');
      await expect(restoreCheck(context(docker), [foreign])).rejects.toThrow(/Abbruch/);
      await expect(restoreCheck(context(docker), ['fremd.dump'])).rejects.toThrow(/Abbruch/);
      expect(docker.steps).toEqual([]);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('prints no data values from a failing tool', async () => {
    const docker = fakeDocker({
      restore: {
        code: 1,
        stderr:
          'pg_restore: error: could not execute query: ERROR:  duplicate key value violates unique constraint "customers_phone_uq"\n' +
          'DETAIL:  Key (phone)=(+49 30 23125 001) already exists.\n',
      },
    });
    await expect(restoreCheck(context(docker), [])).rejects.toThrow(/Abbruch/);
    const everything = [...printed, ...errors].join('\n');
    expect(everything).toContain('duplicate key value');
    expect(everything).not.toContain('23125');
  });
});

describe('backup', () => {
  it('writes to a .partial file and gives it the final name only after reading it back completely', async () => {
    const seenDuringRead = [];
    const docker = fakeDocker(
      {},
      { readAll: async () => seenDuringRead.push(...readdirSync(dir)) },
    );
    await backup(context(docker));
    expect(docker.steps).toEqual(['dump', 'list', 'readAll']);
    expect(seenDuringRead).toEqual([`${FINAL}.partial`]);
    expect(readdirSync(dir)).toEqual([FINAL]);
    expect(readFileSync(join(dir, FINAL), 'utf8')).toBe('PGDMP-fake');
    expect(interrupts.size).toBe(0);
  });

  it('removes its own file when the archive cannot be read back', async () => {
    const docker = fakeDocker({
      readAll: { code: 1, stderr: 'pg_restore: error: unexpected end of file\n' },
    });
    await expect(backup(context(docker))).rejects.toThrow(/Abbruch/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('removes its unfinished file when interrupted', async () => {
    const docker = fakeDocker({}, { list: interrupt });
    await backup(context(docker)).catch(() => {
      // Wie nach Strg+C: geprüft wird nur das Aufräumen.
    });
    expect(readdirSync(dir).filter((name) => name.endsWith('.partial'))).toEqual([]);
  });

  it('explains a second backup within the same second instead of failing obscurely', async () => {
    writeFileSync(join(dir, FINAL), 'earlier');
    const docker = fakeDocker();
    await expect(backup(context(docker))).rejects.toThrow(/schon eine Sicherung/);
    expect(readFileSync(join(dir, FINAL), 'utf8')).toBe('earlier');
    expect(docker.steps).toEqual([]);
  });

  it('never overwrites a backup that appears while it is running', async () => {
    const docker = fakeDocker(
      {},
      { readAll: async () => writeFileSync(join(dir, FINAL), 'parallel') },
    );
    await expect(backup(context(docker))).rejects.toThrow(/schon eine Sicherung/);
    expect(readFileSync(join(dir, FINAL), 'utf8')).toBe('parallel');
    expect(existsSync(join(dir, `${FINAL}.partial`))).toBe(false);
  });

  it('refuses to back up outside a pilot environment', async () => {
    const docker = fakeDocker();
    await expect(
      backup(context(docker, { ...pilotEnv(), PGDATABASE: 'fluvo_w2_test' })),
    ).rejects.toThrow(/Abbruch/);
    expect(docker.steps).toEqual([]);
  });
});
