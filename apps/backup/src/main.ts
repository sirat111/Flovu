// Einstieg des Sicherungs-Containers (ADR 0062): `serve` ist der Zeitplan, `once` die Sicherung vor
// einem Deploy, `fetch --latest|<name>` holt im Ernstfall eine Sicherung vom zweiten Ort, `decrypt
// <name>` öffnet sie. Prüft die Umgebung einmal beim Start und verdrahtet die echten Umsetzungen; das
// Verhalten selbst steckt in service.ts, run-backup.ts, fetch.ts und decrypt.ts und ist dort getestet.
import { link, readdir, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { loadConfig, loadDecryptConfig, loadFetchConfig, type BackupConfig } from './config.ts';
import { runDecrypt } from './decrypt.ts';
import { runFetch } from './fetch.ts';
import { httpHeartbeat, offHeartbeat, type Heartbeat } from './heartbeat.ts';
import { jsonLog, type Log } from './log.ts';
import { ageCommand, pgDumpCommand, pgRestoreCommand, runPipeline } from './pipeline.ts';
import { connectProbe } from './database/probe.ts';
import { connectSource } from './database/source.ts';
import { runOnce, serve, type ServiceDeps } from './service.ts';
import { createS3Client, createS3ReadClient, s3Reader, s3Storage } from './storage/s3.ts';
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

function heartbeatFor(config: BackupConfig, log: Log): Heartbeat {
  if (config.heartbeat.kind === 'off') return offHeartbeat();
  return httpHeartbeat({
    okUrl: config.heartbeat.okUrl,
    failUrl: config.heartbeat.failUrl,
    fetch,
    timeoutMs: HEARTBEAT_TIMEOUT_MS,
    log,
  });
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
    heartbeat: heartbeatFor(config, log),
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

// Öffnen im Ernstfall: stdout trägt nur den Klartext, jede Meldung geht nach stderr. Braucht nur den
// Ordner, nicht die Zugänge des Sicherungslaufs.
async function decryptMain(args: readonly string[]): Promise<number> {
  const log = stderrLog();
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

async function main(): Promise<number> {
  const mode = process.argv[2];
  if (mode === 'decrypt') return decryptMain(process.argv.slice(3));
  if (mode === 'fetch') return fetchMain(process.argv.slice(3));
  const log = jsonLog(
    (line) => process.stdout.write(`${line}\n`),
    () => new Date(),
  );
  if (mode !== 'serve' && mode !== 'once') {
    log('usage', { expected: 'serve|once|decrypt|fetch' });
    return EXIT_BAD_CONFIG;
  }
  const loaded = loadConfig(process.env);
  if (!loaded.ok) {
    // Nur Namen und Regeln, nie Werte (config.ts).
    for (const problem of loaded.problems) log('config_invalid', { problem });
    return EXIT_BAD_CONFIG;
  }
  const signal = abortOnSignal();
  const service = deps(loaded.config, log, signal);
  return mode === 'serve' ? serve(service, signal) : runOnce(service, signal);
}

process.exitCode = await main();
