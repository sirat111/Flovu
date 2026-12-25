// Einstieg des Sicherungs-Containers (ADR 0062): `serve` ist der Zeitplan (Sicherung und Schieber des
// Löschregisters), `once` die Sicherung vor einem Deploy, `fetch --latest|<name>` holt im Ernstfall eine
// Sicherung vom zweiten Ort, `decrypt <name>` öffnet sie; `register-fetch` und `register-decrypt` holen
// und öffnen das Löschregister (ADR 0066 Abschnitt 7). Prüft die Umgebung einmal beim Start und verdrahtet die echten Umsetzungen; das
// Verhalten selbst steckt in service.ts, run-backup.ts, fetch.ts und decrypt.ts und ist dort getestet.
import { link, readdir, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  loadConfig,
  loadDecryptConfig,
  loadFetchConfig,
  serveProblems,
  type BackupConfig,
} from './config.ts';
import { runDecrypt } from './decrypt.ts';
import { fileFailureMark } from './failure-mark.ts';
import { runFetch } from './fetch.ts';
import { httpHeartbeat, offHeartbeat, type Heartbeat, type WatcherEntry } from './heartbeat.ts';
import type { HeartbeatSettings } from './config.ts';
import { connectRegisterSource } from './database/register-source.ts';
import { runAgeBytes } from './register/age.ts';
import { parseCutoff } from './register/cutoff.ts';
import { runRegisterDecrypt } from './register/decrypt.ts';
import { REGISTER_FOLDER } from './register/entry.ts';
import { runRegisterFetch } from './register/fetch.ts';
import { registerPusher } from './register/push.ts';
import { fileStateStore } from './register/state-file.ts';
import { jsonLog, type Log } from './log.ts';
import { ageCommand, pgDumpCommand, pgRestoreCommand, runPipeline } from './pipeline.ts';
import { connectProbe } from './database/probe.ts';
import { connectSource } from './database/source.ts';
import { runOnce, serve, type RegisterLoop, type ServiceDeps } from './service.ts';
import {
  createS3Client,
  createS3ReadClient,
  createS3RegisterClient,
  s3Reader,
  s3RegisterStorage,
  s3Storage,
} from './storage/s3.ts';
import { localOnlyStorage, type BackupStorage } from './storage/storage.ts';
import { createReadStream } from 'node:fs';

const HEARTBEAT_TIMEOUT_MS = 10_000;
const EXIT_FAILED = 1;
const EXIT_BAD_CONFIG = 2;

function storageFor(config: BackupConfig): BackupStorage {
  if (config.storage.kind === 'local-only') return localOnlyStorage();
  return s3Storage(config.storage, createS3Client(config.storage), (path) =>
    createReadStream(path),
  );
}

function heartbeatFor(watcher: WatcherEntry, settings: HeartbeatSettings, log: Log): Heartbeat {
  if (settings.kind === 'off') return offHeartbeat();
  return httpHeartbeat({
    watcher,
    okUrl: settings.okUrl,
    failUrl: settings.failUrl,
    fetch,
    timeoutMs: HEARTBEAT_TIMEOUT_MS,
    log,
  });
}

// Schieber des Löschregisters (ADR 0066 Abschnitt 7): jede Minute (ADR 0066), nur mit zweitem Ort.
const REGISTER_INTERVAL_MS = 60_000;
// Eine verschlossene Zeile ist wenige hundert Bytes.
const REGISTER_CIPHER_MAX_BYTES = 64 * 1024;
const REGISTER_AGE_TIMEOUT_MS = 30_000;

function registerFor(config: BackupConfig, log: Log): RegisterLoop | undefined {
  if (config.storage.kind !== 's3') return undefined;
  const encrypt = ageCommand(config.recipient);
  const pusher = registerPusher({
    now: () => new Date(),
    openSource: () => connectRegisterSource(config.source),
    encrypt: (plain) =>
      runAgeBytes({
        command: encrypt,
        input: plain,
        maxOutputBytes: REGISTER_CIPHER_MAX_BYTES,
        timeoutMs: REGISTER_AGE_TIMEOUT_MS,
      }),
    storage: s3RegisterStorage(config.storage, createS3RegisterClient(config.storage)),
    state: fileStateStore(config.dir),
    heartbeat: heartbeatFor('register', config.register.heartbeat, log),
    log,
    lockSeconds: config.retention.lockSeconds,
    alarmSeconds: config.register.alarmSeconds,
  });
  return { tick: () => pusher.tick(), intervalMs: REGISTER_INTERVAL_MS };
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  try {
    await delay(ms, undefined, { signal });
  } catch (error) {
    // Ein Abbruch beendet nur das Warten; der Aufrufer sieht am Signal, dass er aufhören soll.
    if (!signal.aborted) throw error;
  }
}

// Obergrenze für einen Abzug samt Probe: Hängt ein Werkzeug, endet der Lauf als Fehlschlag statt still.
const RUN_TIMEOUT_MS = 6 * 3_600_000;

function deps(config: BackupConfig, log: Log, stop: AbortSignal): ServiceDeps {
  const commands = {
    dump: pgDumpCommand(config.source),
    encrypt: ageCommand(config.recipient),
    restore: pgRestoreCommand(config.probe),
  };
  return {
    config,
    now: () => new Date(),
    sleep,
    openSource: () => connectSource(config.source),
    openProbe: () => connectProbe(config.probe),
    pipeline: (partialPath) =>
      runPipeline({
        commands,
        partialPath,
        signal: AbortSignal.any([stop, AbortSignal.timeout(RUN_TIMEOUT_MS)]),
      }),
    storage: storageFor(config),
    heartbeat: heartbeatFor('backup', config.heartbeat, log),
    failureMark: fileFailureMark(config.dir),
    fs: {
      list: (dir) => readdir(dir),
      link: (from, to) => link(from, to),
      remove: (path) => rm(path, { force: true }),
    },
    log,
  };
}

function abortOnSignal(): AbortSignal {
  const controller = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => controller.abort());
  }
  return controller.signal;
}

// Meldungen der Befehle im Ernstfall gehen nach stderr. Ist dieses Rohr gebrochen (EPIPE), gehen sie
// verloren; ein unbehandelter Fehler ließe sonst den Lauf abstürzen, und der Exit-Code wäre nicht mehr
// der des Laufs.
function stderrLog(): Log {
  process.stderr.on('error', () => {
    // Nichts zu tun: Es gibt keinen anderen Ort für Meldungen, der Lauf geht weiter.
  });
  return jsonLog(
    (line) => process.stderr.write(`${line}\n`),
    () => new Date(),
  );
}

// Klartext nach stdout gibt es nur im Dienst `backup-open` (deploy/server/compose.yml), der weder Protokoll noch Netz
// hat. Im Dienst des Zeitplans schriebe Docker die Ausgabe ins Protokoll des Servers; erkennbar ist er an seinem
// Datenbank-Rechner, den der Dienst zum Öffnen nicht kennt.
function refusedHere(log: Log): boolean {
  if (process.env['FLOVU_BACKUP_DB_HOST'] === undefined) return false;
  log('wrong_service', { expected: 'backup-open' });
  return true;
}

// Öffnen im Ernstfall: stdout trägt nur den Klartext, jede Meldung geht nach stderr. Braucht nur den
// Ordner, nicht die Zugänge des Sicherungslaufs.
async function decryptMain(args: readonly string[]): Promise<number> {
  const log = stderrLog();
  if (refusedHere(log)) return EXIT_BAD_CONFIG;
  const loaded = loadDecryptConfig(process.env);
  if (!loaded.ok) {
    for (const problem of loaded.problems) log('config_invalid', { problem });
    return EXIT_BAD_CONFIG;
  }
  const result = await runDecrypt({
    // Genau ein Name; alles andere lehnt die Namensprüfung ab.
    name: args.length === 1 ? args[0] : undefined,
    dir: loaded.dir,
    stdin: process.stdin,
    stdout: process.stdout,
    stdoutIsTerminal: process.stdout.isTTY === true,
    log,
    signal: abortOnSignal(),
  });
  // Ein nie zu Ende gelesenes stdin hielte den Prozess sonst am Leben.
  process.stdin.destroy();
  if (result.ok) return 0;
  return result.reason === 'name_invalid' ? EXIT_BAD_CONFIG : EXIT_FAILED;
}

// Obergrenze für das Holen einer Sicherung: Hängt die Leitung, endet der Lauf, statt still zu warten.
const FETCH_TIMEOUT_MS = 2 * 3_600_000;

// Holen vom zweiten Ort im Ernstfall: stdout trägt nur den Namen der geholten Sicherung, jede Meldung
// geht nach stderr. Der Lese-Zugang kommt nur über stdin; den Zugang des Servers nutzt es nie.
async function fetchMain(args: readonly string[]): Promise<number> {
  const log = stderrLog();
  const loaded = loadFetchConfig(process.env);
  if (!loaded.ok) {
    for (const problem of loaded.problems) log('config_invalid', { problem });
    return EXIT_BAD_CONFIG;
  }
  const { dir, storage } = loaded.config;
  const result = await runFetch({
    args,
    dir,
    stdin: process.stdin,
    stdout: process.stdout,
    log,
    openReader: (credentials) => s3Reader(storage, createS3ReadClient(storage, credentials)),
    signal: AbortSignal.any([abortOnSignal(), AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
  });
  // Ein nie zu Ende gelesenes stdin hielte den Prozess sonst am Leben.
  process.stdin.destroy();
  if (result.ok) return 0;
  return result.reason === 'name_invalid' ? EXIT_BAD_CONFIG : EXIT_FAILED;
}

// Holen des Löschregisters im Ernstfall: wie `fetch`, nur alle Register-Objekte — nach einem Einbruch mit `--before` nur
// die, die der Speicher vor dem Zeitpunkt abgelegt hat. stdout trägt nur ihre Zahl.
async function registerFetchMain(args: readonly string[]): Promise<number> {
  const log = stderrLog();
  const [flag, time] = args;
  const before =
    args.length === 2 && flag === '--before' && time !== undefined
      ? parseCutoff(time, new Date())
      : undefined;
  if (args.length > 0 && before === undefined) {
    log('usage', {
      expected: 'register-fetch [--before JJJJ-MM-TTThh:mm:ssZ] (UTC, nicht in der Zukunft)',
    });
    return EXIT_BAD_CONFIG;
  }
  const loaded = loadFetchConfig(process.env);
  if (!loaded.ok) {
    for (const problem of loaded.problems) log('config_invalid', { problem });
    return EXIT_BAD_CONFIG;
  }
  const { dir, storage } = loaded.config;
  const location = { ...storage, prefix: `${storage.prefix}${REGISTER_FOLDER}` };
  const result = await runRegisterFetch({
    ...(before === undefined ? {} : { before }),
    dir,
    stdin: process.stdin,
    stdout: process.stdout,
    log,
    openReader: (credentials) => s3Reader(location, createS3ReadClient(location, credentials)),
    signal: AbortSignal.any([abortOnSignal(), AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
  });
  process.stdin.destroy();
  return result.ok ? 0 : EXIT_FAILED;
}

// Öffnen des Löschregisters im Ernstfall: stdout trägt nur die personenfreie Liste für `register:apply`.
async function registerDecryptMain(args: readonly string[]): Promise<number> {
  const log = stderrLog();
  if (refusedHere(log)) return EXIT_BAD_CONFIG;
  if (args.length > 0) {
    log('usage', { expected: 'register-decrypt (ohne Argumente)' });
    return EXIT_BAD_CONFIG;
  }
  const loaded = loadDecryptConfig(process.env);
  if (!loaded.ok) {
    for (const problem of loaded.problems) log('config_invalid', { problem });
    return EXIT_BAD_CONFIG;
  }
  const result = await runRegisterDecrypt({
    dir: loaded.dir,
    stdin: process.stdin,
    stdout: process.stdout,
    log,
    signal: abortOnSignal(),
  });
  process.stdin.destroy();
  return result.ok ? 0 : EXIT_FAILED;
}

async function main(): Promise<number> {
  const mode = process.argv[2];
  if (mode === 'decrypt') return decryptMain(process.argv.slice(3));
  if (mode === 'fetch') return fetchMain(process.argv.slice(3));
  if (mode === 'register-fetch') return registerFetchMain(process.argv.slice(3));
  if (mode === 'register-decrypt') return registerDecryptMain(process.argv.slice(3));
  const log = jsonLog(
    (line) => process.stdout.write(`${line}\n`),
    () => new Date(),
  );
  if (mode !== 'serve' && mode !== 'once') {
    log('usage', { expected: 'serve|once|decrypt|fetch|register-fetch|register-decrypt' });
    return EXIT_BAD_CONFIG;
  }
  const loaded = loadConfig(process.env);
  if (!loaded.ok) {
    // Nur Namen und Regeln, nie Werte (config.ts).
    for (const problem of loaded.problems) log('config_invalid', { problem });
    return EXIT_BAD_CONFIG;
  }
  if (mode === 'serve') {
    const problems = serveProblems(loaded.config);
    for (const problem of problems) log('config_invalid', { problem });
    if (problems.length > 0) return EXIT_BAD_CONFIG;
  }
  const signal = abortOnSignal();
  const service = deps(loaded.config, log, signal);
  if (mode === 'once') return runOnce(service, signal);
  const register = registerFor(loaded.config, log);
  // Ohne zweiten Ort gibt es nichts zu schieben; der Wächter des Registers bemerkt das ausbleibende Lebenszeichen.
  if (register === undefined) log('register_off', { storage: service.storage.kind });
  return serve(register === undefined ? service : { ...service, register }, signal);
}

process.exitCode = await main();
