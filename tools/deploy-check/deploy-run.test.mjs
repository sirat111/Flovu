// deploy.sh im Normalfall: erstes Ausrollen, über eine laufende Fassung, Abschlusszeilen.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import { it, MIGRATED, ROLE_ABORTS, STEPS, SUITE } from './deploy-script.test-support.mjs';
import {
  BACKUP_SKIPPED_EMPTY,
  digest,
  LEAK_MARKER,
  parseEnv,
  release,
  SECRET_MARKER,
} from './fake-server.test-support.mjs';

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
      .map((call) =>
        call.args.includes('compose') ? `${call.app} ${call.ops} ${call.backup}` : call.args,
      )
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
