// Hält den Hauptordner auf `main` und meldet, wenn das nicht geht. Die Desktop-App lädt von dort Einstellungen, Hooks,
// Agenten, Skills und Befehle für alle Sitzungen, auch für die in Arbeitsordnern.
//
// Nachgezogen wird nur vorwärts und nur nach einem gelungenen Abruf, also nur auf einen Stand, den GitHub eben selbst
// genannt hat. Liegt eine Datei im Weg, bricht Git ab, bevor es etwas ändert.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PILOT_NAME } from '../lib.mjs';
import { GIT_ENV, readGit } from './git.mjs';

const REMOTE_MAIN = 'refs/remotes/origin/main';
// Jede für sich passt unter die Frist dieses Teils in session-start.mjs. Dass auch alles zusammen passt und der Grund
// noch ankommt, stellt `mergeMain` sicher und kürzt das Warten.
const FETCH_LIMIT_MS = 3_000;
const MERGE_LIMIT_MS = 5_000;
// Genug, damit Git eine Sperre oder eine Datei im Weg noch selbst nennt.
const MERGE_MINIMUM_MS = 1_000;
// Zeit, um nach dem Nachziehen Stand und Grund zu melden: Auf einem ausgelasteten Rechner dauert jeder Git-Aufruf ein
// Vielfaches. Deshalb wartet der Hook auf das Nachziehen nur, was davor übrig ist.
const REPORT_RESERVE_MS = 3_000;
// So lange darf ein anderer Git-Befehl (etwa eine zweite startende Sitzung) den Ordner belegen.
const BUSY_WAIT_MS = 2_000;
const BUSY_RETRY_MS = 100;

// Aufräumarbeiten von Git kosten Sekunden und gehören nicht in den Start.
const NO_UPKEEP = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
const FETCH = [
  ...NO_UPKEEP,
  // Beendet einen Abruf ohne Antwort, auf den niemand mehr wartet.
  '-c',
  'http.lowSpeedLimit=1',
  '-c',
  'http.lowSpeedTime=20',
  // Ohne FETCH_HEAD: Den liest womöglich gerade ein `git pull` in diesem Ordner.
  'fetch',
  '--quiet',
  '--no-tags',
  '--no-write-fetch-head',
  'origin',
  `+refs/heads/main:${REMOTE_MAIN}`,
];
// Ohne `--no-overwrite-ignore` überschriebe Git ignorierte Dateien ohne Rückfrage, ohne `--no-autostash` legte es je
// nach Einstellung ungesicherte Änderungen auf den gemeinsamen Stapel.
const MERGE = [
  ...NO_UPKEEP,
  'merge',
  '--ff-only',
  '--no-autostash',
  '--no-overwrite-ignore',
  '--quiet',
  REMOTE_MAIN,
];

const BUSY = /Unable to create '[^']*\.lock'|cannot lock ref/;
const OFFLINE =
  /unable to access|Could not (?:resolve host|read from remote)|Connection (?:refused|reset|timed out)/i;
const IN_THE_WAY = /would (?:be overwritten by merge|lose untracked files)/;

// Was die App aus dem Hauptordner lädt. Die Hooks lesen Arbeitspakete und offene Fragen über tools/work-packages.
const LOADED = [
  ['Einstellungen', ['.claude/settings.json']],
  [
    'Hooks',
    [
      '.claude/hooks/',
      'tools/work-packages/work-packages.mjs',
      'tools/work-packages/questions.mjs',
    ],
  ],
  ['Agenten', ['.claude/agents/']],
  ['Skills', ['.claude/skills/']],
  ['Befehle', ['.claude/commands/']],
];
const LOADED_PATHS = [...LOADED.flatMap(([, paths]) => paths), ':(exclude).claude/hooks/test'];

const plural = (count) => (count === 1 ? '1 Commit' : `${count} Commits`);

function removeLog(logDir) {
  try {
    rmSync(logDir, { recursive: true, force: true });
  } catch {
    // Ein liegen gebliebener Ordner unter den Zwischendateien schadet nicht, ein abgebrochener Start-Hook schon.
  }
}

/**
 * Wartet höchstens `limitMs` auf Git, beendet es aber nie: Ein abgeschossenes Git ließe Sperrdateien oder halb
 * geschriebene Dateien im Hauptordner zurück. Deshalb läuft es eigenständig und überlebt auch das Ende dieses Hooks.
 * Seine Meldungen gehen in eine Datei: An einer Leitung, die mit dem Hook endet, stürbe Git unter Linux beim Schreiben.
 */
function gitWithin(limitMs, folder, args) {
  const logDir = mkdtempSync(join(tmpdir(), 'flovu-start-hook-'));
  const logFile = join(logDir, 'stderr.txt');
  const log = openSync(logFile, 'w');
  return new Promise((done) => {
    const child = spawn('git', args, {
      cwd: folder,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', log],
      env: { ...process.env, ...GIT_ENV },
    });
    closeSync(log);
    const settle = (result) => {
      clearTimeout(timer);
      child.removeAllListeners();
      child.unref();
      // Auch wenn Git noch hineinschreibt: Die Datei verschwindet dann mit seinem Ende.
      removeLog(logDir);
      done({ ok: false, timedOut: false, stderr: '', ...result });
    };
    const timer = setTimeout(() => settle({ timedOut: true }), limitMs);
    child.on('error', (error) => settle({ stderr: error.message }));
    child.on('exit', (status) =>
      settle({ ok: status === 0, stderr: readFileSync(logFile, 'utf8') }),
    );
  });
}

/** Wiederholt einen Befehl kurz, solange `again` sagt, dass ihm nur ein anderer dazwischenkam; alles in `limitMs`. */
async function gitRepeated(limitMs, folder, args, again) {
  const begin = Date.now();
  // Der letzte Versuch braucht noch Zeit: Liefe er in die Frist, ginge die Meldung verloren, was im Weg ist.
  const lastRetry = begin + Math.min(BUSY_WAIT_MS, limitMs / 2);
  for (;;) {
    const result = await gitWithin(begin + limitMs - Date.now(), folder, args);
    if (result.ok || result.timedOut || !again(result.stderr) || Date.now() >= lastRetry)
      return result;
    await sleep(BUSY_RETRY_MS);
  }
}

/** Die Zeile, die den Grund nennt, ohne Zugangsdaten aus einer Adresse. */
export function firstError(stderr) {
  const lines = stderr.split(/\r?\n/).filter(Boolean);
  const line = lines.find((text) => /^(?:fatal|error): /.test(text)) ?? lines[0] ?? 'ohne Meldung';
  return line.replace(/\/\/[^/\s]*@/g, '//').slice(0, 200);
}

function fetchFailure({ timedOut, stderr }) {
  if (timedOut)
    return `der Abruf von GitHub war nach ${FETCH_LIMIT_MS / 1000} Sekunden nicht fertig`;
  if (OFFLINE.test(stderr)) return 'GitHub ist nicht erreichbar (kein Netz?)';
  return `der Abruf ist gescheitert (${firstError(stderr)})`;
}

const listed = (files) =>
  `${files.slice(0, 5).join(', ')}${files.length > 5 ? ` und ${files.length - 5} weitere` : ''}`;

function mergeFailure({ timedOut, stderr }) {
  if (timedOut) return 'Git ist noch nicht fertig und arbeitet dort weiter';
  if (IN_THE_WAY.test(stderr)) {
    const files = stderr
      .split(/\r?\n/)
      .filter((line) => line.startsWith('\t'))
      .map((line) => line.trim());
    return `dort liegen ungesicherte Dateien im Weg: ${listed(files)}`;
  }
  if (/Not possible to fast-forward/.test(stderr))
    return 'dort gibt es eigene Commits, die main nicht hat';
  if (BUSY.test(stderr)) {
    return `ein anderer Git-Befehl arbeitet dort, oder eine Sperre ist liegen geblieben (${firstError(stderr)})`;
  }
  return `Git hat abgebrochen (${firstError(stderr)}); mit git status nachsehen, ob dort alles in Ordnung ist`;
}

/** Zweig, Commit und Abstand zu main in möglichst wenigen Aufrufen; null, wenn es nichts zu vergleichen gibt. */
async function standOf(folder) {
  const refs = await readGit(
    folder,
    'rev-parse',
    'HEAD',
    REMOTE_MAIN,
    '--symbolic-full-name',
    'HEAD',
  );
  if (refs === null) return null;
  const [head, main, name] = refs.split(/\r?\n/);
  const count =
    head === main ? '0' : await readGit(folder, 'rev-list', '--count', `HEAD..${REMOTE_MAIN}`);
  // Ohne Zweig nennt Git nur „HEAD“.
  return count === null
    ? null
    : { head, branch: name.replace(/^HEAD$|^refs\/heads\//, ''), behind: Number(count) };
}

async function fetchMain(folder) {
  // Zwei Abrufe zur selben Zeit stören sich auf viele Arten (Sperren, unter Windows auch verweigerte Rechte). Deshalb
  // wird alles wiederholt, was nicht am Netz liegt.
  const result = await gitRepeated(
    FETCH_LIMIT_MS,
    folder,
    FETCH,
    (stderr) => !OFFLINE.test(stderr),
  );
  return result.ok ? null : fetchFailure(result);
}

async function isHeld(path) {
  try {
    // Ändert nichts, verlangt aber dasselbe Recht wie das Ersetzen.
    await rename(path, path);
    return false;
  } catch (error) {
    return error.code !== 'ENOENT' && error.code !== 'ENOTDIR';
  }
}

/**
 * Dateien, die sich gerade nicht ersetzen lassen. Unter Windows kann ein Programm eine Datei so offen halten; Git merkt
 * es erst beim Schreiben, bricht mittendrin ab und ließe den Ordner halb nachgezogen zurück.
 */
async function heldFiles(folder) {
  const diff = await readGit(
    folder,
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    'HEAD',
    REMOTE_MAIN,
  );
  if (diff === null) return null;
  const files = diff.split('\0').filter(Boolean);
  const held = await Promise.all(files.map((file) => isHeld(join(folder, file))));
  return files.filter((_, index) => held[index]);
}

/**
 * Wie `heldFiles`, sieht aber kurz noch einmal nach: Meist schreibt dort nur das Git einer zweiten startenden Sitzung.
 * Verglichen wird jedes Mal neu, denn ist sie fertig, gibt es nichts mehr zu ersetzen.
 */
async function heldFilesAfterWaiting(folder, limitMs) {
  // Der letzte Blick braucht selbst noch Zeit.
  const lastLook = Date.now() + Math.min(BUSY_WAIT_MS, limitMs / 2);
  for (;;) {
    const held = await heldFiles(folder);
    if (held === null || held.length === 0 || Date.now() >= lastLook) return held;
    await sleep(BUSY_RETRY_MS);
  }
}

async function mergeMain(folder, deadline) {
  const held = await heldFilesAfterWaiting(
    folder,
    deadline - REPORT_RESERVE_MS - MERGE_MINIMUM_MS - Date.now(),
  );
  if (held === null) return 'welche Dateien sich ändern, ließ sich nicht feststellen';
  if (held.length > 0) return `ein Programm hält dort Dateien offen: ${listed(held)}`;
  // Während des Wartens kann dort jemand den Zweig gewechselt haben. Ein Wechsel, der jetzt erst läuft, fällt hier nicht
  // auf; das Nachziehen verwirft auch dann nichts (`--ff-only`).
  if ((await readGit(folder, 'symbolic-ref', '--short', 'HEAD')) !== 'main')
    return 'dort wurde gerade der Zweig gewechselt';
  const left = deadline - REPORT_RESERVE_MS - Date.now();
  const limitMs = Math.min(MERGE_LIMIT_MS, Math.max(MERGE_MINIMUM_MS, left));
  const result = await gitRepeated(limitMs, folder, MERGE, (stderr) => BUSY.test(stderr));
  return result.ok ? null : mergeFailure(result);
}

function noPullReason(folder, source) {
  if (PILOT_NAME.test(folder)) return 'die Pilot-Kopie zieht nur Sirat selbst nach';
  // Mitten in der Arbeit soll sich unter einer laufenden Sitzung nichts ändern.
  if (source === 'compact') return 'nachgezogen wird erst beim nächsten Start';
  return null;
}

/** Welche der geladenen Arten sich zwischen zwei Ständen geändert haben; null, wenn sie sich nicht vergleichen lassen. */
async function changedKinds(folder, range) {
  const diff = await readGit(
    folder,
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    range,
    '--',
    ...LOADED_PATHS,
  );
  if (diff === null) return null;
  const files = diff.split('\0');
  return LOADED.filter(([, paths]) =>
    files.some((file) => paths.some((path) => file.startsWith(path))),
  ).map(([kind]) => kind);
}

async function outdatedLines(folder) {
  const outdated = await changedKinds(folder, `HEAD...${REMOTE_MAIN}`);
  if (outdated === null) return ['Was davon veraltet ist, ließ sich nicht feststellen.'];
  if (outdated.length === 0)
    return ['Einstellungen, Hooks, Agenten, Skills und Befehle sind auf dem Stand von main.'];
  return [`Veraltet: ${outdated.join(', ')}.`, ...(await missingChanges(folder))];
}

const mergeGuardRegistered = (folder) => {
  const settings = join(folder, '.claude/settings.json');
  return existsSync(settings) && readFileSync(settings, 'utf8').includes('pr-merge-guard');
};

async function missingChanges(folder) {
  const log = await readGit(
    folder,
    'log',
    '--no-merges',
    '--format=%h %s',
    `HEAD..${REMOTE_MAIN}`,
    '--',
    ...LOADED_PATHS,
  );
  const commits = log ? log.split(/\r?\n/) : [];
  return [
    ...commits.slice(0, 5).map((commit) => `- ${commit}`),
    ...(commits.length > 5 ? [`- … und ${commits.length - 5} weitere`] : []),
  ];
}

async function warning(folder, { branch, behind }, reason) {
  const place = branch ? `auf Zweig ${branch}` : 'auf keinem Zweig';
  return [
    '## ACHTUNG: Hauptordner nicht auf dem Stand von main',
    `${folder} steht ${place}${behind > 0 ? ` und liegt ${plural(behind)} hinter main` : ', hat aber alles von main'}. Alle Sitzungen laden von dort Einstellungen, Hooks, Agenten, Skills und Befehle.`,
    `Grund: ${reason ?? 'nachgezogen wird nur, wenn dort main ausgecheckt ist'}.`,
    ...(await outdatedLines(folder)),
    'Sirat melden; dort nichts selbst umstellen, verwerfen oder beiseitelegen.',
    ...(mergeGuardRegistered(folder)
      ? []
      : [
          'Den Merge-Wächter nach `gh pr create` von Hand starten, im Hintergrund: node .claude/hooks/pr-merge-guard.mjs <Nummer>',
        ]),
  ];
}

async function pulledLine(folder, before) {
  const count = Number(await readGit(folder, 'rev-list', '--count', `${before}..HEAD`));
  const kinds = await changedKinds(folder, `${before}..HEAD`);
  return [
    `Hauptordner nachgezogen: ${plural(count)}, jetzt auf dem Stand von main.`,
    ...(kinds?.length > 0
      ? [
          `Geändert: ${kinds.join(', ')}.`,
          'Geänderte Befehle und die eigene Rolle gelten sicher erst in der nächsten Sitzung.',
        ]
      : []),
  ].join(' ');
}

/** Von der Befehlszeile gestartet, lädt eine Sitzung im Arbeitsordner alles aus diesem statt aus dem Hauptordner. */
async function ownFolderWarning(root, folder) {
  if (resolve(root) === resolve(folder)) return [];
  const own = await readGit(root, 'rev-parse', '--show-toplevel');
  if (own === null || own === folder) return [];
  const outdated = (await changedKinds(own, `HEAD...${REMOTE_MAIN}`)) ?? [];
  return outdated.length > 0
    ? [`ACHTUNG: Diese Sitzung lädt aus ${own}, dort veraltet: ${outdated.join(', ')}.`]
    : [];
}

/** Der erste Eintrag von `git worktree list` ist immer der Hauptordner. */
async function mainFolderOf(dir) {
  const list = await readGit(dir, 'worktree', 'list', '--porcelain');
  return /^worktree (.+)$/m.exec(list ?? '')?.[1]?.trim() ?? null;
}

async function mainFolderLines(folder, source, deadline) {
  let reason = noPullReason(folder, source) ?? (await fetchMain(folder));
  const before = await standOf(folder);
  if (before === null) {
    return [
      `Hauptordner nicht prüfbar: kein Vergleich mit origin/main in ${folder}${reason ? ` (${reason})` : ''}.`,
    ];
  }
  let now = before;
  if (reason === null && before.branch === 'main' && before.behind > 0) {
    reason = await mergeMain(folder, deadline);
    const after = await standOf(folder);
    if (after === null) reason ??= 'der Stand nach dem Nachziehen ließ sich nicht lesen';
    now = after ?? before;
  }

  if (now.branch !== 'main' || now.behind > 0) return warning(folder, now, reason);
  if (now.head !== before.head) return [await pulledLine(folder, before.head)];
  if (reason)
    return [
      `Hauptordner: gleich dem zuletzt geholten main. Ob es Neueres gibt, ist offen: ${reason}.`,
    ];
  return ['Hauptordner: auf dem Stand von main.'];
}

/** `limitMs`: So lange wartet der Start-Hook auf diesen Teil. */
export async function report({ root, source, limitMs }) {
  const deadline = Date.now() + limitMs;
  const folder = await mainFolderOf(root);
  if (folder === null)
    return [`Hauptordner nicht prüfbar: ${root} ist kein Git-Ordner, oder Git fehlt.`];
  return [
    ...(await mainFolderLines(folder, source, deadline)),
    ...(await ownFolderWarning(root, folder)),
  ];
}
