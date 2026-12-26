import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkResetTarget, checkStartTarget, runGuard } from './db-guard.mjs';

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));

// Der Kindprozess darf nie ein echtes Docker erreichen: PATH zeigt auf einen leeren Ordner (fehlt PATH
// ganz, nimmt Node unter Windows den PATH des Elternprozesses), und das Arbeitsverzeichnis enthält
// weder docker-compose.yml noch .env.
function runCli(mode, values) {
  const empty = mkdtempSync(join(tmpdir(), 'fluvo-db-guard-cli-'));
  try {
    const env = { ...values, PATH: empty };
    if (process.env.SystemRoot !== undefined) env.SystemRoot = process.env.SystemRoot;
    return spawnSync(process.execPath, [cli, ...(mode === undefined ? [] : [mode])], {
      cwd: empty,
      env,
      encoding: 'utf8',
    });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}

describe('checkResetTarget (allow list)', () => {
  it('accepts the dev database or a *_test database in the default project', () => {
    expect(checkResetTarget({ PGDATABASE: 'fluvo' }).ok).toBe(true);
    expect(
      checkResetTarget({ PGDATABASE: 'fluvo_w2_test', COMPOSE_PROJECT_NAME: 'fluvo' }).ok,
    ).toBe(true);
    expect(checkResetTarget({ PGDATABASE: 'fluvo_test', COMPOSE_PROJECT_NAME: '' }).ok).toBe(true);
  });

  it('rejects every pilot name, even with a _test suffix', () => {
    for (const name of ['fluvo_pilot', 'fluvo_pilot_test', 'pilot_test', 'FLUVO_PILOT_TEST']) {
      expect(checkResetTarget({ PGDATABASE: name }).ok).toBe(false);
    }
  });

  it('rejects anything not on the list: other databases, a missing name, another project', () => {
    expect(checkResetTarget({ PGDATABASE: 'fluvo_production' }).ok).toBe(false);
    expect(checkResetTarget({}).ok).toBe(false);
    expect(checkResetTarget({ PGDATABASE: 'fluvo', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).ok).toBe(
      false,
    );
    expect(checkResetTarget({ PGDATABASE: 'fluvo', COMPOSE_PROJECT_NAME: 'kunde' }).ok).toBe(false);
  });
});

describe('checkStartTarget', () => {
  it('rejects a pilot database outside a pilot project, which would share the dev volume', () => {
    expect(checkStartTarget({ PGDATABASE: 'fluvo_pilot' }).ok).toBe(false);
    expect(checkStartTarget({ PGDATABASE: 'fluvo_pilot', COMPOSE_PROJECT_NAME: 'fluvo' }).ok).toBe(
      false,
    );
  });

  // Entwicklungs-.env kopiert, nur den Projektnamen geändert: Die Datenbank hieße dann `fluvo` im
  // Pilot-Volume, und seed, demo oder die DB-Tests dürften sie zurücksetzen.
  it('rejects a pilot project whose database is not named as a pilot database', () => {
    expect(checkStartTarget({ PGDATABASE: 'fluvo', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).ok).toBe(
      false,
    );
    expect(
      checkStartTarget({ PGDATABASE: 'fluvo_w2_test', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).ok,
    ).toBe(false);
  });

  it('accepts the pilot copy and the development setup', () => {
    expect(
      checkStartTarget({ PGDATABASE: 'fluvo_pilot', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).ok,
    ).toBe(true);
    expect(checkStartTarget({ PGDATABASE: 'fluvo' }).ok).toBe(true);
    expect(
      checkStartTarget({ PGDATABASE: 'fluvo_w2_test', COMPOSE_PROJECT_NAME: 'fluvo' }).ok,
    ).toBe(true);
  });
});

// Ersatz für Docker: `ps` meldet, ob der Container läuft; `psql` liefert die Datenbanken im Volume.
function fakeDocker({
  running = true,
  psCode = 0,
  databases = ['postgres', 'fluvo'],
  psqlCode = 0,
} = {}) {
  const calls = [];
  const run = async ({ args }) => {
    calls.push(args);
    if (args.includes('ps')) return { code: psCode, stdout: running ? 'abc123\n' : '', stderr: '' };
    return { code: psqlCode, stdout: `${databases.join('\n')}\n`, stderr: '' };
  };
  return { run, calls };
}

describe('runGuard', () => {
  it('allows the reset when the running server holds no pilot database', async () => {
    const docker = fakeDocker({ databases: ['postgres', 'template0', 'fluvo', 'fluvo_w2_test'] });
    const result = await runGuard({ env: { PGDATABASE: 'fluvo' }, run: docker.run });
    expect(result.ok).toBe(true);
    expect(docker.calls).toHaveLength(2);
  });

  it('stops when the volume holds a pilot database although the names look harmless', async () => {
    const docker = fakeDocker({ databases: ['postgres', 'fluvo', 'fluvo_pilot'] });
    const result = await runGuard({ env: { PGDATABASE: 'fluvo' }, run: docker.run });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('fluvo_pilot');
  });

  it('stops when no container is running, because the volume cannot be looked into', async () => {
    const docker = fakeDocker({ running: false });
    const result = await runGuard({ env: { PGDATABASE: 'fluvo' }, run: docker.run });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('pnpm db:up');
    expect(docker.calls).toHaveLength(1);
  });

  it('stops when docker cannot be asked or the database list cannot be read', async () => {
    expect(
      (await runGuard({ env: { PGDATABASE: 'fluvo' }, run: fakeDocker({ psCode: 1 }).run })).ok,
    ).toBe(false);
    expect(
      (await runGuard({ env: { PGDATABASE: 'fluvo' }, run: fakeDocker({ psqlCode: 2 }).run })).ok,
    ).toBe(false);
    const throwing = async () => {
      throw Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' });
    };
    expect((await runGuard({ env: { PGDATABASE: 'fluvo' }, run: throwing })).ok).toBe(false);
  });

  it('never asks docker when the names are already refused', async () => {
    const docker = fakeDocker();
    const result = await runGuard({ env: { PGDATABASE: 'fluvo_pilot' }, run: docker.run });
    expect(result.ok).toBe(false);
    expect(docker.calls).toHaveLength(0);
  });
});

describe('db-guard cli', () => {
  it('reset: exits non-zero for a pilot database and names the reason', () => {
    const result = runCli('reset', { PGDATABASE: 'fluvo_pilot' });
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
    expect(result.stderr).toContain('Abbruch');
  });

  it('reset: exits non-zero for a pilot compose project', () => {
    const result = runCli('reset', { PGDATABASE: 'fluvo', COMPOSE_PROJECT_NAME: 'fluvo-pilot' });
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
  });

  it('reset: exits non-zero when docker cannot be reached to look into the volume', () => {
    const result = runCli('reset', { PGDATABASE: 'fluvo' });
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
    expect(result.stderr).toContain('Abbruch');
  });

  it('up: refuses a pilot database without its own project, accepts the pilot copy', () => {
    const refused = runCli('up', { PGDATABASE: 'fluvo_pilot' });
    expect(refused.status).not.toBe(0);
    expect(refused.status).not.toBeNull();
    expect(refused.stderr).toContain('COMPOSE_PROJECT_NAME');
    expect(
      runCli('up', { PGDATABASE: 'fluvo_pilot', COMPOSE_PROJECT_NAME: 'fluvo-pilot' }).status,
    ).toBe(0);
  });

  it('refuses a missing or unknown mode', () => {
    expect(runCli(undefined, { PGDATABASE: 'fluvo' }).status).not.toBe(0);
    expect(runCli('wipe', { PGDATABASE: 'fluvo' }).status).not.toBe(0);
  });
});

describe('package scripts', () => {
  const scripts = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ).scripts;

  it('db:reset runs the reset guard before removing any volume', () => {
    const script = scripts['db:reset'];
    const guard = script.indexOf('tools/db-guard/cli.mjs reset');
    const down = script.indexOf('down -v');
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(guard).toBeLessThan(down);
    // `&&`: scheitert der Wächter, läuft der Rest nicht.
    expect(script.slice(guard, down)).toContain('&&');
  });

  it('db:up and db:migrate run the start guard first', () => {
    for (const [name, next] of [
      ['db:up', 'docker compose up'],
      ['db:migrate', 'drizzle-kit'],
    ]) {
      const script = scripts[name];
      // Zuerst der Wächter mit derselben Umgebungsdatei, nur bei Erfolg (`&&`) der eigentliche Befehl.
      expect(script.startsWith('node --env-file=.env tools/db-guard/cli.mjs up && ')).toBe(true);
      expect(script.indexOf(next)).toBeGreaterThan(0);
    }
  });
});
