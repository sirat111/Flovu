// Wegwerf-Repos für die Tests des Start-Hooks: ein Ordner in der Rolle von GitHub, ein Klon als Hauptordner. Der Hook
// läuft wie unter Claude Code als eigener Node-Prozess.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SLOW_CLOCK = ['--import', new URL('slow-clock.mjs', import.meta.url).href];

export const REPO = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
export const HOOK = join(REPO, '.claude', 'hooks', 'session-start.mjs');
// So lange wartet Claude Code auf den Start-Hook (.claude/settings.json); danach verwirft es dessen Text.
export const HOOK_TIMEOUT_MS = 15_000;

// Die Git-Einstellungen des Rechners sollen das Ergebnis nicht färben.
export const GIT_ENV = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(tmpdir(), 'flovu-no-git-config'),
};

const created = [];

export function newFolder(prefix = 'flovu-session-start-') {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  created.push(folder);
  return folder;
}

// Ein endendes Git hält seinen Ordner unter Windows noch kurz fest. `rmSync` wiederholt dann trotz `maxRetries` nicht.
const remove = (folder) =>
  rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

export async function removeFolders() {
  await Promise.all(created.splice(0).map(remove));
}

export function git(repo, ...args) {
  const identity = [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
  ];
  const result = spawnSync('git', [...identity, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

export function write(repo, file, text) {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
}

export function commit(repo, file, subject, text = `${subject}\n`) {
  write(repo, file, text);
  git(repo, 'add', '--force', '--', file);
  git(repo, 'commit', '-q', '-m', subject);
}

let template;

export async function removeTemplate() {
  if (template !== undefined) await remove(template);
  template = undefined;
}

// Einmal je Testdatei aufgebaut, danach kopiert: Jeder Git-Aufruf kostet unter Windows spürbar Zeit.
function repoTemplate() {
  if (template !== undefined) return template;
  template = realpathSync.native(mkdtempSync(join(tmpdir(), 'flovu-session-start-template-')));
  const github = join(template, 'github');
  mkdirSync(github);
  git(github, '-c', 'init.templateDir=', 'init', '-q', '-b', 'main');
  write(github, '.claude/settings.json', '{}\n');
  write(github, '.gitignore', '*.local\n');
  commit(github, 'notes.md', 'first notes');
  git(github, 'add', '.');
  git(github, 'commit', '-q', '-m', 'settings and ignored files');
  git(template, '-c', 'init.templateDir=', 'clone', '-q', github, 'main');
  return template;
}

/** `github` mit `main` und ersten Commits, `main` als Klon davon auf demselben Stand. */
export function clonedRepo(prefix) {
  const base = newFolder(prefix);
  cpSync(repoTemplate(), base, { recursive: true });
  const [github, main] = [join(base, 'github'), join(base, 'main')];
  git(main, 'remote', 'set-url', 'origin', github);
  return { base, github, main };
}

/** Viele leere Commits in einem einzigen Git-Aufruf. */
export function emptyCommits(repo, count) {
  const step = (i) =>
    `commit refs/heads/main\ncommitter Test <test@example.invalid> ${1_700_000_000 + i} +0000\ndata 4\nstep\n`;
  const first = `from refs/heads/main^0\n`;
  const stream = Array.from({ length: count }, (_, i) => step(i) + (i === 0 ? first : '')).join('');
  const result = spawnSync('git', ['fast-import', '--quiet'], {
    cwd: repo,
    input: stream,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`git fast-import: ${result.stderr}`);
}

/** Alles, was ein Nachziehen verändern könnte. */
export const snapshot = (repo) => ({
  head: git(repo, 'rev-parse', 'HEAD'),
  localMain: git(repo, 'rev-parse', 'refs/heads/main'),
  branch: git(repo, 'branch', '--show-current'),
  status: git(repo, 'status', '--porcelain', '--ignored'),
  stash: git(repo, 'stash', 'list'),
});

const hookInput = (cwd, input) =>
  JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd, ...input });
// Eigener Ordner für Zwischendateien: Was ein nicht abgewartetes Git dort liegen lässt, räumt der Test mit ab.
export const temporary = (folder) => ({ TMPDIR: folder, TEMP: folder, TMP: folder });
const hookEnv = (project, env) => ({
  ...process.env,
  ...GIT_ENV,
  ...temporary(newFolder()),
  CLAUDE_PROJECT_DIR: project,
  FLUVO_BUSINESS_BRAIN: join(project, 'none'),
  ...env,
});

/** `realClock` nur für Tests, die die Fristen des Hooks selbst prüfen; allen anderen dürfen sie nicht ablaufen. */
export function runHook(
  project,
  { cwd = project, hook = HOOK, input = {}, env = {}, realClock = false } = {},
) {
  const begin = performance.now();
  const result = spawnSync(process.execPath, [...(realClock ? [] : SLOW_CLOCK), hook], {
    input: hookInput(cwd, input),
    env: hookEnv(project, env),
    encoding: 'utf8',
    ...(realClock && { timeout: HOOK_TIMEOUT_MS }),
  });
  return {
    status: result.status,
    output: result.stdout,
    stderr: result.stderr,
    ms: performance.now() - begin,
  };
}

/** Wie `runHook`, aber ohne zu warten, damit mehrere Starts nebeneinander laufen. */
export function startHook(project, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...SLOW_CLOCK, HOOK], {
      env: hookEnv(project, env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => resolve({ status, output, stderr }));
    child.stdin.end(hookInput(project, {}));
  });
}
