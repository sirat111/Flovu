// Deploy- und Rückroll-Befehl auf dem Server (ADR 0064 Abschnitt 6), geprüft ohne Docker: Die Skripte laufen
// unter Bash mit falschen Programmen `docker`, `flock` und `cat` vorn im Suchpfad, ohne `sbin` darin
// (fake-server.test-support.mjs). Läuft unter Linux und unter Windows mit Git-Bash; jeder Test hat seinen
// eigenen Wegwerf-„Server“, deshalb laufen die Tests nebeneinander.
//
// Schnittstelle
//   deploy/server/deploy.sh [--no-pull] [--allow-swap] <release-datei>
//   deploy/server/rollback.sh
//   Umgebung (Pflicht):  FLOVU_DEPLOY_STATE_DIR  Zustandsordner (release.env, release.previous.env,
//                                                deploy.log, Sperre deploy.lock)
//                        FLOVU_DEPLOY_ENV_FILE   Server-Umgebungsdatei für Compose (FLOVU_SECRETS_DIR,
//                                                FLOVU_ACME_DIR, Ports, Rechnername; nicht geheim)
//   Umgebung (optional): FLOVU_DEPLOY_WAIT_SECONDS  Frist für `up --wait` und das Lebenszeichen
//   Release-Datei: genau FLOVU_APP_IMAGE, FLOVU_OPS_IMAGE, FLOVU_BACKUP_IMAGE, je `<repo>@sha256:<64 hex>`.
//   Compose bekommt die Release-Datei und die Server-Umgebungsdatei als `--env-file`; die Release-Datei
//   gewinnt auch gegen gleichnamige Variablen der Shell.
//   Lebenszeichen: `/api/health` über `docker compose … exec … proxy …` durch den Türsteher.
//   deploy.log: eine Zeile je Lauf mit den Wörtern `deploy` bzw. `rollback` und `ok` bzw. `fehler`, dazu
//   `app=<image>`, `ops=<image>`, `backup=<image>` und `migrations=<N>` (bei deploy: in diesem Lauf
//   angewandt, 0 wenn der Umbau nicht lief, `unbekannt` wenn er ohne Zahl endete).
//   Die Sicherung zählt nur mit ihrem Abschluss-Ereignis `run_succeeded`; `run_skipped_empty` (Datenbank
//   noch ohne Umbau) nur beim ersten Deployment. Der Umbau zählt nur mit der Zeile „Umbau fertig: N …“.
//   Ein gescheiterter Lauf lässt release.env und release.previous.env so, wie sie vorher waren.
//   Ausgabe: feste Zeilen mit Images und Zahlen; nichts aus Umgebungs- und Geheimnisdateien und nichts von
//   dem, was Docker oder die Container ausgeben. Zahlen angewandter Migrationen als „<N> Migration(en)“.
import { test as base, describe, expect } from 'vitest';
import {
  APP_ENV_VALUES,
  BACKUP_SKIPPED_EMPTY,
  createServer,
  digest,
  ENV_VALUE_MARKER,
  envText,
  LEAK_MARKER,
  parseEnv,
  release,
  SECRET_MARKER,
  SWAPS_HEADER,
  withoutSbin,
} from './fake-server.test-support.mjs';
import { runMigrate } from '../../apps/api/ops/run-migrate.ts';
import {
  ROLE_ATTRIBUTE_PROBLEMS,
  ROLE_GRANT_PROBLEMS,
  ROLE_PROBLEMS,
} from '../../packages/db/src/maintenance/index.ts';

const MIGRATED = (count) => `Umbau fertig: ${count} Migration(en) angewandt.\n`;

// Was der Umbau-Läufer bei einem Rollenproblem wirklich ausgibt: aus seinem Code, mit dem Umbau als Stellvertreter.
async function runnerLines(outcome) {
  const lines = [];
  const code = await runMigrate(
    [],
    { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' },
    { migrate: async () => outcome },
    { out: () => undefined, err: (text) => lines.push(text) },
  );
  if (code !== 1 || lines.length === 0) throw new Error('runner did not stop with a role line');
  return lines;
}
const unsafe = (problems) => ({
  ok: false,
  error: 'unsafe_roles',
  roles: [{ role: 'fluvo_operator', problems: [...problems] }],
});
const ROLE_ABORTS = [
  {
    label: 'a missing role',
    lines: await runnerLines({ ok: false, error: 'missing_roles', roles: ['fluvo_operator'] }),
  },
  { label: 'every attribute', lines: await runnerLines(unsafe(ROLE_ATTRIBUTE_PROBLEMS)) },
  {
    label: 'everything revoked by hand',
    lines: await runnerLines(unsafe(ROLE_GRANT_PROBLEMS)),
  },
  { label: 'every problem at once', lines: await runnerLines(unsafe(ROLE_PROBLEMS)) },
];
const STEPS = ['pull', 'backup', 'migrate', 'up', 'health'];
const MARKERS = [ENV_VALUE_MARKER, SECRET_MARKER, LEAK_MARKER];
const SUITE = { concurrent: true, timeout: 120_000 };

// Je Test ein eigener Wegwerf-„Server“ samt den Auswertungen seiner Protokolle.
const it = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Vitest verlangt für Fixtures ein Objektmuster.
  server: async ({}, use) => {
    const server = createServer();
    await use(server);
    server.cleanUp();
  },
  w: async ({ server }, use) => {
    const steps = () => server.dockerCalls().map((call) => call.step);
    await use({
      steps,
      workSteps: () => steps().filter((step) => step !== 'other'),
      of: (step) => server.dockerCalls().filter((call) => call.step === step),
      lastLog: () => server.logLines().at(-1) ?? '',
      async deployOk(tag, migrations = 0, args = []) {
        server.control('out-migrate', MIGRATED(migrations));
        const result = await server.deploy([...args, server.releaseFile(tag)]);
        expect(result.code, result.output).toBe(0);
        server.clearControl('out-migrate');
        return result;
      },
      snapshot: () => ({
        current: server.stateFile('release.env'),
        previous: server.stateFile('release.previous.env'),
      }),
      expectUntouched(before) {
        expect(server.stateFile('release.env')).toBe(before.current);
        expect(server.stateFile('release.previous.env')).toBe(before.previous);
      },
      expectLeakFree(text) {
        for (const marker of MARKERS) expect(text).not.toContain(marker);
      },
      stateText: () =>
        ['release.env', 'release.previous.env', 'deploy.log']
          .map((name) => server.stateFile(name) ?? '')
          .join('\n'),
    });
  },
});

describe('deploy.sh, first deployment', SUITE, () => {
  it('pulls, backs up, migrates, starts and checks health, in this order', async ({ w }) => {
    await w.deployOk('A', 3);
    const order = w.workSteps().filter((step) => STEPS.includes(step));
    for (const step of STEPS) expect(order).toContain(step);
    expect(order.lastIndexOf('pull')).toBeLessThan(order.indexOf('backup'));
    expect(order.lastIndexOf('backup')).toBeLessThan(order.indexOf('migrate'));
    expect(order.lastIndexOf('migrate')).toBeLessThan(order.indexOf('up'));
    expect(order.lastIndexOf('up')).toBeLessThan(order.indexOf('health'));
  });

  it('pulls all three images of the release by digest', async ({ server, w }) => {
    await w.deployOk('A');
    const pulled = w
      .of('pull')
      .map((call) => (call.args.includes('compose') ? `${call.app} ${call.ops} ${call.backup}` : call.args))
      .join('\n');
    for (const image of Object.values(release('A'))) expect(pulled).toContain(image);
    expect(server.calls().length).toBeGreaterThan(0);
  });

  it('backs up with the new backup image and migrates with the new ops image', async ({ w }) => {
    await w.deployOk('A');
    const [backup] = w.of('backup');
    const [migrate] = w.of('migrate');
    expect(backup?.backup).toBe(release('A').FLOVU_BACKUP_IMAGE);
    expect(migrate?.ops).toBe(release('A').FLOVU_OPS_IMAGE);
    expect(migrate?.args).toMatch(/--profile ops/);
    expect(migrate?.args).toMatch(/--rm/);
  });

  it('starts the new release, waits for health and reads the server environment file', async ({
    server,
    w,
  }) => {
    await w.deployOk('A');
    const ups = w.of('up');
    expect(ups.length).toBeGreaterThan(0);
    for (const up of ups) {
      expect(up.app).toBe(release('A').FLOVU_APP_IMAGE);
      expect(up.args).toMatch(/(^| )-d( |$)/);
      expect(up.args).toMatch(/--wait( |$)/);
      expect(up.secrets).toBe(server.serverEnvValues.FLOVU_SECRETS_DIR);
    }
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it('records the release, no previous release and one log line with the migration count', async ({
    server,
    w,
  }) => {
    await w.deployOk('A', 3);
    expect(parseEnv(server.stateFile('release.env'))).toEqual(release('A'));
    expect(server.stateFile('release.previous.env')).toBeUndefined();
    expect(server.logLines()).toHaveLength(1);
    const line = w.lastLog();
    expect(line).toMatch(/\bdeploy\b/);
    expect(line).toMatch(/\bok\b/);
    expect(line).toContain(`app=${release('A').FLOVU_APP_IMAGE}`);
    expect(line).toContain(`ops=${release('A').FLOVU_OPS_IMAGE}`);
    expect(line).toContain(`backup=${release('A').FLOVU_BACKUP_IMAGE}`);
    expect(line).toContain('migrations=3');
  });

  it('takes the lock without waiting, in the state folder', async ({ server, w }) => {
    await w.deployOk('A');
    const flock = server
      .calls()
      .filter((line) => line.startsWith('flock|'))
      .map((line) => line.slice('flock|'.length));
    expect(flock.length).toBeGreaterThan(0);
    expect(flock.join('\n')).toMatch(/(^|\s)(-n|--nonblock)(\s|$)/m);
    expect(server.stateFile('deploy.lock')).toBeDefined();
  });

  it('stops the new services and fails when the first release never becomes healthy', async ({
    server,
    w,
  }) => {
    server.control('unhealthy', `${release('A').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(2));
    const result = await server.deploy([server.releaseFile('A')]);
    expect(result.code).not.toBe(0);
    const order = w.workSteps();
    expect(order.lastIndexOf('stop')).toBeGreaterThan(order.lastIndexOf('up'));
    expect(server.runningApp()).toBe('');
    expect(w.of('up').every((up) => up.app === release('A').FLOVU_APP_IMAGE)).toBe(true);
    expect(server.stateFile('release.env')).toBeUndefined();
    expect(server.stateFile('release.previous.env')).toBeUndefined();
    expect(result.output).toMatch(/\b2 Migration/);
    expect(w.lastLog()).toMatch(/\bfehler\b/);
    expect(w.lastLog()).toContain('migrations=2');
  });
});

describe('deploy.sh over a running release', SUITE, () => {
  // Fassung A läuft; die Aufrufe dafür zählen nicht mit.
  const running = async (server, w) => {
    await w.deployOk('A');
    server.resetCalls();
  };

  it('keeps the running release as previous and records the new one', async ({ server, w }) => {
    await running(server, w);
    await w.deployOk('B', 1);
    expect(parseEnv(server.stateFile('release.env'))).toEqual(release('B'));
    expect(parseEnv(server.stateFile('release.previous.env'))).toEqual(release('A'));
    expect(server.logLines()).toHaveLength(2);
    expect(w.lastLog()).toMatch(/\bok\b/);
    expect(w.lastLog()).toContain(`app=${release('B').FLOVU_APP_IMAGE}`);
    expect(w.lastLog()).toContain('migrations=1');
    expect(server.runningApp()).toBe(release('B').FLOVU_APP_IMAGE);
  });

  it.for(['pull', 'backup', 'migrate'])(
    'stops when %s fails and leaves the old release running',
    async (failing, { server, w }) => {
      await running(server, w);
      const before = w.snapshot();
      server.control(`exit-${failing}`, '1');
      const result = await server.deploy([server.releaseFile('B')]);
      expect(result.code).not.toBe(0);
      const order = w.workSteps();
      expect(order).toContain(failing);
      expect(order).not.toContain('up');
      expect(order).not.toContain('stop');
      expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
      w.expectUntouched(before);
      expect(w.lastLog()).toMatch(/\bfehler\b/);
    },
  );

  it('does not migrate when the backup fails', async ({ server, w }) => {
    await running(server, w);
    server.control('exit-backup', '1');
    await server.deploy([server.releaseFile('B')]);
    expect(w.steps()).not.toContain('migrate');
  });

  it.for([
    { label: 'the start', control: 'up-fails' },
    { label: 'the health check', control: 'unhealthy' },
  ])('falls back to the previous release when $label fails', async ({ control }, { server, w }) => {
    await running(server, w);
    const before = w.snapshot();
    server.control(control, `${release('B').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(2));
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code).not.toBe(0);
    const ups = w.of('up');
    expect(ups.at(0)?.app).toBe(release('B').FLOVU_APP_IMAGE);
    expect(ups.at(-1)?.app).toBe(release('A').FLOVU_APP_IMAGE);
    expect(ups.at(-1)?.args).toMatch(/--wait( |$)/);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    // Die vorige Fassung wird nach dem Start geprüft wie jede andere.
    expect(w.workSteps().at(-1)).toBe('health');
    w.expectUntouched(before);
    expect(result.output).toMatch(/\b2 Migration/);
    expect(w.lastLog()).toMatch(/\bfehler\b/);
    expect(w.lastLog()).toContain('migrations=2');
  });

  it('never restores the database when it falls back', async ({ server, w }) => {
    await running(server, w);
    server.control('unhealthy', `${release('B').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(1));
    await server.deploy([server.releaseFile('B')]);
    const afterMigrate = server.dockerCalls().slice(w.steps().indexOf('migrate') + 1);
    expect(afterMigrate.length).toBeGreaterThan(0);
    for (const call of afterMigrate) {
      expect(['up', 'health', 'stop', 'other']).toContain(call.step);
      expect(call.args).not.toMatch(/restore|pg_restore|psql|migrate/);
    }
  });

  it('skips the pull with --no-pull and does the rest', async ({ server, w }) => {
    await running(server, w);
    await w.deployOk('B', 0, ['--no-pull']);
    expect(w.steps()).not.toContain('pull');
    for (const step of ['backup', 'migrate', 'up', 'health']) expect(w.steps()).toContain(step);
  });

  it('uses the images of the release file even when the shell sets the same names', async ({
    server,
  }) => {
    const foreign = `registry.flovu.test/fluvo/app@${digest('9')}`;
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('B')], {
      env: { FLOVU_APP_IMAGE: foreign, FLOVU_OPS_IMAGE: foreign, FLOVU_BACKUP_IMAGE: foreign },
    });
    expect(result.code, result.output).toBe(0);
    // Compose liest die Images aus der Umgebung des Aufrufs; ein `docker pull <image>` nennt sie selbst.
    for (const call of server.dockerCalls()) {
      const used = call.args.includes('compose')
        ? `${call.app} ${call.ops} ${call.backup} ${call.args}`
        : call.args;
      expect(used).not.toContain(foreign);
    }
    expect(parseEnv(server.stateFile('release.env'))).toEqual(release('B'));
  });
});

describe('deploy.sh trusts backup and migration only by their final lines', SUITE, () => {
  const running = async (server, w) => {
    await w.deployOk('A');
    server.resetCalls();
    return w.snapshot();
  };
  function expectStoppedBeforeStart(w, result, before) {
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    expect(w.steps()).not.toContain('stop');
    w.expectUntouched(before);
    expect(w.lastLog()).toMatch(/\bfehler\b/);
  }

  it.for([
    { label: 'no output', text: '' },
    { label: 'a failure event', text: '{"event":"run_failed","step":"probe_check"}\n' },
  ])(
    'stops before the migration when the backup exits 0 with $label',
    async ({ text }, { server, w }) => {
      const before = await running(server, w);
      server.control('out-backup', text);
      server.control('out-migrate', MIGRATED(1));
      const result = await server.deploy([server.releaseFile('B')]);
      expectStoppedBeforeStart(w, result, before);
      expect(w.steps()).not.toContain('migrate');
      expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    },
  );

  it('accepts a backup of a database without migrations on the first deployment', async ({
    server,
    w,
  }) => {
    server.control('out-backup', BACKUP_SKIPPED_EMPTY);
    await w.deployOk('A', 41);
    expect(w.steps()).toContain('migrate');
    expect(w.lastLog()).toContain('migrations=41');
  });

  it('refuses a backup of a database without migrations once a release was deployed', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-backup', BACKUP_SKIPPED_EMPTY);
    server.control('out-migrate', MIGRATED(41));
    const result = await server.deploy([server.releaseFile('B')]);
    expectStoppedBeforeStart(w, result, before);
    expect(w.steps()).not.toContain('migrate');
    expect(result.output).toMatch(/leere Datenbank/);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it('stops before the start and logs an unknown count when the migration reports no number', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-migrate', 'connect\n');
    const result = await server.deploy([server.releaseFile('B')]);
    expectStoppedBeforeStart(w, result, before);
    expect(w.steps()).toContain('migrate');
    expect(w.lastLog()).toContain('migrations=unbekannt');
    expect(result.output).toMatch(/unbekannt/);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  // Die Rollenprüfung des Umbau-Läufers läuft vor dem ersten Schritt (ADR 0069 A): Mit ihrer festen Zeile steht
  // fest, dass nichts angewandt wurde. Ein späterer Rückroll soll dann nicht vor einer umgebauten Datenbank warnen.
  // Die Zeilen kommen aus dem Umbau-Läufer selbst, mit allen Problemen auf einmal: die längsten, die er schreibt.
  it.for(ROLE_ABORTS)(
    'stops before the start and logs no migration when the runner reports $label',
    async ({ lines }, { server, w }) => {
      const before = await running(server, w);
      server.control('out-migrate', `${lines.join('\n')}\n`);
      server.control('exit-migrate', '1');
      const result = await server.deploy([server.releaseFile('B')]);
      expectStoppedBeforeStart(w, result, before);
      expect(w.lastLog()).toMatch(/ deploy fehler .* migrations=0$/);
      for (const line of lines) expect(result.output).toContain(`Umbau meldet: ${line}`);
      expect(result.output).toMatch(/nichts angewandt/);
      expect(result.output).not.toMatch(/unbekannt/);
      expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    },
  );

  it('logs an unknown count when the runner fails with a role line that does not say nothing was applied', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-migrate', 'Abbruch: Rolle fluvo_operator fehlt in der Datenbank.\n');
    server.control('exit-migrate', '1');
    const result = await server.deploy([server.releaseFile('B')]);
    expectStoppedBeforeStart(w, result, before);
    expect(w.lastLog()).toContain('migrations=unbekannt');
  });

  it('shows the fixed failure line of the migration runner and nothing else it printed', async ({
    server,
    w,
  }) => {
    await running(server, w);
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER}\n`);
    server.control(
      'out-migrate',
      `connect ${LEAK_MARKER}\nAbbruch: Umbau gescheitert (DatabaseError 42P07).\n`,
    );
    server.control('exit-migrate', '1');
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('Abbruch: Umbau gescheitert (DatabaseError 42P07).');
    w.expectLeakFree(result.output);
  });
});

describe('deploy.sh refuses before any step', SUITE, () => {
  const good = release('B');
  const hex = 'c'.repeat(64);
  const SWAP = `${SWAPS_HEADER}/swapfile                               file\t\t2097148\t\t0\t\t-2\n`;

  const running = async (server, w) => {
    await w.deployOk('A');
    server.resetCalls();
    return w.snapshot();
  };
  function expectRefusedBeforeWork(w, result, before) {
    expect(result.code).not.toBe(0);
    for (const step of [...STEPS, 'stop']) expect(w.steps()).not.toContain(step);
    w.expectUntouched(before);
  }

  it.for([
    { label: 'a foreign key', pairs: { ...good, FLOVU_OTHER_IMAGE: good.FLOVU_APP_IMAGE } },
    {
      label: 'a missing key',
      pairs: { FLOVU_APP_IMAGE: good.FLOVU_APP_IMAGE, FLOVU_OPS_IMAGE: good.FLOVU_OPS_IMAGE },
    },
    {
      label: 'a tag instead of a digest',
      pairs: { ...good, FLOVU_APP_IMAGE: 'registry.flovu.test/fluvo/app:latest' },
    },
    {
      label: 'a short digest',
      pairs: { ...good, FLOVU_OPS_IMAGE: `registry.flovu.test/fluvo/ops@sha256:${hex.slice(1)}` },
    },
    {
      label: 'a long digest',
      pairs: { ...good, FLOVU_OPS_IMAGE: `registry.flovu.test/fluvo/ops@sha256:${hex}c` },
    },
    {
      label: 'another algorithm',
      pairs: { ...good, FLOVU_BACKUP_IMAGE: `registry.flovu.test/fluvo/backup@sha512:${hex}` },
    },
    { label: 'an empty value', pairs: { ...good, FLOVU_BACKUP_IMAGE: '' } },
  ])('refuses a release file with $label', async ({ pairs }, { server, w }) => {
    const before = await running(server, w);
    const result = await server.deploy([server.writeRelease('release-bad.env', envText(pairs))]);
    expectRefusedBeforeWork(w, result, before);
  });

  it('never runs what a release file carries', async ({ server, w }) => {
    const before = await running(server, w);
    const pwned = `${server.dir}/pwned`.replaceAll('\\', '/');
    const text = envText({ ...good, FLOVU_APP_IMAGE: `${good.FLOVU_APP_IMAGE}$(touch ${pwned})` });
    const result = await server.deploy([
      server.writeRelease('release-bad.env', `${text}touch ${pwned}\n`),
    ]);
    expectRefusedBeforeWork(w, result, before);
    expect(server.exists('pwned')).toBe(false);
  });

  it('refuses a missing release file and a call without one', async ({ server, w }) => {
    const before = await running(server, w);
    const missing = `${server.dir}/missing.env`.replaceAll('\\', '/');
    expectRefusedBeforeWork(w, await server.deploy([missing]), before);
    expectRefusedBeforeWork(w, await server.deploy([]), before);
  });

  it('refuses an unknown option', async ({ server, w }) => {
    const before = await running(server, w);
    expectRefusedBeforeWork(w, await server.deploy(['--force', server.releaseFile('B')]), before);
  });

  it.for(['FLOVU_DEPLOY_STATE_DIR', 'FLOVU_DEPLOY_ENV_FILE'])(
    'refuses without %s',
    async (name, { server, w }) => {
      const before = await running(server, w);
      const result = await server.deploy([server.releaseFile('B')], { unset: [name] });
      expectRefusedBeforeWork(w, result, before);
    },
  );

  it('names an old setting in the server environment file, never its value', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.setServerEnv(
      `${envText(server.serverEnvValues)}FLUVO_SECRETS_DIR=/srv/${ENV_VALUE_MARKER}\n`,
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLUVO_SECRETS_DIR');
    expect(result.output).not.toContain(ENV_VALUE_MARKER);
  });

  it('names an old setting in the shell, never its value', async ({ server, w }) => {
    const before = await running(server, w);
    const result = await server.deploy([server.releaseFile('B')], {
      env: { FLUVO_PORT: ENV_VALUE_MARKER, FLUVO_OPS_IMAGE: ENV_VALUE_MARKER },
    });
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLUVO_PORT');
    expect(result.output).toContain('FLUVO_OPS_IMAGE');
    expect(result.output).not.toContain(ENV_VALUE_MARKER);
  });

  it('goes by the list of old names, not by the prefix', async ({ server, w }) => {
    await running(server, w);
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('B')], {
      env: { FLUVO_BUSINESS_BRAIN: 'C:/vault-placeholder' },
    });
    expect(result.code, result.output).toBe(0);
  });

  it('refuses while a swap area is active', async ({ server, w }) => {
    const before = await running(server, w);
    server.control('swaps', SWAP);
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('Auslagerung (swap) ist aktiv');
  });

  it.for([
    { label: 'is missing', text: undefined },
    { label: 'is empty', text: '' },
    { label: 'has no header line', text: '/swapfile file 2097148 0 -2\n' },
  ])('refuses when the list of swap areas $label', async ({ text }, { server, w }) => {
    const before = await running(server, w);
    if (text === undefined) server.clearControl('swaps');
    else server.control('swaps', text);
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('Auslagerung (swap) nicht prüfbar');
  });

  it('checks swap without any sbin folder in the search path', async ({ server, w }) => {
    const path = server.searchPath();
    expect(withoutSbin(path)).toBe(path);
    await running(server, w);
    server.control('swaps', SWAP);
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.output).toContain('Auslagerung (swap) ist aktiv');
    expect(result.output).not.toContain('nicht prüfbar');
  });

  it('goes on with a loud warning when --allow-swap overrides an active swap area', async ({
    server,
    w,
  }) => {
    await running(server, w);
    server.control('swaps', SWAP);
    const result = await w.deployOk('B', 0, ['--allow-swap']);
    expect(result.output).toMatch(/swap|Auslagerung/i);
    expect(result.output).toContain('übergangen wegen --allow-swap');
  });

  it('refuses while another run holds the lock', async ({ server, w }) => {
    const before = await running(server, w);
    const linesBefore = server.logLines();
    server.control('lock-busy');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    // Der laufende Lauf schreibt sein Protokoll selbst.
    expect(server.logLines()).toEqual(linesBefore);
  });
});

// Ohne Name, Zugang und Schlüssel des Betreiber-Bereichs startet die neue Aufstellung nicht (ADR 0071). Das soll
// vor dem Holen, Sichern und Umbauen auffallen, mit den Namen der Felder und ohne ihre Werte.
describe('deploy.sh checks the operator settings before any step', SUITE, () => {
  const running = async (server, w) => {
    await w.deployOk('A');
    server.resetCalls();
    return w.snapshot();
  };
  function expectRefusedBeforeWork(w, result, before) {
    expect(result.code).not.toBe(0);
    for (const step of [...STEPS, 'stop']) expect(w.steps()).not.toContain(step);
    w.expectUntouched(before);
    w.expectLeakFree(result.output);
  }
  const withoutKey = (values, key) =>
    Object.fromEntries(Object.entries(values).filter(([name]) => name !== key));

  it('checks the compose configuration with both environment files before the pull', async ({
    server,
    w,
  }) => {
    await w.deployOk('A');
    const order = w.steps();
    expect(order).toContain('config');
    expect(order.indexOf('config')).toBeLessThan(order.indexOf('pull'));
    const [config] = w.of('config');
    expect(config.args).toContain('--env-file');
    expect(config.app).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it.for([
    { label: 'missing', text: (values) => envText(withoutKey(values, 'FLOVU_OPERATOR_HOST')) },
    { label: 'empty', text: (values) => envText({ ...values, FLOVU_OPERATOR_HOST: '' }) },
  ])(
    'refuses with the operator host name $label in the server environment file',
    async ({ text }, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(text(server.serverEnvValues));
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expect(result.output).toContain('FLOVU_OPERATOR_HOST');
      expect(result.output).toMatch(/Server-Umgebungsdatei|server\.env/);
    },
  );

  it.for([
    { label: 'the restaurant host name', host: (values) => values.FLOVU_PUBLIC_HOST },
    { label: 'no dot', host: () => `betrieb-${ENV_VALUE_MARKER}` },
    { label: 'upper case', host: () => `Betrieb-${ENV_VALUE_MARKER}.flovu.test` },
    { label: 'a .localhost name', host: () => `betrieb-${ENV_VALUE_MARKER}.localhost` },
  ])('refuses an operator host name with $label', async ({ host }, { server, w }) => {
    const before = await running(server, w);
    server.setServerEnv(
      envText({ ...server.serverEnvValues, FLOVU_OPERATOR_HOST: host(server.serverEnvValues) }),
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
  });

  const PASSWORD = 'FLOVU_OPERATOR_PASSWORD';
  const KEY = 'FLOVU_OPERATOR_TOTP_KEY';
  it.for([
    { label: 'an empty password', field: PASSWORD, values: (v) => ({ ...v, [PASSWORD]: '' }) },
    { label: 'no password', field: PASSWORD, values: (v) => withoutKey(v, PASSWORD) },
    {
      label: 'a short password',
      field: PASSWORD,
      values: (v) => ({ ...v, [PASSWORD]: `${SECRET_MARKER}x` }),
    },
    {
      label: 'a password with a space',
      field: PASSWORD,
      values: (v) => ({ ...v, [PASSWORD]: `${v[PASSWORD]} x` }),
    },
    { label: 'no key', field: KEY, values: (v) => withoutKey(v, KEY) },
    { label: 'an empty key', field: KEY, values: (v) => ({ ...v, [KEY]: '' }) },
    { label: 'a key one character short', field: KEY, values: (v) => ({ ...v, [KEY]: v[KEY].slice(1) }) },
    {
      label: 'a key in plain base64',
      field: KEY,
      values: (v) => ({ ...v, [KEY]: `${v[KEY].slice(0, 41)}+/` }),
    },
    { label: 'a key with padding', field: KEY, values: (v) => ({ ...v, [KEY]: `${v[KEY]}=` }) },
  ])('refuses app.env with $label and names only the field', async ({ field, values }, { server, w }) => {
    const before = await running(server, w);
    server.setSecretFile('app', envText(values(APP_ENV_VALUES)));
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(field);
    expect(result.output).toContain('app.env');
  });

  it('refuses a field that app.env names twice', async ({ server, w }) => {
    const before = await running(server, w);
    server.setSecretFile('app', `${envText(APP_ENV_VALUES)}${KEY}=${APP_ENV_VALUES[KEY]}\n`);
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(KEY);
  });

  it('refuses an operator password in app.env that differs from the one in db.env', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.setSecretFile(
      'db',
      envText({ PROBE_SECRET: SECRET_MARKER, [PASSWORD]: `${SECRET_MARKER}${'q'.repeat(45)}` }),
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(PASSWORD);
    expect(result.output).toContain('db.env');
  });

  it('refuses an operator password that db.env names twice', async ({ server, w }) => {
    const before = await running(server, w);
    server.setSecretFile(
      'db',
      envText({ PROBE_SECRET: SECRET_MARKER, [PASSWORD]: APP_ENV_VALUES[PASSWORD] }) +
        `${PASSWORD}=${APP_ENV_VALUES[PASSWORD]}\n`,
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(PASSWORD);
    expect(result.output).toContain('db.env');
  });

  // Ohne db.env lässt sich nicht prüfen, ob die Rolle das Passwort aus app.env kennt; das fällt laut auf.
  it('refuses when db.env is missing instead of skipping the comparison', async ({ server, w }) => {
    const before = await running(server, w);
    server.removeSecretFile('db');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('db.env');
  });

  it('shows which variables compose misses, and nothing else compose printed', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
    server.control(
      'out-config',
      `required variable FLOVU_EXAMPLE_NAME is missing a value: ${LEAK_MARKER}\n`,
    );
    server.control('exit-config', '1');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLOVU_EXAMPLE_NAME');
    expect(result.output).toMatch(/config/);
  });

  it('refuses an invalid compose configuration without a missing variable, pointing to the check by hand', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-config', `yaml: line 3: ${LEAK_MARKER}\n`);
    server.control('exit-config', '1');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toMatch(/config -q/);
  });

  // pg_hba.conf liest die Datenbank nur beim Start ihres Containers; eine neue Zeile wirkt erst nach dem Neuerstellen.
  it('refuses when the pg_hba.conf of the running database differs from the shipped one', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-hba', 'host all fluvo_app 10.157.2.0/24 scram-sha-256\n');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('pg_hba.conf');
    expect(result.output).toContain('--force-recreate db');
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it('reads pg_hba.conf from the running database container', async ({ server, w }) => {
    await running(server, w);
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code, result.output).toBe(0);
    const [hba] = w.of('hba');
    expect(hba.args).toMatch(/\bexec -T db\b/);
    expect(hba.args).toContain('/etc/postgresql/pg_hba.conf');
  });

  it('goes on when no database container runs yet on the first deployment', async ({
    server,
    w,
  }) => {
    server.control('exit-hba', '1');
    server.control('out-hba', '');
    await w.deployOk('A');
  });

  it('refuses when the running database cannot be asked once a release was deployed', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('exit-hba', '1');
    server.control('out-hba', '');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('pg_hba.conf');
  });
});

describe('deploy.sh output', SUITE, () => {
  const leaking = (server) =>
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);

  it('shows no value from environment or secret files and no container output on success', async ({
    server,
    w,
  }) => {
    leaking(server);
    server.control('out-migrate', `connect ${LEAK_MARKER}\n${MIGRATED(4)}`);
    server.control('out-backup', `{"event":"run_succeeded","detail":"${LEAK_MARKER}"}\n`);
    const result = await server.deploy([server.releaseFile('A')]);
    expect(result.code, result.output).toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
    expect(result.output).toMatch(/\b4 Migration/);
    expect(w.lastLog()).toContain('migrations=4');
  });

  it.for(['pull', 'backup', 'migrate'])('shows none of it when %s fails', async (failing, { server, w }) => {
    leaking(server);
    server.control(`exit-${failing}`, '1');
    const result = await server.deploy([server.releaseFile('A')]);
    expect(result.code).not.toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
  });

  it('shows none of it when it falls back to the previous release', async ({ server, w }) => {
    await w.deployOk('A');
    leaking(server);
    server.control('unhealthy', `${release('B').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(1));
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code).not.toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
  });
});

describe('rollback.sh', SUITE, () => {
  const twoReleases = async (w, migrationsOfB = 0) => {
    await w.deployOk('A');
    await w.deployOk('B', migrationsOfB);
  };

  it('refuses without a previous release and starts nothing', async ({ server, w }) => {
    await w.deployOk('A');
    server.resetCalls();
    const before = w.snapshot();
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    w.expectUntouched(before);
  });

  it('refuses on an empty state folder', async ({ server, w }) => {
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
  });

  it('starts the previous release, checks health and swaps the release files', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    server.resetCalls();
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    const ups = w.of('up');
    expect(ups.length).toBeGreaterThan(0);
    for (const up of ups) {
      expect(up.app).toBe(release('A').FLOVU_APP_IMAGE);
      expect(up.args).toMatch(/--wait( |$)/);
      expect(up.secrets).toBe(server.serverEnvValues.FLOVU_SECRETS_DIR);
    }
    expect(w.workSteps().at(-1)).toBe('health');
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    expect(parseEnv(server.stateFile('release.env'))).toEqual(release('A'));
    expect(parseEnv(server.stateFile('release.previous.env'))).toEqual(release('B'));
    expect(server.logLines()).toHaveLength(3);
    expect(w.lastLog()).toMatch(/\brollback\b/);
    expect(w.lastLog()).toMatch(/\bok\b/);
    expect(w.lastLog()).toContain(`app=${release('A').FLOVU_APP_IMAGE}`);
  });

  it('never pulls, backs up, migrates or restores', async ({ server, w }) => {
    await twoReleases(w, 2);
    server.resetCalls();
    await server.rollback();
    expect(server.dockerCalls().length).toBeGreaterThan(0);
    // Die Prüfung der Compose-Konfiguration (`config`) liest nur und startet nichts.
    for (const call of server.dockerCalls()) {
      expect(['config', 'up', 'health', 'stop', 'other']).toContain(call.step);
      expect(call.args).not.toMatch(/restore|pg_restore|psql|migrate|\brun\b/);
    }
  });

  // Die Aufstellung verlangt den Namen des Betreiber-Bereichs; ohne ihn scheitert jeder Compose-Aufruf. Der
  // Rückroll sagt das vor dem Start, statt die vorige Fassung für krank zu halten.
  it('refuses before any start when the operator host name is missing, and says which setting', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = w.snapshot();
    const { FLOVU_OPERATOR_HOST: _dropped, ...rest } = server.serverEnvValues;
    server.setServerEnv(envText(rest));
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    expect(w.steps()).not.toContain('stop');
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
    expect(result.output).not.toMatch(/nicht gesund/);
    w.expectUntouched(before);
    w.expectLeakFree(result.output);
  });

  // Eine vorige Fassung braucht den Betreiber-Zugang in app.env nicht unbedingt; der Rückroll prüft ihn nicht.
  it('rolls back even when app.env lacks the operator fields', async ({ server, w }) => {
    await twoReleases(w);
    server.setSecretFile('app', `PROBE_SECRET=${SECRET_MARKER}\n`);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it('warns with the number of migrations applied since the previous release', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 2);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/\b2 Migration/);
    expect(result.output).toMatch(/Datenbank bleibt umgebaut/);
  });

  it('counts the migrations of a failed deployment after the previous release, too', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 2);
    server.control('unhealthy', `${release('C').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(3));
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    server.clearControl('unhealthy');
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    expect(result.output).toMatch(/\b5 Migration/);
  });

  it('warns that the database may be migrated when a later run left the count unknown', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 0);
    server.control('out-migrate', 'connect\n');
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/Datenbank könnte umgebaut sein/);
  });

  it('does not warn when no migration ran since the previous release', async ({ server, w }) => {
    await w.deployOk('A', 4);
    await w.deployOk('B', 0);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toMatch(/Datenbank bleibt umgebaut/);
  });

  it('keeps the release files when the previous release does not become healthy', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    const before = w.snapshot();
    server.control('unhealthy', `${release('A').FLOVU_APP_IMAGE}\n`);
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    w.expectUntouched(before);
    expect(w.lastLog()).toMatch(/\brollback\b/);
    expect(w.lastLog()).toMatch(/\bfehler\b/);
  });

  it('refuses an old setting name in the server environment file or the shell, without its value', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = w.snapshot();
    const inShell = await server.rollback([], { env: { FLUVO_SECRETS_DIR: ENV_VALUE_MARKER } });
    expect(inShell.code).not.toBe(0);
    expect(inShell.output).toContain('FLUVO_SECRETS_DIR');
    expect(inShell.output).not.toContain(ENV_VALUE_MARKER);
    server.setServerEnv(
      `${envText(server.serverEnvValues)}FLUVO_ACME_DIR=${ENV_VALUE_MARKER}\n`,
    );
    const inFile = await server.rollback();
    expect(inFile.code).not.toBe(0);
    expect(inFile.output).toContain('FLUVO_ACME_DIR');
    expect(inFile.output).not.toContain(ENV_VALUE_MARKER);
    expect(w.steps()).not.toContain('up');
    w.expectUntouched(before);
  });

  it('refuses while another run holds the lock', async ({ server, w }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = w.snapshot();
    server.control('lock-busy');
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    w.expectUntouched(before);
  });

  it('shows no value from environment or secret files and no container output', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 1);
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
  });
});
