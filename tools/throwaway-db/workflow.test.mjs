import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { DockerTimeout } from '../image-check/docker.mjs';
import {
  CONTAINER_NAME_PREFIX,
  OWNER_LABEL,
  PLATFORM_LABEL,
  THROWAWAY_DATABASE,
  pinnedPostgisImage,
} from './throwaway-db.mjs';
import { runThrowawayCheck } from './workflow.mjs';

// Der Ablauf von `pnpm check:throwaway` mit einem aufzeichnenden Ersatz für Docker und für den Start
// der Prüfkette: keine echten Prozesse, keine Wartezeit — die Uhr läuft nur, wenn der Ablauf schläft.

const repoRoot = realpathSync.native(fileURLToPath(new URL('../..', import.meta.url)));
const OWN_PID = 1000;
const DEAD_PID = 4242;
const LIVE_PID = 5151;
const PORT = 55001;
const ORPHAN = 'fluvo-throwaway-db-verwaist';
const FOREIGN = 'fluvo-throwaway-db-fremd-lebend';

const SUBCOMMANDS = {
  version: 'probe',
  info: 'probe',
  ps: 'list',
  run: 'run',
  port: 'port',
  exec: 'ready',
  inspect: 'state',
  logs: 'logs',
  rm: 'remove',
  stop: 'remove',
  kill: 'remove',
};

function optionValue(args, name) {
  const index = args.indexOf(name);
  if (index >= 0) return args[index + 1];
  return args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
}

// Namen am Ende eines Aufrufs wie `rm -f <name>` — alles, was keine Option ist.
const operands = (rest) => rest.filter((arg) => !arg.startsWith('-'));

// `answers[step]` ist eine Antwort, eine Funktion (Aufrufnummer) → Antwort, oder `{ throws: error }`.
// `before[step]` läuft vor der Antwort, etwa um einen Abbruch mit Strg+C nachzustellen.
function fakeDocker({ answers = {}, before = {}, existing = [] } = {}) {
  const log = [];
  const calls = [];
  const live = new Map(existing.map((c) => [c.name, c.ownerPid]));
  const seen = {};
  let created;
  const docker = async (args, options = {}) => {
    const sub = args[0] === 'container' ? args[1] : args[0];
    const rest = args[0] === 'container' ? args.slice(2) : args.slice(1);
    const step = SUBCOMMANDS[sub] ?? 'unknown';
    seen[step] = (seen[step] ?? 0) + 1;
    if (step === 'ready' && seen.ready > 1000) throw new Error('Bereitschaft ohne Ende abgefragt');
    const targets = step === 'remove' ? operands(rest) : [];
    log.push(step === 'remove' ? `remove:${targets.join(',')}` : step);
    calls.push({ step, args, env: options.env });
    if (before[step] !== undefined) await before[step](seen[step]);
    const given =
      typeof answers[step] === 'function' ? answers[step](seen[step], options) : answers[step];
    if (given?.throws !== undefined) throw given.throws;
    if (given !== undefined) {
      return { code: given.code ?? 0, stdout: given.stdout ?? '', stderr: given.stderr ?? '' };
    }
    switch (step) {
      case 'list':
        return {
          code: 0,
          stdout: [...live].map(([name, pid]) => `${name}\t${pid}\n`).join(''),
          stderr: '',
        };
      case 'run': {
        created = optionValue(args, '--name');
        const label = optionValue(args, '--label') ?? '';
        live.set(created, Number(label.slice(OWNER_LABEL.length + 1)));
        return { code: 0, stdout: 'f00dfeed\n', stderr: '' };
      }
      case 'state': {
        // `docker inspect --format {{.State.Running}} <name>`
        const name = rest[rest.length - 1];
        return live.has(name)
          ? { code: 0, stdout: 'true\n', stderr: '' }
          : { code: 1, stdout: '', stderr: `Error: No such object: ${name}\n` };
      }
      case 'port':
        return { code: 0, stdout: `127.0.0.1:${PORT}\n`, stderr: '' };
      case 'ready':
        // Erst beim zweiten Mal bereit: der Ablauf muss warten können.
        return seen.ready >= 2
          ? { code: 0, stdout: 'accepting connections\n', stderr: '' }
          : { code: 2, stdout: 'no response\n', stderr: '' };
      case 'remove': {
        const missing = targets.filter((name) => !live.has(name));
        for (const name of targets) live.delete(name);
        if (missing.length > 0) {
          return {
            code: 1,
            stdout: '',
            stderr: `Error response from daemon: No such container: ${missing.join(', ')}\n`,
          };
        }
        return { code: 0, stdout: `${targets.join('\n')}\n`, stderr: '' };
      }
      default:
        return { code: 0, stdout: '', stderr: '' };
    }
  };
  return {
    docker,
    log,
    calls,
    live,
    created: () => created,
    runCall: () => calls.find((c) => c.step === 'run'),
  };
}

let printed;
let errors;
let interrupts;
let clock;
let checkRuns;

const callerEnv = () => ({
  PATH: '/erfunden/bin',
  PGHOST: 'db.erfunden.invalid',
  PGPORT: '5432',
  PGDATABASE: 'fluvo',
  PGPASSWORD: 'erfunden-altes-passwort',
  COMPOSE_PROJECT_NAME: 'fluvo-pilot',
  DOCKER_HOST: 'tcp://erfunden.invalid:2375',
  FLOVU_APP_USER: 'alter_app',
  FLOVU_APP_PASSWORD: 'erfunden-alt-app',
  FLOVU_MIGRATOR_USER: 'alter_migrator',
  FLOVU_MIGRATOR_PASSWORD: 'erfunden-alt-migrator',
});

// Wie der Signal-Handler der CLI: alle angemeldeten Aufräumarbeiten ausführen.
const interrupt = async () => {
  for (const handler of [...interrupts]) await handler();
};

function context(fake, overrides = {}) {
  const { check, ...rest } = overrides;
  return {
    env: callerEnv(),
    pid: OWN_PID,
    repoRoot,
    docker: fake.docker,
    runCheck: async (options) => {
      fake.log.push('check');
      checkRuns.push(options);
      return check === undefined ? { code: 0 } : check(options);
    },
    isAlive: (pid) => pid === OWN_PID || pid === LIVE_PID,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    readyTimeoutMs: 30_000,
    print: (text) => printed.push(text),
    printError: (text) => errors.push(text),
    onInterrupt: (handler) => {
      interrupts.add(handler);
      return () => interrupts.delete(handler);
    },
    ...rest,
  };
}

const output = () => [...printed, ...errors].join('\n');
const removedOwn = (fake) => fake.log.includes(`remove:${fake.created()}`);

beforeEach(() => {
  printed = [];
  errors = [];
  interrupts = new Set();
  clock = 1_000_000;
  checkRuns = [];
});

describe('runThrowawayCheck', () => {
  it('probes docker, clears orphans, starts, waits, runs the check chain and removes the container', async () => {
    const fake = fakeDocker({
      existing: [
        { name: ORPHAN, ownerPid: DEAD_PID },
        { name: FOREIGN, ownerPid: LIVE_PID },
      ],
    });
    expect(await runThrowawayCheck(context(fake))).toBe(0);

    const at = (entry) => fake.log.indexOf(entry);
    const own = `remove:${fake.created()}`;
    expect(at('probe')).toBe(0);
    expect(at('list')).toBeGreaterThan(at('probe'));
    expect(at(`remove:${ORPHAN}`)).toBeGreaterThan(at('list'));
    expect(at('run')).toBeGreaterThan(at(`remove:${ORPHAN}`));
    expect(at('ready')).toBeGreaterThan(at('run'));
    expect(at('port')).toBeGreaterThan(at('run'));
    expect(at('check')).toBeGreaterThan(fake.log.lastIndexOf('ready'));
    expect(at('check')).toBeGreaterThan(at('port'));
    expect(at(own)).toBeGreaterThan(at('check'));

    expect(fake.log.filter((entry) => entry === 'run')).toHaveLength(1);
    expect(fake.log.filter((entry) => entry === 'check')).toHaveLength(1);
    expect([...fake.live.keys()]).toEqual([FOREIGN]);
    expect(interrupts.size).toBe(0);
  });

  it('starts the image pinned in the compose file', async () => {
    const fake = fakeDocker();
    await runThrowawayCheck(context(fake));
    const compose = readFileSync(join(repoRoot, 'docker-compose.yml'), 'utf8');
    const pinned = pinnedPostgisImage(compose);
    expect(pinned.ok).toBe(true);
    expect(fake.runCall().args).toContain(pinned.image);
  });

  // Rollen der Anwendung, Sicherungsrolle (ADR 0062) und Betreiber-Rolle (ADR 0069 A) — dieselben
  // Einrichtungs-Skripte wie auf dem Server, in Namensreihenfolge.
  it('mounts the setup scripts of the application, backup and operator roles', async () => {
    const fake = fakeDocker();
    await runThrowawayCheck(context(fake));
    const { args } = fake.runCall();
    const targets = args
      .filter((_arg, index) => args[index - 1] === '--mount')
      .map((value) => value.split(',').find((part) => part.startsWith('target=')));
    expect(targets).toEqual([
      'target=/docker-entrypoint-initdb.d/20-fluvo-roles.sh',
      'target=/docker-entrypoint-initdb.d/30-fluvo-backup-role.sh',
      'target=/docker-entrypoint-initdb.d/40-fluvo-operator-role.sh',
    ]);
  });

  it('gives docker the operator password only through its environment', async () => {
    const fake = fakeDocker();
    await runThrowawayCheck(context(fake));
    const { args, env } = fake.runCall();
    expect(env?.FLOVU_OPERATOR_USER).toBe('fluvo_operator');
    expect(env?.FLOVU_OPERATOR_PASSWORD).toMatch(/^[0-9a-f]{32,}$/);
    expect(args.join(' ')).not.toContain(env.FLOVU_OPERATOR_PASSWORD);
    expect(checkRuns[0]?.env.FLOVU_OPERATOR_PASSWORD).toBe(env.FLOVU_OPERATOR_PASSWORD);
  });

  it('stops before any container when docker is not installed', async () => {
    const missing = Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' });
    const fake = fakeDocker({ answers: { probe: { throws: missing } } });
    const code = await runThrowawayCheck(context(fake));
    expect(code).not.toBe(0);
    expect(fake.log).not.toContain('run');
    expect(fake.log).not.toContain('check');
    expect(errors.join('\n')).toMatch(/Docker/);
  });

  it('stops before any container when the docker daemon does not answer', async () => {
    const fake = fakeDocker({
      answers: { probe: { code: 1, stderr: 'Cannot connect to the Docker daemon\n' } },
    });
    const code = await runThrowawayCheck(context(fake));
    expect(code).not.toBe(0);
    expect(fake.log).not.toContain('run');
    expect(fake.log).not.toContain('check');
    expect(errors.join('\n')).toMatch(/Docker/);
  });

  it('removes the container and fails when the database is not ready in time', async () => {
    const fake = fakeDocker({ answers: { ready: { code: 2, stdout: 'no response\n' } } });
    const code = await runThrowawayCheck(context(fake, { readyTimeoutMs: 10_000 }));
    expect(code).not.toBe(0);
    expect(fake.log).not.toContain('check');
    expect(removedOwn(fake)).toBe(true);
    expect(fake.live.size).toBe(0);
    expect(clock - 1_000_000).toBeGreaterThanOrEqual(10_000);
  });

  it('passes the exit code of a failing check chain through and removes the container', async () => {
    const fake = fakeDocker();
    const code = await runThrowawayCheck(context(fake, { check: () => ({ code: 3 }) }));
    expect(code).toBe(3);
    expect(removedOwn(fake)).toBe(true);
    expect(fake.live.size).toBe(0);
  });

  it('cleans up and ends with 130 when interrupted during the check chain', async () => {
    const fake = fakeDocker();
    const code = await runThrowawayCheck(
      context(fake, {
        check: async () => {
          await interrupt();
          return { code: 1 };
        },
      }),
    );
    expect(code).toBe(130);
    expect(removedOwn(fake)).toBe(true);
    expect(fake.live.size).toBe(0);
    const afterInterrupt = fake.log.slice(fake.log.indexOf('check') + 1);
    expect(afterInterrupt).not.toContain('run');
    expect(fake.log.filter((entry) => entry === 'run')).toHaveLength(1);
    expect(interrupts.size).toBe(0);
  });

  it('starts no container when interrupted while clearing orphans', async () => {
    const fake = fakeDocker({ before: { list: interrupt } });
    const code = await runThrowawayCheck(context(fake));
    expect(code).toBe(130);
    expect(fake.log).not.toContain('run');
    expect(fake.log).not.toContain('check');
  });

  it('starts no check chain when interrupted while waiting for the database', async () => {
    const fake = fakeDocker({ before: { ready: interrupt } });
    const code = await runThrowawayCheck(context(fake));
    expect(code).toBe(130);
    expect(fake.log).not.toContain('check');
    expect(removedOwn(fake)).toBe(true);
    expect(fake.live.size).toBe(0);
  });

  it('fails after a green check chain and names the container when it cannot be removed', async () => {
    const fake = fakeDocker({
      answers: {
        remove: { code: 1, stderr: 'Error response from daemon: removal already in progress\n' },
      },
    });
    const code = await runThrowawayCheck(context(fake));
    expect(code).not.toBe(0);
    expect(errors.join('\n')).toContain(fake.created());
  });

  it('gives docker the passwords only through its environment, never as arguments', async () => {
    const fake = fakeDocker();
    await runThrowawayCheck(context(fake));
    const { args, env } = fake.runCall();
    for (const name of ['POSTGRES_PASSWORD', 'FLOVU_APP_PASSWORD', 'FLOVU_MIGRATOR_PASSWORD']) {
      expect(env?.[name]).toMatch(/^[0-9a-f]{32,}$/);
      expect(args.join(' ')).not.toContain(env[name]);
    }
    expect(Object.keys(env).some((name) => name.toUpperCase().startsWith('DOCKER_'))).toBe(false);
  });

  it('never prints a password that docker writes into its error output', async () => {
    const fake = fakeDocker({
      answers: {
        run: (_call, options) => ({
          code: 125,
          stderr: `docker: Error: bad env POSTGRES_PASSWORD=${options.env?.POSTGRES_PASSWORD} FLOVU_APP_PASSWORD=${options.env?.FLOVU_APP_PASSWORD} FLOVU_MIGRATOR_PASSWORD=${options.env?.FLOVU_MIGRATOR_PASSWORD}\n`,
        }),
      },
    });
    const code = await runThrowawayCheck(context(fake));
    expect(code).not.toBe(0);
    const { env } = fake.runCall();
    const text = output();
    expect(text).not.toBe('');
    for (const name of ['POSTGRES_PASSWORD', 'FLOVU_APP_PASSWORD', 'FLOVU_MIGRATOR_PASSWORD']) {
      expect(env?.[name]).toBeTruthy();
      expect(text).not.toContain(env[name]);
    }
  });

  it('never prints a password that docker writes while the database starts', async () => {
    const leaking = fakeDocker({
      answers: {
        ready: () => {
          const { env } = leaking.runCall();
          return { code: 2, stderr: `FATAL: password ${env.FLOVU_MIGRATOR_PASSWORD} rejected\n` };
        },
      },
    });
    const code = await runThrowawayCheck(context(leaking, { readyTimeoutMs: 1_000 }));
    expect(code).not.toBe(0);
    expect(output()).not.toContain(leaking.runCall().env.FLOVU_MIGRATOR_PASSWORD);
  });

  it('hands the check chain the throwaway database, never the caller environment', async () => {
    const fake = fakeDocker();
    const ctx = context(fake);
    await runThrowawayCheck(ctx);
    expect(checkRuns).toHaveLength(1);
    const { env } = checkRuns[0];
    const runEnv = fake.runCall().env;
    expect(env).not.toBe(ctx.env);
    expect(env).toMatchObject({
      PGHOST: '127.0.0.1',
      PGPORT: String(PORT),
      PGDATABASE: THROWAWAY_DATABASE,
      FLOVU_APP_USER: 'fluvo_app',
      FLOVU_APP_PASSWORD: runEnv.FLOVU_APP_PASSWORD,
      FLOVU_MIGRATOR_USER: 'fluvo_migrator',
      FLOVU_MIGRATOR_PASSWORD: runEnv.FLOVU_MIGRATOR_PASSWORD,
      PATH: '/erfunden/bin',
    });
    expect(env).not.toHaveProperty('PGPASSWORD');
    expect(env).not.toHaveProperty('COMPOSE_PROJECT_NAME');
    expect(env).not.toHaveProperty('DOCKER_HOST');
    expect(Object.values(env)).not.toContain(runEnv.POSTGRES_PASSWORD);
    expect(runEnv.FLOVU_DB_NAME).toBe(THROWAWAY_DATABASE);
  });
});

describe('runThrowawayCheck — port of the served app', () => {
  const withPort = (value, script) =>
    context(fakeDocker(), { env: { ...callerEnv(), FLOVU_PORT: value }, script });

  it('hands the port of the caller to the served app', async () => {
    expect(await runThrowawayCheck(withPort('3100', 'serve:e2e:env'))).toBe(0);
    expect(checkRuns[0].env.FLOVU_PORT).toBe('3100');
  });

  it('keeps the port away from the check chain', async () => {
    expect(await runThrowawayCheck(withPort('3100', 'check'))).toBe(0);
    expect(checkRuns[0].env).not.toHaveProperty('FLOVU_PORT');
  });

  it('stops before any container when the port is no port number', async () => {
    const fake = fakeDocker();
    const env = { ...callerEnv(), FLOVU_PORT: 'erfunden' };
    const code = await runThrowawayCheck(context(fake, { env, script: 'serve:e2e:env' }));
    expect(code).toBe(1);
    expect(fake.calls).toEqual([]);
    expect(checkRuns).toEqual([]);
    expect(output()).toContain('FLOVU_PORT');
    expect(output()).not.toContain('erfunden');
  });
});

describe('runThrowawayCheck — orphans, removal and exit codes', () => {
  it('passes the platform to the container label and to the orphan listing', async () => {
    const fake = fakeDocker();
    await runThrowawayCheck(context(fake, { platform: 'erfunden-os' }));
    expect(fake.runCall().args).toContain(`${PLATFORM_LABEL}=erfunden-os`);
    const list = fake.calls.find((c) => c.step === 'list');
    expect(list.args).toContain(`label=${PLATFORM_LABEL}=erfunden-os`);
    expect(list.args).toContain(`label=${OWNER_LABEL}`);
    expect(list.args).toContain(`name=^${CONTAINER_NAME_PREFIX}`);
  });

  it('never removes a labelled container without the tool prefix', async () => {
    const fake = fakeDocker({ existing: [{ name: 'fremder-container', ownerPid: DEAD_PID }] });
    expect(await runThrowawayCheck(context(fake))).toBe(0);
    expect(fake.log).not.toContain('remove:fremder-container');
    expect(fake.live.has('fremder-container')).toBe(true);
  });

  it('never asks docker to delete volumes', async () => {
    const fake = fakeDocker({ existing: [{ name: ORPHAN, ownerPid: DEAD_PID }] });
    await runThrowawayCheck(context(fake));
    const removes = fake.calls.filter((c) => c.step === 'remove');
    expect(removes.length).toBeGreaterThan(0);
    for (const { args } of removes) {
      expect(args.some((arg) => arg === '-v' || arg.startsWith('--volumes'))).toBe(false);
    }
  });

  it('fails when the check chain ends without an exit code', async () => {
    const fake = fakeDocker();
    const code = await runThrowawayCheck(context(fake, { check: () => ({ code: null }) }));
    expect(code).not.toBe(0);
    expect(removedOwn(fake)).toBe(true);
  });

  it('never reports success for an exit code a POSIX shell would read as 0', async () => {
    const fake = fakeDocker();
    const code = await runThrowawayCheck(context(fake, { check: () => ({ code: 256 }) }));
    expect(code).not.toBe(0);
    expect(code).toBeLessThanOrEqual(255);
  });

  it('ends with 1 and removes the container when the check chain cannot start', async () => {
    const fake = fakeDocker();
    const code = await runThrowawayCheck(
      context(fake, {
        check: () => {
          throw Object.assign(new Error('spawn erfunden ENOENT'), { code: 'ENOENT' });
        },
      }),
    );
    expect(code).toBe(1);
    expect(removedOwn(fake)).toBe(true);
    expect(fake.live.size).toBe(0);
  });

  it('prints the success line only when the removal worked', async () => {
    const fake = fakeDocker({
      answers: { remove: { code: 1, stderr: 'Error response from daemon: erfunden\n' } },
    });
    await runThrowawayCheck(context(fake));
    expect(output()).not.toMatch(/entfernt\./);
  });
});

describe('runThrowawayCheck — timeouts', () => {
  it('removes a container docker created after all when `docker run` times out', async () => {
    const fake = fakeDocker();
    const docker = async (args, options) => {
      const result = await fake.docker(args, options);
      if (args[0] === 'run') throw new DockerTimeout('run', 600_000);
      return result;
    };
    const code = await runThrowawayCheck(context(fake, { docker }));
    expect(code).not.toBe(0);
    expect(fake.live.size).toBe(0);
    expect(fake.log).not.toContain('check');
    expect(errors.join('\n')).toMatch(/Frist/);
    expect(errors.join('\n')).not.toMatch(/unerwarteter Fehler/);
  });

  for (const step of ['port', 'ready']) {
    it(`reports a timeout in ${step} clearly and removes the container`, async () => {
      const fake = fakeDocker({ answers: { [step]: { throws: new DockerTimeout(step, 60_000) } } });
      const code = await runThrowawayCheck(context(fake));
      expect(code).not.toBe(0);
      expect(fake.log).not.toContain('check');
      expect(removedOwn(fake)).toBe(true);
      expect(fake.live.size).toBe(0);
      expect(errors.join('\n')).toMatch(/Frist/);
      expect(errors.join('\n')).not.toMatch(/unerwarteter Fehler/);
    });
  }

  it('reports a timeout in `docker rm` and names the container', async () => {
    const fake = fakeDocker({ answers: { remove: { throws: new DockerTimeout('rm', 60_000) } } });
    const code = await runThrowawayCheck(context(fake));
    expect(code).not.toBe(0);
    expect(errors.join('\n')).toContain(fake.created());
    expect(errors.join('\n')).toMatch(/Frist/);
  });
});

describe('runThrowawayCheck — interrupts', () => {
  it('removes the container that `docker run` creates after an interrupt', async () => {
    const fake = fakeDocker();
    const docker = async (args, options) => {
      if (args[0] === 'run') await interrupt();
      return fake.docker(args, options);
    };
    const code = await runThrowawayCheck(context(fake, { docker }));
    expect(code).toBe(130);
    expect(fake.live.size).toBe(0);
    expect(fake.log).not.toContain('check');
  });

  it('ends with 130, names the container and claims no removal when it fails after an interrupt', async () => {
    const fake = fakeDocker({
      answers: { remove: { code: 1, stderr: 'Error response from daemon: erfunden\n' } },
    });
    const code = await runThrowawayCheck(
      context(fake, {
        check: async () => {
          await interrupt();
          return { code: 1 };
        },
      }),
    );
    expect(code).toBe(130);
    expect(errors.join('\n')).toContain(fake.created());
    expect(output()).not.toMatch(/Wegwerf-Datenbank entfernt/);
  });

  it('ends with 130 when the interrupt arrives during the final removal', async () => {
    const fake = fakeDocker({
      before: {
        remove: () => {
          void interrupt();
        },
      },
    });
    const code = await runThrowawayCheck(context(fake));
    expect(code).toBe(130);
    expect(fake.live.size).toBe(0);
  });
});

describe('runThrowawayCheck — failed database setup', () => {
  it('stops at once when the container exits, prints its redacted log and removes it', async () => {
    const leaking = fakeDocker({
      answers: {
        ready: { code: 2, stdout: 'no response\n' },
        state: { code: 0, stdout: 'false\n' },
        logs: () => ({
          code: 0,
          stdout: '',
          stderr: `psql: error: role erfunden ${leaking.runCall().env.FLOVU_APP_PASSWORD}\ninitdb: Einrichtung gescheitert\n`,
        }),
      },
    });
    const code = await runThrowawayCheck(context(leaking, { readyTimeoutMs: 120_000 }));
    expect(code).not.toBe(0);
    expect(leaking.log).not.toContain('check');
    expect(leaking.log).toContain('logs');
    expect(clock - 1_000_000).toBeLessThan(5_000);
    expect(output()).toContain('Einrichtung gescheitert');
    expect(output()).not.toContain(leaking.runCall().env.FLOVU_APP_PASSWORD);
    expect(removedOwn(leaking)).toBe(true);
  });
});
