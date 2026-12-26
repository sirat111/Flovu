// Ablauf von `pnpm check:throwaway`: eigene Wegwerf-Datenbank starten, `pnpm check` dagegen laufen
// lassen, Datenbank wieder entfernen — auch nach Fehler oder Abbruch.
//
// `ctx.docker(args, { env, timeoutMs })` ruft Docker auf, `ctx.runCheck({ env, cwd })` startet die
// Prüfkette (cli.mjs, in Tests ein Ersatz). `ctx.isAlive(pid)` sagt, ob ein früherer Lauf noch lebt,
// `ctx.now`/`ctx.sleep` sind die Uhr, `ctx.onInterrupt(handler)` meldet eine Aufräumarbeit für einen
// Abbruch von außen an (Rückgabe: wieder abmelden). Zurück kommt der Exit-Code.
//
// Ausgegeben werden Containername, Port und Zeiten. Alles, was von Docker kommt, läuft durch die
// Schwärzung: Die Passwörter dieses Laufs erscheinen nie in der Ausgabe.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DockerTimeout, withoutDockerOverrides } from '../image-check/docker.mjs';
import { makeRedactor } from '../image-check/image-check.mjs';
import {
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

const READY_POLL_MS = 500;
const REMOVE_ATTEMPTS = 3;
const REMOVE_RETRY_MS = 1_000;
// Ein fehlendes Image lädt `docker run` erst herunter.
const RUN_TIMEOUT_MS = 600_000;
const SHORT_TIMEOUT_MS = 60_000;
const INTERRUPTED = 130;
const LOG_LINES = 20;
// Zeit, die der Dienst nach einer Frist in `docker run` noch zum Anlegen des Containers haben kann.
const RUN_SETTLE_MS = 2_000;

class Abort extends Error {}

/**
 * @param {string} text
 * @param {number} [count]
 */
const tail = (text, count = 10) => text.trimEnd().split('\n').slice(-count).join('\n');
/** @param {number} ms */
const seconds = (ms) => (ms / 1000).toFixed(1);

/** @param {Partial<NodeJS.ErrnoException> | undefined} error */
function describeError(error) {
  if (error instanceof Abort) return error.message;
  if (error instanceof DockerTimeout) return `Frist überschritten (${error.message}).`;
  return `unerwarteter Fehler (${error?.name ?? 'unbekannt'}${error?.code ? `, ${error.code}` : ''}).`;
}

/** @param {string} repoRoot */
function readPinnedImage(repoRoot) {
  const pinned = pinnedPostgisImage(readFileSync(join(repoRoot, 'docker-compose.yml'), 'utf8'));
  if (!pinned.ok) throw new Abort(pinned.reason);
  return pinned.image;
}

// Rollen der Anwendung, danach die nur lesende Sicherungsrolle (ADR 0062) und die Rolle des
// Betreiber-Bereichs (ADR 0069 A).
const SETUP_SCRIPTS = ['20-fluvo-roles.sh', '30-fluvo-backup-role.sh', '40-fluvo-operator-role.sh'];

/** @param {string} repoRoot */
function setupScripts(repoRoot) {
  return SETUP_SCRIPTS.map((fileName) => {
    const script = join(repoRoot, 'docker', 'postgres', 'init', fileName);
    if (!existsSync(script))
      throw new Abort(`Einrichtungs-Skript docker/postgres/init/${fileName} fehlt.`);
    return script;
  });
}

/**
 * @typedef {object} Context
 * @property {NodeJS.ProcessEnv} env
 * @property {string} [platform]
 * @property {number} pid
 * @property {string} repoRoot
 * @property {(args: string[], options: { env: NodeJS.ProcessEnv, timeoutMs: number }) => Promise<import('../image-check/docker.mjs').DockerResult>} docker
 * @property {(options: { env: NodeJS.ProcessEnv, cwd: string }) => Promise<{ code: number | null }>} runCheck
 * @property {string} [script]
 * @property {(pid: number) => boolean} isAlive
 * @property {() => number} now
 * @property {(ms: number) => Promise<unknown>} sleep
 * @property {number} readyTimeoutMs
 * @property {(text: string) => unknown} print
 * @property {(text: string) => unknown} printError
 * @property {(handler: () => Promise<void>) => () => unknown} onInterrupt
 * @param {Context} ctx
 * @returns {Promise<number>}
 */
export async function runThrowawayCheck(ctx) {
  /** @type {string[]} */
  const secrets = [];
  /** @param {string} text */
  const redact = (text) => makeRedactor(secrets)(text);
  const baseEnv = withoutDockerOverrides(ctx.env);
  const platform = ctx.platform ?? process.platform;
  /**
   * @param {string[]} args
   * @param {number} [timeoutMs]
   * @param {NodeJS.ProcessEnv} [env]
   */
  const docker = (args, timeoutMs = SHORT_TIMEOUT_MS, env = baseEnv) =>
    ctx.docker(args, { env, timeoutMs });

  let interrupted = false;
  /** @type {string | undefined} */
  let container;
  /** @type {Promise<boolean> | undefined} */
  let removal;

  /** @param {string} name */
  async function removeContainer(name) {
    let last = '';
    for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt += 1) {
      try {
        // Ohne --volumes: Das Werkzeug löscht nie Docker-Speicher. Der eigene Container hat dank tmpfs
        // keinen; ein Volume an einem fremd gestarteten Container bleibt stehen.
        const result = await docker(['rm', '--force', name]);
        // „No such container“ heißt: schon weg. Alles andere ist ein Rest.
        if (result.code === 0 || /no such container/i.test(result.stderr)) return true;
        last = tail(result.stderr, 3);
      } catch (error) {
        last = describeError(error);
      }
      if (attempt < REMOVE_ATTEMPTS) await ctx.sleep(REMOVE_RETRY_MS);
    }
    if (last !== '') ctx.printError(redact(last));
    ctx.printError(
      `FEHLER Container ${name} ließ sich nicht entfernen — von Hand: docker rm --force ${name}`,
    );
    return false;
  }

  // Einmal je Container: Signal-Handler und regulärer Abschluss teilen sich dasselbe Entfernen.
  // Das Versprechen steht fest, bevor der erste Docker-Aufruf läuft: Ein Signal mitten im Entfernen
  // wartet auf dasselbe Entfernen, statt ein zweites zu starten.
  const removeOwn = () => {
    if (container === undefined) return Promise.resolve(true);
    const name = container;
    removal ??= Promise.resolve().then(() => removeContainer(name));
    return removal;
  };

  const unregister = ctx.onInterrupt(async () => {
    interrupted = true;
    await removeOwn();
  });

  async function interruptedExit() {
    const removed = await removeOwn();
    ctx.printError(
      removed ? 'Abbruch von außen — Wegwerf-Datenbank entfernt.' : 'Abbruch von außen.',
    );
    return INTERRUPTED;
  }

  async function probe() {
    let result;
    try {
      result = await docker(['version', '--format', '{{.Server.Version}}']);
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Abort('Docker ist nicht installiert (docker fehlt).');
      throw error;
    }
    if (result.code !== 0) {
      throw new Abort('Docker-Dienst antwortet nicht — Docker Desktop bzw. den Dienst starten.');
    }
  }

  async function clearOrphans() {
    const listed = await docker([
      'ps',
      '--all',
      '--filter',
      `label=${OWNER_LABEL}`,
      '--filter',
      `label=${PLATFORM_LABEL}=${platform}`,
      '--filter',
      `name=^${CONTAINER_NAME_PREFIX}`,
      '--format',
      `{{.Names}}\t{{.Label "${OWNER_LABEL}"}}`,
    ]);
    if (listed.code !== 0) {
      ctx.printError(
        'Hinweis: Verwaiste Wegwerf-Container ließen sich nicht auflisten — weiter ohne Abräumen.',
      );
      return;
    }
    const orphans = selectOrphans(parseOwnedContainers(listed.stdout), {
      ownPid: ctx.pid,
      isAlive: ctx.isAlive,
    });
    for (const name of orphans) {
      if (interrupted) return;
      const removed = await removeContainer(name);
      if (removed) ctx.print(`Verwaisten Container ${name} eines beendeten Laufs entfernt.`);
    }
  }

  /**
   * @param {string} image
   * @param {string[]} initScripts
   * @param {import('./throwaway-db.mjs').Credentials} credentials
   */
  async function startContainer(image, initScripts, credentials) {
    container = newContainerName();
    let run;
    try {
      run = await docker(
        dockerRunArgs({ name: container, image, ownerPid: ctx.pid, initScripts, platform }),
        RUN_TIMEOUT_MS,
        dockerProcessEnv(ctx.env, { credentials, database: THROWAWAY_DATABASE }),
      );
    } catch (error) {
      if (error instanceof DockerTimeout) await removeIfCreated();
      throw error;
    }
    if (interrupted) {
      // Der Container kann nach dem Aufräumen des Signal-Handlers noch entstanden sein.
      removal = undefined;
      return;
    }
    if (run.code !== 0) {
      const detail = tail(`${run.stdout}\n${run.stderr}`);
      throw new Abort(`docker run ist fehlgeschlagen (Exit-Code ${run.code}):\n${redact(detail)}`);
    }
  }

  // Nach einer Frist kann der Dienst den Container trotzdem noch anlegen: kurz warten, per Name
  // nachsehen und gegebenenfalls entfernen.
  async function removeIfCreated() {
    await ctx.sleep(RUN_SETTLE_MS);
    const listed = await docker([
      'ps',
      '--all',
      '--filter',
      `name=^${container}$`,
      '--format',
      '{{.Names}}',
    ]);
    if (listed.code !== 0 || listed.stdout.includes(/** @type {string} */ (container)))
      await removeOwn();
  }

  async function isRunning() {
    const state = await docker([
      'inspect',
      '--format',
      '{{.State.Running}}',
      /** @type {string} */ (container),
    ]);
    return state.code === 0 && state.stdout.trim() === 'true';
  }

  async function setupFailure() {
    const logs = await docker([
      'logs',
      '--tail',
      String(LOG_LINES),
      /** @type {string} */ (container),
    ]);
    const text = tail(`${logs.stdout}\n${logs.stderr}`, LOG_LINES);
    const detail = text.trim() === '' ? '' : `\n${redact(text)}`;
    return new Abort(
      `Einrichtung der Datenbank gescheitert — der Container läuft nicht mehr.${detail}`,
    );
  }

  async function readPort() {
    const result = await docker(['port', /** @type {string} */ (container), '5432/tcp']);
    if (result.code !== 0)
      throw new Abort(`docker port ist fehlgeschlagen (Exit-Code ${result.code}).`);
    const parsed = parseDockerPort(result.stdout);
    if (!parsed.ok) throw new Abort(parsed.reason);
    return parsed.port;
  }

  async function waitUntilReady() {
    const startedAt = ctx.now();
    let last = '';
    for (;;) {
      // Erst über TCP bereit: Während der Ersteinrichtung lauscht PostgreSQL nur am Socket im Container.
      const result = await docker([
        'exec',
        /** @type {string} */ (container),
        'pg_isready',
        '--host',
        '127.0.0.1',
        '--username',
        'postgres',
        '--dbname',
        THROWAWAY_DATABASE,
      ]);
      if (interrupted) return false;
      if (result.code === 0) return true;
      // Beendet sich der Container (etwa weil das Rollen-Skript scheitert), wird er nie bereit.
      if (!(await isRunning())) throw await setupFailure();
      if (interrupted) return false;
      last = tail(`${result.stdout}\n${result.stderr}`, 3);
      if (ctx.now() - startedAt >= ctx.readyTimeoutMs) {
        throw new Abort(
          `Datenbank nach ${seconds(ctx.readyTimeoutMs)} s nicht bereit.${last.trim() === '' ? '' : `\n${redact(last)}`}`,
        );
      }
      await ctx.sleep(READY_POLL_MS);
      if (interrupted) return false;
    }
  }

  try {
    const script = ctx.script ?? 'check';
    const serve = servePortFrom(ctx.env, script);
    if (!serve.ok) throw new Abort(serve.reason);
    const image = readPinnedImage(ctx.repoRoot);
    const initScripts = setupScripts(ctx.repoRoot);
    await probe();
    await clearOrphans();
    if (interrupted) return await interruptedExit();

    const credentials = createCredentials();
    secrets.push(
      credentials.superuserPassword,
      credentials.appPassword,
      credentials.migratorPassword,
      credentials.backupPassword,
      credentials.operatorPassword,
    );
    const startedAt = ctx.now();
    await startContainer(image, initScripts, credentials);
    if (interrupted) return await interruptedExit();
    const port = await readPort();
    ctx.print(`Wegwerf-Datenbank ${container} startet auf 127.0.0.1:${port} …`);
    if (!(await waitUntilReady())) return await interruptedExit();
    ctx.print(
      `Wegwerf-Datenbank bereit nach ${seconds(ctx.now() - startedAt)} s — starte pnpm ${script}.`,
    );

    const check = await ctx.runCheck({
      env: checkChainEnv(ctx.env, {
        port,
        credentials,
        database: THROWAWAY_DATABASE,
        servePort: serve.port,
      }),
      cwd: ctx.repoRoot,
    });
    if (interrupted) return await interruptedExit();
    const code = exitCodeFor(check.code);

    const removed = await removeOwn();
    if (interrupted) return await interruptedExit();
    if (!removed) return code === 0 ? 1 : code;
    ctx.print(
      `Wegwerf-Datenbank ${container} entfernt. pnpm ${script} endete mit Exit-Code ${code}.`,
    );
    return code;
  } catch (error) {
    ctx.printError(`Abbruch: ${redact(describeError(error))}`);
    await removeOwn();
    return interrupted ? INTERRUPTED : 1;
  } finally {
    unregister();
  }
}
