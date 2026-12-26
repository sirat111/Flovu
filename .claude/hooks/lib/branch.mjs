// Was ein Zweig gegenüber `main` ändert, gelesen mit Git statt über GitHub: Nur so lässt sich ausrechnen, was seit einem
// geprüften Commit dazukam, ohne das Einmischen von `main` mitzuzählen. Legt lose Objekte an, ändert nie Zweige,
// Dateien oder den Index.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GIT_ENV } from './git.mjs';

const NOBODY = {
  GIT_AUTHOR_NAME: 'x',
  GIT_AUTHOR_EMAIL: 'x',
  GIT_COMMITTER_NAME: 'x',
  GIT_COMMITTER_EMAIL: 'x',
};
// Unabhängig von den Git-Einstellungen des Rechners.
// `--text`: Sonst blendet ein Zweig seine Zeilen mit `.gitattributes` oder einem Nullbyte aus.
const DIFF = [
  '--text',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];
const HEADER = /^diff --git a\/(.*) b\/\1$/;

/**
 * Jede geänderte Stelle mit ihren neuen und entfernten Zeilen, aus einem Diff ohne umgebende Zeilen.
 * @typedef {{ path: string, added: string[], removed: string[] }} Change
 * @typedef {{ path: string, text: string }} Question
 * @typedef {ReturnType<typeof createBranch>} Branch
 * @param {string} text
 */
function parseDiff(text) {
  /** @type {Change[]} */
  const places = [];
  let inHunk = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const path = HEADER.exec(line)?.[1];
      if (path === undefined) throw new Error(`Diff nicht lesbar: ${line}`);
      // Auch eine Datei ohne lesbare Zeilen (Bild, nur Dateirechte) ist geändert.
      places.push({ path, added: [], removed: [] });
      inHunk = false;
    } else if (line.startsWith('@@ ')) {
      if (inHunk)
        places.push({ path: /** @type {Change} */ (places.at(-1)).path, added: [], removed: [] });
      inHunk = true;
    } else if (inHunk && line.startsWith('+')) {
      /** @type {Change} */ (places.at(-1)).added.push(line.slice(1).replace(/\r$/, ''));
    } else if (inHunk && line.startsWith('-')) {
      /** @type {Change} */ (places.at(-1)).removed.push(line.slice(1).replace(/\r$/, ''));
    }
  }
  return places;
}

const QUESTIONS = 'docs/open-questions.md';

/**
 * Liest den Zweig im Ordner `folder`, `timeoutMs` gilt je Git-Aufruf. Jeder unerwartete Fehler wirft.
 * @param {string} folder
 * @param {{ timeoutMs?: number }} [options]
 */
export function createBranch(folder, { timeoutMs = 120_000 } = {}) {
  /**
   * @param {string[]} args
   * @param {number[]} [expectedCodes]
   * @returns {Promise<{ code: number, stdout: string }>}
   */
  async function run(args, expectedCodes = [0]) {
    try {
      const { stdout } = await promisify(execFile)(
        'git',
        ['--no-optional-locks', '-c', 'core.quotePath=false', ...args],
        {
          cwd: folder,
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 1024 * 1024 * 1024,
          env: { ...process.env, ...GIT_ENV, ...NOBODY },
        },
      );
      return { code: 0, stdout };
    } catch (error) {
      if (expectedCodes.includes(error.code)) return { code: error.code, stdout: error.stdout };
      const reason = error.killed
        ? 'Zeitüberschreitung'
        : String(error.stderr || error.message)
            .trim()
            .split('\n')[0];
      throw new Error(`git ${args[0]}: ${reason}`, { cause: error });
    }
  }
  /** @param {...string} args */
  const git = async (...args) => (await run(args)).stdout.trim();
  /**
   * @param {string} head
   * @param {string} [main]
   */
  const base = (head, main = 'origin/main') => git('merge-base', main, head);

  /**
   * @param {string} head
   * @param {string} commit
   */
  const contains = async (head, commit) =>
    (await run(['merge-base', '--is-ancestor', commit, head], [0, 1, 128])).code === 0;

  /**
   * Ohne Commits, die in einem anderen stecken: Dessen Prüfer hat auch gesehen, wie ein Konflikt des älteren gelöst ist.
   * @param {string[]} commits
   */
  async function newest(commits) {
    const kept = [];
    for (const commit of new Set(commits)) {
      const others = commits.filter((other) => other !== commit);
      if (!(await Promise.all(others.map((other) => contains(other, commit)))).includes(true))
        kept.push(commit);
    }
    return kept;
  }

  return {
    base,

    /**
     * Holt `head` und `main` von GitHub, ohne einen Zweig anzufassen, und liefert den Stand von `main`, der in `head` steckt.
     * @param {string} head
     */
    async fetchBase(head) {
      const [main] = (await git('ls-remote', '--exit-code', 'origin', 'refs/heads/main')).split(
        '\t',
      );
      await git(
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        '--refmap=',
        'origin',
        main,
        head,
      );
      return base(head, main);
    },

    /**
     * `main` mit den geprüften Commits, von Git allein zusammengeführt. Was in einem Zweig anders ist, hat kein Prüfer
     * gesehen: später geschriebener Code ebenso wie ein von Hand gelöster Konflikt.
     * @param {string} main
     * @param {string[]} commits
     */
    async expected(main, commits) {
      let state = main;
      for (const commit of await newest(commits)) {
        // Code 1 heißt Konflikt; der Baum enthält dann die Konfliktmarken und weicht damit an dieser Stelle ab.
        const { stdout } = await run(
          ['merge-tree', '--write-tree', '--no-messages', state, commit],
          [0, 1],
        );
        state = await git(
          'commit-tree',
          stdout.split('\n')[0],
          '-p',
          state,
          '-p',
          commit,
          '-m',
          'reviewed',
        );
      }
      return state;
    },

    /**
     * @param {string} from
     * @param {string} to
     */
    changes: async (from, to) =>
      parseDiff((await run(['diff', '-U0', ...DIFF, from, to, '--'])).stdout),

    /** Steckt `commit` in `head`? Ein Commit, den es hier nicht gibt, steckt nicht darin (Code 128). */
    contains,

    /**
     * Die Überschriften aller Fragen (`### Q69 · …`) in der Doku eines Commits.
     * @param {string} commit
     */
    async questions(commit) {
      const { stdout } = await run(
        [
          'grep',
          '--text',
          '--no-color',
          '--no-line-number',
          '-z',
          '-E',
          '^#{1,6} +[*]*Q[0-9]+',
          commit,
          '--',
          'docs/*.md',
        ],
        [0, 1],
      );
      const questions = stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [place, text] = line.split('\0');
          return {
            path: place.slice(commit.length + 1),
            text: text.replace(/^#+ +\**(Q\d+)\**/, '$1').trim(),
          };
        });
      // Steht dort alles in einer anderen Form, fiele nicht auf, dass eine verschwindet.
      if (!questions.some(({ path }) => path === QUESTIONS))
        throw new Error(`${QUESTIONS}: keine Frage erkannt, Form geändert?`);
      return questions;
    },
  };
}
