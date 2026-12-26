// Liest aus den Aufrufen einer Befehlszeile, welche Commits ein `git push` hochlädt.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

// Danach liegt im Ordner ein anderer Stand, oder es gibt einen Commit oder Tag, den vorher niemand sehen konnte.
const CHANGES_STATE = new Set([
  'commit',
  'tag',
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'am',
  'pull',
  'reset',
  'switch',
  'checkout',
]);
const VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const ALL_BRANCHES = ['--all', '--branches', '--mirror'];
const ALL_TAGS = ['--tags', '--follow-tags', '--mirror'];

const UNKNOWN_FOLDER =
  'Der Ordner, aus dem hochgeladen wird, ist nicht erkennbar. Den Pfad ausschreiben statt eine Variable zu nehmen.';
const NO_REPO =
  'Im Ordner des Push liegt kein lesbares Git-Repo. Entsteht es erst in diesem Befehl, das Hochladen in einen eigenen Befehl setzen.';
const NO_PROJECT =
  'Der Hauptordner ist kein lesbares Git-Repo, also ist nicht erkennbar, ob dieser Push dazugehört.';
const SPLIT_COMMAND =
  'Hochladen in einen eigenen Befehl setzen. Die Kurzprüfung läuft vor der ganzen Befehlszeile und sähe sonst nur den Stand davor.';

/**
 * @param {string} dir
 * @param {...string} args
 */
function git(dir, ...args) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * Wurzel des Arbeitsordners und der gemeinsame Git-Ordner aller Arbeitsordner; `null` außerhalb eines Repos.
 * @param {string} dir
 */
function checkoutAt(dir) {
  const answer = git(
    dir,
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
  );
  if (answer === null) return null;
  const [root, commonDir] = answer.split(/\r?\n/);
  return { root, commonDir: realpathSync.native(commonDir) };
}

/** @param {string[]} args */
function parsePush(args) {
  // Hinter einer Umleitung steht ihr Ziel.
  const words = args.filter(
    (arg, i) => !/^[<>]{1,2}$/.test(arg) && !/^[<>]{1,2}$/.test(args[i - 1] ?? ''),
  );
  const options = words.filter((word) => word.startsWith('-'));
  const values = words.filter(
    (word, i) => !word.startsWith('-') && !VALUE_OPTIONS.has(words[i - 1]),
  );
  /**
   * @param {string} letter
   * @param {...string} names
   */
  const has = (letter, ...names) =>
    options.some(
      (option) => names.includes(option) || new RegExp(`^-(?!-)[a-zA-Z]*${letter}`).test(option),
    );
  return {
    uploadsNothing: has('d', '--delete') || has('n', '--dry-run'),
    allBranches: options.some((option) => ALL_BRANCHES.includes(option)),
    allTags: options.some((option) => ALL_TAGS.includes(option)),
    // Ohne Angabe lädt Git den ausgecheckten Zweig hoch, mit `--tags` nur Tags.
    withHead:
      values.length < 2 &&
      !options.some((option) => ALL_BRANCHES.includes(option) || option === '--tags'),
    // Der erste Wert ist das Ziel (`origin`). `:zweig` löscht nur.
    sources: values.slice(1).map((ref) => ref.replace(/^\+/, '').split(':')[0]),
  };
}

/**
 * Commits und Tags, auf die der Push zeigt. Was sich nicht auflösen lässt (Variable), zählt als der ausgecheckte Stand.
 * @param {string} dir
 * @param {ReturnType<typeof parsePush>} push
 */
function tipsOf(dir, { allBranches, allTags, withHead, sources }) {
  const patterns = [...(allBranches ? ['refs/heads'] : []), ...(allTags ? ['refs/tags'] : [])];
  const listed =
    patterns.length > 0
      ? (git(dir, 'for-each-ref', '--format=%(objectname)', ...patterns) ?? '').split(/\r?\n/)
      : [];
  const named = withHead ? ['HEAD'] : sources.filter((source) => source !== '');
  /** @param {string} name */
  const resolve = (name) => git(dir, 'rev-parse', '--verify', '--quiet', '--end-of-options', name);
  const tips = [...listed.filter(Boolean), ...named].map((name) =>
    resolve(`${name}^{commit}`) === null ? resolve('HEAD') : resolve(name),
  );
  return [...new Set(tips)].filter((tip) => tip !== null);
}

/**
 * Ein Tag mit Nachricht zählt immer: Seinen Commit kann GitHub schon haben, die Nachricht nicht.
 * @param {string} dir
 * @param {string} tip
 */
function isNew(dir, tip) {
  if (git(dir, 'cat-file', '-t', tip) === 'tag') return true;
  // `null` (Git scheitert) zählt als neu: lieber einmal zu viel prüfen.
  return git(dir, 'rev-list', '--max-count=1', tip, '--not', '--remotes=origin') !== '';
}

/**
 * Je Ordner, aus dem hochgeladen wird, die Commits, die GitHub noch nicht hat; in `errors`, was sich nicht feststellen
 * lässt. Ohne Eintrag: Löschen, Probeläufe, nichts Neues und Repos, die nicht zu `projectDir` gehören. Deren
 * Kurzprüfung zu starten hieße fremden Code auszuführen.
 * @param {import('./shell-command.mjs').Call[]} calls
 * @param {string} projectDir
 */
export function plannedPushes(calls, projectDir) {
  const project = checkoutAt(projectDir);
  /** @type {Map<string, Set<string>>} */
  const folders = new Map();
  const errors = new Set();
  const moved = new Set();
  for (const { name, args, dir } of calls) {
    if (name !== 'git') continue;
    if (CHANGES_STATE.has(args[0])) moved.add(dir);
    if (args[0] !== 'push') continue;
    const push = parsePush(args.slice(1));
    if (push.uploadsNothing) continue;
    if (dir === null) {
      errors.add(UNKNOWN_FOLDER);
      continue;
    }
    const checkout = checkoutAt(dir);
    // Auch ein Git, das gar nicht antwortet, heißt nicht: gehört nicht dazu.
    if (project === null || checkout === null) {
      errors.add(project === null ? NO_PROJECT : NO_REPO);
      continue;
    }
    if (checkout.commonDir !== project.commonDir) continue;
    if (moved.has(dir) || moved.has(null)) {
      errors.add(SPLIT_COMMAND);
      continue;
    }
    const tips = tipsOf(dir, push).filter((tip) => isNew(dir, tip));
    if (tips.length > 0)
      folders.set(checkout.root, new Set([...(folders.get(checkout.root) ?? []), ...tips]));
  }
  return {
    errors: [...errors],
    pushes: [...folders].map(([root, tips]) => ({ root, tips: [...tips] })),
  };
}
