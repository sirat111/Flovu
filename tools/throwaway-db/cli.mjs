// `pnpm check:throwaway` — die ganze Prüfkette `pnpm check` gegen eine eigene Wegwerf-Datenbank, für
// Arbeitsordner (Worktrees) ohne Umgebungsdatei.
//
// Startet einen PostGIS-Container (Image wie in docker-compose.yml, ohne Volume, Daten nur im
// Arbeitsspeicher, Port nur auf 127.0.0.1) mit frisch erzeugten Zugangsdaten, die nur im Arbeitsspeicher
// dieses Prozesses und in der Umgebung von Docker und der Prüfkette stehen. Danach wird der Container
// immer entfernt; nach einem harten Abbruch räumt der nächste Lauf ihn ab (Besitzer-Prozess lebt nicht
// mehr). Statt der ganzen Kette läuft auf Wunsch ein Skript aus THROWAWAY_SCRIPTS, etwa
// `test:db apps/api/test/x.db.test.ts` für einzelne Datenbank-Testdateien. Nicht abgedeckt: die übrige
// Vorführung — sie braucht die Umgebungsdatei.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { docker } from '../image-check/docker.mjs';
import { exitCodeFor, invocationFromArgs, THROWAWAY_SCRIPTS } from './throwaway-db.mjs';
import { runThrowawayCheck } from './workflow.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const READY_TIMEOUT_MS = 120_000;

const invocation = invocationFromArgs(process.argv.slice(2));
if (invocation === null) {
  process.stderr.write(
    `Erlaubt ist nur eines von: ${THROWAWAY_SCRIPTS.join(', ')}; nach test:e2e dürfen Spec-Dateien unter e2e/ folgen, nach test:db .db.test.ts-Dateien unter apps/ oder packages/.\n`,
  );
  process.exit(2);
}
const { script, extra } = invocation;

const interruptHandlers = new Set();
let stopping = false;
let activeCheck;

// Die Prüfkette läuft als eigener Prozessbaum (pnpm → vitest → Worker). Unter Windows beendet ein
// einfaches kill nur den obersten Prozess, darum dort den ganzen Baum über taskkill.
function stopCheckChain() {
  const child = activeCheck;
  if (child === undefined || child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    killer.on('error', (error) => {
      process.stderr.write(
        `Hinweis: Prüfkette ließ sich nicht beenden (taskkill: ${error?.code ?? error?.name ?? 'unbekannt'}).\n`,
      );
    });
  } else {
    child.kill('SIGTERM');
  }
}

async function onSignal() {
  // Ein zweites Signal heißt: nicht mehr warten. Was übrig bleibt, räumt der nächste Lauf ab.
  if (stopping) {
    process.stderr.write(
      'Zweiter Abbruch — beende sofort; der nächste Lauf räumt übrig Gebliebenes ab.\n',
    );
    process.exit(130);
  }
  stopping = true;
  process.stderr.write(
    'Abbruch von außen — beende die Prüfkette und entferne die Wegwerf-Datenbank …\n',
  );
  stopCheckChain();
  for (const handler of [...interruptHandlers]) {
    try {
      await handler();
    } catch (error) {
      process.stderr.write(
        `Hinweis: Aufräumen unvollständig (${error?.code ?? error?.name ?? 'unbekannt'}).\n`,
      );
    }
  }
}

// Strg+C (SIGINT), Beenden (SIGTERM) und unter Windows das Schließen des Fensters (SIGHUP).
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    void onSignal();
  });
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: Der Prozess lebt, gehört aber einem anderen Nutzer.
    return error?.code === 'EPERM';
  }
}

// pnpm ohne Shell starten: unter Windows wäre `pnpm.cmd` nur über eine Shell aufrufbar. pnpm nennt
// sich selbst in npm_execpath — als Skript für Node oder als eigenständiges Programm.
function pnpmCommand(env) {
  const execPath = env.npm_execpath;
  if (typeof execPath !== 'string' || execPath === '') {
    throw new Error('npm_execpath fehlt — über `pnpm check:throwaway` starten.');
  }
  if (/\.[cm]?js$/i.test(execPath)) {
    return { command: process.execPath, args: [execPath, script, ...extra] };
  }
  return { command: execPath, args: [script, ...extra] };
}

function runCheck({ env, cwd }) {
  const { command, args } = pnpmCommand(process.env);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    activeCheck = child;
    child.on('error', reject);
    child.on('close', (code) => {
      activeCheck = undefined;
      resolve({ code });
    });
  });
}

const ctx = {
  env: process.env,
  pid: process.pid,
  repoRoot: realpathSync.native(fileURLToPath(new URL('../..', import.meta.url))),
  docker: (args, options) => docker(args, options),
  runCheck,
  script,
  isAlive,
  now: () => Date.now(),
  sleep: (ms) => delay(ms),
  readyTimeoutMs: READY_TIMEOUT_MS,
  print: (text) => process.stdout.write(`${text}\n`),
  printError: (text) => process.stderr.write(`${text}\n`),
  onInterrupt: (handler) => {
    interruptHandlers.add(handler);
    return () => interruptHandlers.delete(handler);
  },
};

const startedAt = Date.now();
try {
  // Vor dem ersten Container: ohne pnpm-Pfad ließe sich die Prüfkette gar nicht starten.
  pnpmCommand(process.env);
  process.exitCode = exitCodeFor(await runThrowawayCheck(ctx));
} catch (error) {
  process.stderr.write(`Abbruch: ${error?.message ?? 'unerwarteter Fehler'}\n`);
  process.exitCode = 1;
}
process.stdout.write(
  `check:throwaway: ${((Date.now() - startedAt) / 1000).toFixed(0)} s insgesamt.\n`,
);
