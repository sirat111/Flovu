// `pnpm check:image <image> <app|ops> [--network <netz>]` — prüft ein gebautes Image (ADR 0059 Frage 3).
//
//   beide Ziele  Einstellungen (Nutzer, Arbeitsordner, Variablen, ONBUILD, Volumes), Bau-Verlauf und
//                Labels ohne Zuweisung von Geheimnissen, Dateiliste unter /app, Schlüssel-Suche im Inhalt,
//                nichts unter /app für `node` beschreibbar, keine Änderung außerhalb von /app gegenüber
//                dem Basis-Image
//   app          kein Paketmanager; Fehlstart ohne Umgebung nennt nur Feldnamen; Start mit migrierter
//                Datenbank antwortet auf /api/health mit 200 (der Server startet nur, wenn alle Migrationen
//                angewandt sind — deshalb vorher das Ziel ops prüfen); SIGTERM beendet den Container mit
//                Exit-Code 0
//   ops          Migrationen nur laut Journal; läuft nicht als root; `drizzle-kit migrate` fehlerfrei
//
// Jede Suche hat einen Anker, der in ihrem Ergebnis stehen muss, und ihr Exit-Code wird ausgewertet: Eine
// gescheiterte Suche bricht ab, statt als „nichts gefunden“ durchzugehen. Jeder angelegte Container wird
// entfernt, auch bei Fehler, Frist, Strg+C oder SIGTERM.
//
// Den Datenbank-Zugang liefert die Umgebung des Aufrufers (PGHOST, PGPORT, PGDATABASE, dazu für app
// FLUVO_APP_USER/FLUVO_APP_PASSWORD, für ops FLUVO_MIGRATOR_USER/FLUVO_MIGRATOR_PASSWORD). Die Prüfung
// migriert und startet den Server: Sie bricht vor dem ersten Container ab, wenn PGDATABASE nicht auf
// `_image_check` endet. An die Container gehen nur diese Namen; ihre Werte erscheinen nie in der Ausgabe.
// `--network` hängt die Container in das Netz der Datenbank (in der CI: host). Nicht Teil von
// `pnpm check`: braucht Docker.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createContainerRegistry, verdict } from './containers.mjs';
import { DockerTimeout, assertReference as checkReference, docker } from './docker.mjs';
import {
  KEY_PATTERNS,
  TARGETS,
  baseImageFromDockerfile,
  checkImageConfig,
  checkThrowawayDatabase,
  diffOutsideApp,
  findForbiddenPaths,
  findPackageManagers,
  findUnjournaledMigrations,
  historyFindings,
  keyScanFindings,
  makeRedactor,
  parseFileEntries,
  requireAnchor,
  writableFindings,
} from './image-check.mjs';

const DB_BASE = ['PGHOST', 'PGPORT', 'PGDATABASE'];
const RUNTIME_ENV = [...DB_BASE, 'FLUVO_APP_USER', 'FLUVO_APP_PASSWORD'];
const MIGRATOR_ENV = [...DB_BASE, 'FLUVO_MIGRATOR_USER', 'FLUVO_MIGRATOR_PASSWORD'];

const HEALTH_DEADLINE_MS = 60_000;
const HEALTH_RETRY_MS = 250;
// Ein Fehlstart endet in Sekunden; hängt er, ist das selbst der Befund.
const FAILED_START_TIMEOUT_MS = 30_000;
// Der Server gibt laufenden Anfragen bis zu 10 s (server.ts); danach schickt Docker SIGKILL (Exit 137).
const STOP_GRACE_SECONDS = 15;
const HEALTH_PROBE =
  "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.status === 200 ? 0 : 2), () => process.exit(3))";
const LISTENING_LINE = 'Server listening at';
const MAX_LISTED = 50;

const SERVER_ENTRY = '/app/apps/api/src/server.ts';
const NODE_BINARY = '/usr/local/bin/node';
const JOURNAL = '/app/packages/db/migrations/meta/_journal.json';
// Diese Pfade setzt Docker bei jedem Start neu; sie sagen nichts über das Image.
const RUNTIME_FILES = new Set([
  '/etc/hosts',
  '/etc/hostname',
  '/etc/resolv.conf',
  '/etc/mtab',
  '/.dockerenv',
]);
// Gewollt entfernt im Ziel app (Dockerfile): die Paketmanager der Basis.
const REMOVED_IN_APP = [
  '/usr/local/bin/npm',
  '/usr/local/bin/npx',
  '/usr/local/bin/corepack',
  '/usr/local/bin/yarn',
  '/usr/local/bin/yarnpkg',
  '/usr/local/lib/node_modules/npm',
  '/usr/local/lib/node_modules/corepack',
];

class Abort extends Error {}

const registry = createContainerRegistry(async (name) => {
  const result = await docker(['rm', '-f', name]);
  // „No such container“ heißt: schon weg (etwa durch --rm). Alles andere ist ein Rest.
  if (result.code !== 0 && !/no such container/i.test(result.stderr)) {
    throw new Error('Entfernen gescheitert');
  }
});

// Zwischendurch aufräumen; was sich nicht entfernen lässt, bleibt gemerkt und zählt am Ende als Fehler.
async function cleanUp() {
  await registry.removeAll();
}

// Ein Signal setzt nur das Merkmal: Danach entsteht kein neuer Container mehr, der laufende Schritt endet,
// und `main` räumt wie bei jedem Abbruch auf.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (registry.stopped()) return;
    registry.stop();
    console.error('Abbruch von außen — beende den laufenden Schritt und räume die Container ab …');
  });
}

function assertNotInterrupted() {
  if (registry.stopped()) throw new Abort('von außen abgebrochen.');
}

function track(name) {
  assertNotInterrupted();
  registry.track(name);
}

function assertReference(value, what) {
  try {
    return checkReference(value, what);
  } catch (error) {
    throw new Abort(error.message);
  }
}

function parseArgs(argv) {
  const [image, target, ...rest] = argv;
  if (image === undefined || target === undefined) {
    throw new Abort('Aufruf: pnpm check:image <image> <app|ops> [--network <netz>]');
  }
  if (!TARGETS.includes(target))
    throw new Abort(`Unbekanntes Ziel. Erlaubt: ${TARGETS.join(', ')}.`);
  let network;
  if (rest.length === 2 && rest[0] === '--network') network = assertReference(rest[1], '--network');
  else if (rest.length !== 0) throw new Abort('Unbekannte Option. Erlaubt: --network <netz>.');
  return { image: assertReference(image, 'image'), target, network };
}

function tail(text, lines = 20) {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

function requireEnv(env, names) {
  const missing = names.filter((name) => (env[name] ?? '') === '');
  if (missing.length > 0) throw new Abort(`Umgebung unvollständig (fehlt: ${missing.join(', ')}).`);
}

function envFlags(names) {
  // `-e NAME` ohne Wert: Docker übernimmt den Wert aus der eigenen Umgebung, er steht nie in der Befehlszeile.
  return names.flatMap((name) => ['-e', name]);
}

function networkFlags(network) {
  return network === undefined ? [] : ['--network', network];
}

function anchored(list, anchor, what) {
  try {
    requireAnchor(list, anchor, what);
  } catch (error) {
    throw new Abort(error.message);
  }
}

// Ein Container je Aufruf, mit Namen und gemerkt, damit er auch bei Frist oder Abbruch entfernt wird.
async function runOnce(options, image, command, { timeoutMs = 120_000 } = {}) {
  const name = registry.newName();
  track(name);
  try {
    return await docker(['run', '--rm', '--name', name, ...options, image, ...command], {
      timeoutMs,
    });
  } finally {
    await cleanUp();
  }
}

// Eine Suche, die nicht mit Exit-Code 0 endet, ist gescheitert — kein „nichts gefunden“.
// Ein Ordner, den der Nutzer nicht betreten darf, kann für ihn auch nichts Beschreibbares enthalten; bei
// `allowDenied` gilt find mit Exit-Code 1 deshalb als gelungen, wenn jede Fehlerzeile nur das meldet.
const DENIED = /^find: .*: Permission denied$/;

async function search(
  what,
  options,
  image,
  command,
  { okCodes = [0], timeoutMs = 300_000, allowDenied = false } = {},
) {
  const result = await runOnce(['--network', 'none', ...options], image, command, { timeoutMs });
  const denied =
    allowDenied &&
    result.code === 1 &&
    records(result.stderr, '\n').every((line) => DENIED.test(line.trim()));
  if (!okCodes.includes(result.code) && !denied) {
    throw new Abort(`${what}: Suche gescheitert (Exit-Code ${result.code}).`);
  }
  return result.stdout;
}

const records = (text, separator = '\0') => text.split(separator).filter((r) => r !== '');

function reportPaths(report, label, paths) {
  for (const path of paths.slice(0, MAX_LISTED)) report.fail(`${label}: ${path}`);
  if (paths.length > MAX_LISTED)
    report.fail(`… und ${paths.length - MAX_LISTED} weitere (${label})`);
}

async function preflight(image) {
  let server;
  try {
    server = await docker(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 30_000 });
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Abort('Docker ist nicht installiert (docker fehlt).');
    throw error;
  }
  if (server.code !== 0 || server.stdout.trim() === '') {
    throw new Abort('Docker-Dienst läuft nicht — Docker Desktop bzw. den Dienst starten.');
  }
  const inspect = await docker(['image', 'inspect', '--format', '{{json .Config}}', image]);
  if (inspect.code !== 0) throw new Abort('Image nicht gefunden — zuerst bauen.');
  return JSON.parse(inspect.stdout);
}

async function checkConfigAndHistory(report, image, config, target) {
  const violations = checkImageConfig(config, target);
  for (const v of violations) report.fail(`Einstellung (${v.rule}): ${v.message}`);
  if (violations.length === 0)
    report.pass(
      'Einstellungen: Nutzer ohne Root, Arbeitsordner /app, keine Zugangs-Variablen, kein ONBUILD, kein Volume',
    );

  const history = await docker(['history', '--no-trunc', '--format', '{{.CreatedBy}}', image]);
  if (history.code !== 0) throw new Abort('Bau-Verlauf: Abfrage gescheitert.');
  const steps = records(history.stdout, '\n').map((line) => line.trim());
  let found;
  try {
    found = historyFindings(steps, config.Labels);
  } catch (error) {
    throw new Abort(error.message);
  }
  for (const name of found.assigned) report.fail(`Bau-Verlauf oder Label weist ${name} zu`);
  // Gemeldet werden Schritt-Nummer (1 = jüngster Schritt) und Label-Name, nie der Inhalt.
  for (const step of found.keySteps)
    report.fail(`Bau-Verlauf: Schritt ${step} enthält eine Schlüsselform`);
  for (const label of found.keyLabels) report.fail(`Label ${label} enthält eine Schlüsselform`);
  if (found.assigned.length + found.keySteps.length + found.keyLabels.length === 0)
    report.pass(
      `Bau-Verlauf (${steps.length} Schritte) und Labels: keine Zuweisung von Geheimnissen, keine der ${KEY_PATTERNS.length} geprüften Schlüsselformen`,
    );
}

async function listApp(image) {
  // Als root, damit kein Ordner wegen fehlender Rechte aus der Liste fällt.
  const out = await search('Dateiliste', ['--user', '0', '--entrypoint', 'find'], image, [
    '/app',
    '(',
    '-type',
    'f',
    '-o',
    '-type',
    'l',
    ')',
    '-print0',
  ]);
  const paths = records(out);
  anchored(paths, SERVER_ENTRY, 'Dateiliste');
  return paths;
}

async function checkFiles(report, image, target, paths) {
  const forbidden = findForbiddenPaths(paths, target);
  reportPaths(report, 'Verbotene Datei', forbidden);
  if (forbidden.length === 0)
    report.pass(`Dateiliste: ${paths.length} Einträge unter /app, nichts Verbotenes`);

  // Als der Nutzer des Images. Der Anker ist package.json: entweder als beschreibbar gemeldet oder als
  // Zeichen, dass die Suche bis dorthin kam.
  const out = await search('Schreibrechte', ['--entrypoint', 'find'], image, [
    '/app',
    '(',
    '-writable',
    '-printf',
    'W %p\\0',
    ')',
    '-o',
    '(',
    '-path',
    '/app/package.json',
    '-printf',
    'A %p\\0',
    ')',
  ]);
  const writable = anchoredWritable(records(out), '/app/package.json');
  reportPaths(report, 'Für den Nutzer beschreibbar', writable);
  if (writable.length === 0) report.pass('Unter /app ist nichts für den Nutzer beschreibbar');
}

function anchoredWritable(entries, anchor) {
  try {
    return writableFindings(entries, anchor);
  } catch (error) {
    throw new Abort(error.message);
  }
}

// Außerhalb von /app darf der Nutzer des Images nur in die Ordner für flüchtige Daten und sein Zuhause
// schreiben; sonst könnte er etwa seinen eigenen Interpreter ersetzen. /app prüft checkFiles.
// /run/lock (und /var/lock, der darauf zeigt) ist im Debian-Basis-Image wie /tmp für alle beschreibbar
// (Sticky-Bit) — ein Ort für Sperrdateien, kein Programm.
const WRITABLE_OUTSIDE_APP = [
  '/tmp',
  '/var/tmp',
  '/run/lock',
  '/var/lock',
  '/home/node',
  '/proc',
  '/sys',
  '/dev',
  '/app',
];

async function checkWritableOutsideApp(report, image) {
  const pruned = WRITABLE_OUTSIDE_APP.flatMap((path, i) =>
    i === 0 ? ['-path', path] : ['-o', '-path', path],
  );
  const out = await search(
    'Schreibrechte außerhalb von /app',
    ['--entrypoint', 'find'],
    image,
    [
      '/',
      '-xdev',
      '(',
      ...pruned,
      ')',
      '-prune',
      '-o',
      '(',
      '-writable',
      '-printf',
      'W %p\\0',
      ')',
      '-o',
      '(',
      '-path',
      NODE_BINARY,
      '-printf',
      'A %p\\0',
      ')',
    ],
    { allowDenied: true },
  );
  const writable = anchoredWritable(records(out), NODE_BINARY);
  reportPaths(report, 'Für den Nutzer beschreibbar (außerhalb von /app)', writable);
  if (writable.length === 0)
    report.pass(
      'Außerhalb von /app ist für den Nutzer nichts beschreibbar außer /tmp, /var/tmp, /run/lock und /home/node',
    );
}

async function checkKeyMaterial(report, image) {
  // grep -c meldet jede durchsuchte Datei mit ihrer Trefferzahl; Exit-Code 1 heißt „kein Treffer“, 2 Fehler.
  const out = await search(
    'Schlüssel-Suche',
    ['--user', '0', '--entrypoint', 'grep'],
    image,
    ['-rcE', '--exclude-dir=node_modules', ...KEY_PATTERNS.flatMap((p) => ['-e', p]), '/app'],
    { okCodes: [0, 1] },
  );
  let found;
  try {
    found = keyScanFindings(out, SERVER_ENTRY);
  } catch (error) {
    throw new Abort(error.message);
  }
  reportPaths(report, 'Schlüssel-Form im Inhalt', found);
  if (found.length === 0)
    report.pass(
      `Schlüssel-Suche außerhalb von node_modules: keine der ${KEY_PATTERNS.length} geprüften Schlüsselformen`,
    );
}

async function listOutsideApp(image) {
  const out = await search(
    'Dateien außerhalb von /app',
    ['--user', '0', '--entrypoint', 'find'],
    image,
    [
      '/',
      '-xdev',
      '(',
      '-path',
      '/app',
      '-o',
      '-path',
      '/proc',
      '-o',
      '-path',
      '/sys',
      '-o',
      '-path',
      '/dev',
      ')',
      '-prune',
      '-o',
      '(',
      '-type',
      'f',
      '-o',
      '-type',
      'l',
      '-o',
      '-type',
      'd',
      ')',
      '-printf',
      '%y %m %u %g %s %T@ %p\\0',
    ],
  );
  const entries = parseFileEntries(out);
  anchored([...entries.keys()], NODE_BINARY, 'Dateien außerhalb von /app');
  for (const path of RUNTIME_FILES) entries.delete(path);
  return entries;
}

async function checkOutsideApp(report, image, target) {
  const baseImage = baseImageFromDockerfile(
    readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8'),
  );
  const [base, own] = [await listOutsideApp(baseImage), await listOutsideApp(image)];
  const yarn = [...base.keys()]
    .filter((p) => /^\/opt\/yarn-[^/]+\//.test(p))
    .map((p) => p.split('/').slice(0, 3).join('/'));
  const expected = target === 'app' ? [...REMOVED_IN_APP, ...new Set(yarn)] : [];
  const changes = diffOutsideApp(base, own, expected);
  reportPaths(
    report,
    'Außerhalb von /app gegenüber der Basis',
    changes.map((c) => `${c.path} (${c.change})`),
  );
  if (changes.length === 0)
    report.pass(
      `Außerhalb von /app: ${own.size} Dateien und Ordner, nichts gegenüber der Basis verändert (Inhalt, Rechte, Eigentümer)`,
    );
}

async function checkNoPackageManager(report, image) {
  const out = await search('Paketmanager', ['--user', '0', '--entrypoint', 'find'], image, [
    '/usr/local/bin',
    '/usr/local/lib',
    '/opt',
    '-mindepth',
    '1',
    '-maxdepth',
    '2',
    '-print0',
  ]);
  const paths = records(out);
  anchored(paths, NODE_BINARY, 'Paketmanager');
  const found = findPackageManagers(paths);
  reportPaths(report, 'Paketmanager im Image', found);
  if (found.length === 0)
    report.pass('Kein Paketmanager (npm, npx, yarn, pnpm, corepack) im Image');
}

async function checkJournal(report, image, paths) {
  const out = await search('Migrations-Journal', ['--entrypoint', 'cat'], image, [JOURNAL]);
  let unjournaled;
  try {
    unjournaled = findUnjournaledMigrations(paths, JSON.parse(out));
  } catch (error) {
    throw new Abort(`Migrations-Journal: ${error.message}`);
  }
  reportPaths(report, 'Nicht im Migrations-Journal', unjournaled);
  if (unjournaled.length === 0) report.pass('Migrationen und Snapshots: alle im Journal');
}

async function checkFailedStart(report, image) {
  const marker = `kontrollwert-${randomBytes(8).toString('hex')}`;
  const cases = [
    { label: 'leere Umgebung', env: [], expect: ['PGHOST', 'FLUVO_APP_PASSWORD'] },
    {
      label: 'ungültige Server-Felder',
      env: [`FLUVO_PORT=${marker}`, `FLUVO_LOG_LEVEL=${marker}`],
      expect: ['FLUVO_PORT', 'FLUVO_LOG_LEVEL'],
    },
    {
      label: 'ungültige Datenbank-Felder',
      env: [`PGPORT=${marker}`, `FLUVO_APP_PASSWORD=${marker}`],
      expect: ['PGPORT', 'PGHOST'],
    },
  ];
  for (const c of cases) {
    const run = await runOnce(
      ['--network', 'none', ...c.env.flatMap((e) => ['-e', e])],
      image,
      [],
      { timeoutMs: FAILED_START_TIMEOUT_MS },
    );
    const output = `${run.stdout}\n${run.stderr}`;
    const problems = [];
    if (run.code === 0) problems.push('Exit-Code 0');
    if (output.includes(marker)) problems.push('Kontrollwert steht in der Ausgabe');
    const unnamed = c.expect.filter((name) => !output.includes(name));
    if (unnamed.length > 0) problems.push(`Feld nicht genannt: ${unnamed.join(', ')}`);
    if (problems.length === 0)
      report.pass(`Fehlstart (${c.label}): Exit-Code ${run.code}, nur Feldnamen`);
    else report.fail(`Fehlstart (${c.label}): ${problems.join('; ')}`);
  }
}

async function isRunning(name) {
  const state = await docker(['inspect', '--format', '{{.State.Running}}', name]);
  return state.code === 0 && state.stdout.trim() === 'true';
}

async function checkHealthAndStop(report, image, network, redact) {
  const name = registry.newName();
  track(name);
  const startedAt = Date.now();
  try {
    const started = await docker([
      'run',
      '-d',
      '--name',
      name,
      ...networkFlags(network),
      ...envFlags(RUNTIME_ENV),
      image,
    ]);
    if (started.code !== 0)
      throw new Abort(`Container startet nicht: ${redact(tail(started.stderr, 5))}`);
    let healthyAfterMs;
    while (Date.now() - startedAt < HEALTH_DEADLINE_MS) {
      assertNotInterrupted();
      const probe = await docker(['exec', name, 'node', '-e', HEALTH_PROBE], { timeoutMs: 10_000 });
      if (probe.code === 0) {
        healthyAfterMs = Date.now() - startedAt;
        break;
      }
      if (!(await isRunning(name))) break;
      await delay(HEALTH_RETRY_MS);
    }
    const logs = await docker(['logs', name]);
    const output = `${logs.stdout}\n${logs.stderr}`;
    if (healthyAfterMs === undefined) {
      report.fail(
        `/api/health antwortet nicht mit 200 (Container beendet oder Frist von ${HEALTH_DEADLINE_MS / 1000} s erreicht)`,
      );
      process.stderr.write(`${redact(tail(output))}\n`);
      return;
    }
    // Mit dem Netz des Rechners könnte ein fremder Dienst auf dem Port antworten: Der eigene Server muss
    // laufen und selbst gelauscht haben.
    if (!(await isRunning(name)) || !output.includes(LISTENING_LINE)) {
      report.fail(
        '/api/health: 200 kam nicht vom eigenen Server (Container beendet oder nie gelauscht)',
      );
      process.stderr.write(`${redact(tail(output))}\n`);
      return;
    }
    report.pass(`/api/health antwortet mit 200 nach ${healthyAfterMs} ms (ab docker run)`);

    const stopAt = Date.now();
    const stopped = await docker(['stop', '--timeout', String(STOP_GRACE_SECONDS), name], {
      timeoutMs: 60_000,
    });
    const stopMs = Date.now() - stopAt;
    const exit = await docker(['inspect', '--format', '{{.State.ExitCode}}', name]);
    const exitCode = exit.stdout.trim();
    if (stopped.code === 0 && exitCode === '0') {
      report.pass(`SIGTERM: Container endet nach ${stopMs} ms mit Exit-Code 0`);
    } else {
      report.fail(
        `SIGTERM: Exit-Code ${exitCode || 'unbekannt'} nach ${stopMs} ms (Frist ${STOP_GRACE_SECONDS} s)`,
      );
    }
  } finally {
    await cleanUp();
  }
}

async function checkOps(report, image, network, redact) {
  const who = await runOnce(['--network', 'none', '--entrypoint', 'id'], image, ['-u']);
  if (who.code === 0 && /^[0-9]+$/.test(who.stdout.trim()) && who.stdout.trim() !== '0')
    report.pass(`Nutzer ohne Root (uid ${who.stdout.trim()})`);
  else report.fail('Container läuft als root oder Nutzer nicht feststellbar');

  const migrate = await runOnce(
    [...networkFlags(network), ...envFlags(MIGRATOR_ENV), '-w', '/app/packages/db'],
    image,
    ['node', '../../node_modules/drizzle-kit/bin.cjs', 'migrate'],
    { timeoutMs: 300_000 },
  );
  if (migrate.code === 0) report.pass('drizzle-kit migrate läuft fehlerfrei');
  else {
    report.fail(`drizzle-kit migrate endet mit Exit-Code ${migrate.code}`);
    process.stderr.write(`${redact(tail(`${migrate.stdout}\n${migrate.stderr}`))}\n`);
  }
}

let failures = 0;
const report = {
  pass: (text) => process.stdout.write(`ok    ${text}\n`),
  fail: (text) => {
    failures += 1;
    process.stdout.write(`FEHLER ${text}\n`);
  },
};

async function main(image, target, network) {
  requireEnv(process.env, target === 'app' ? RUNTIME_ENV : MIGRATOR_ENV);
  // Vor dem ersten Container: Diese Prüfung migriert und schreibt.
  const guard = checkThrowawayDatabase(process.env);
  if (!guard.ok) throw new Abort(guard.reason);
  const redact = makeRedactor([...RUNTIME_ENV, ...MIGRATOR_ENV].map((name) => process.env[name]));

  const config = await preflight(image);
  await checkConfigAndHistory(report, image, config, target);
  const paths = await listApp(image);
  await checkFiles(report, image, target, paths);
  await checkWritableOutsideApp(report, image);
  await checkKeyMaterial(report, image);
  await checkOutsideApp(report, image, target);
  if (target === 'app') {
    await checkNoPackageManager(report, image);
    await checkFailedStart(report, image);
    await checkHealthAndStop(report, image, network, redact);
  } else {
    await checkJournal(report, image, paths);
    await checkOps(report, image, network, redact);
  }
}

function describeError(error) {
  // Eigene Abbrüche tragen eine verständliche Meldung; Unerwartetes nur mit Fehlertyp und Code.
  if (error instanceof Abort) return error.message;
  if (error instanceof DockerTimeout) return `Frist überschritten (${error.message}).`;
  return `unerwarteter Fehler (${error?.name ?? 'unbekannt'}${error?.code ? `, ${error.code}` : ''}).`;
}

async function run() {
  let target = 'unbekannt';
  try {
    const args = parseArgs(process.argv.slice(2));
    target = args.target;
    await main(args.image, args.target, args.network);
  } catch (error) {
    console.error(`Abbruch: ${describeError(error)}`);
    failures += 1;
  }
  // Zweimal: Ein Container, der im Moment eines Signals gerade entstand, ist beim zweiten Mal sicher erfasst.
  await cleanUp();
  const leftover = await registry.removeAll();
  const result = verdict({ target, failures, leftover, interrupted: registry.stopped() });
  for (const line of result.lines) process.stdout.write(`${line}\n`);
  process.exitCode = result.exitCode;
}

await run();
