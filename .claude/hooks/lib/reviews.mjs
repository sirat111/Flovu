// Der Prüf-Nachweis: welche Fachprüfer eine Änderung braucht (reviewers.json, die einzige Stelle), wie ihr Ergebnis am
// Pull Request steht und was davon noch offen ist.
//
// Er steht als Kommentar, nicht im Text des Pull Requests: Den Text überschreibt jede spätere Bearbeitung, Kommentare
// bleiben mit Zeit und Verfasser stehen. Gelesen wird genau die sichtbare Tabelle, nichts Verstecktes. Geschrieben wird
// er von tools/review-proof. Er schützt vor Vergessen, nicht vor Absicht: Alle Sitzungen teilen sich ein Konto.
import { readFileSync } from 'node:fs';
import { globPattern } from './high-risk.mjs';

/**
 * @import { Branch, Change } from './branch.mjs'
 * @import { Rules } from './high-risk.mjs'
 * @typedef {{ paths?: string[], areas?: string[], except?: string[], lines?: string }} Condition
 * @typedef {Record<string, Condition[]>} Reviewers
 * @typedef {{ reviewer: string, ok: boolean, commit: string }} ProofEntry
 * @typedef {{ reviewer: string, files: string[] }} RequiredReview
 * @typedef {{ reviewer: string, files?: string[], problem: 'missing' | 'outdated' | 'blocker' }} OpenReview
 */
export const REVIEWERS_PATH = '.claude/hooks/lib/reviewers.json';
/** @type {Reviewers} */
export const LOCAL_REVIEWERS = JSON.parse(
  readFileSync(new URL('./reviewers.json', import.meta.url), 'utf8'),
);

/** @type {Map<string, RegExp>} */
const PATTERNS = new Map();
/**
 * @param {string[]} globs
 * @param {string} path
 */
function matches(globs, path) {
  return globs.some((glob) => {
    if (!PATTERNS.has(glob)) PATTERNS.set(glob, globPattern(glob));
    return /** @type {RegExp} */ (PATTERNS.get(glob)).test(path);
  });
}

/**
 * `areas` in einer Bedingung sind Bereiche aus high-risk-paths.json; `lines` prüft neue und entfernte Zeilen.
 * @param {Condition} condition
 * @param {Change} change
 * @param {Rules} areas
 */
function applies(
  { paths = [], areas: names = [], except = [], lines },
  { path, added, removed },
  areas,
) {
  const globs = [...paths, ...names.flatMap((name) => areas[name] ?? [])];
  if (!matches(globs, path) || matches(except, path)) return false;
  return lines === undefined || [...added, ...removed].some((line) => new RegExp(lines).test(line));
}

/**
 * Die nötigen Prüfer mit den Dateien, die sie angehen. `changes` aus branch.mjs.
 * @param {{ changes: Change[], reviewers: Reviewers, areas: Rules }} input
 * @returns {RequiredReview[]}
 */
export function requiredReviews({ changes, reviewers, areas }) {
  return Object.entries(reviewers).flatMap(([reviewer, conditions]) => {
    const own = changes.filter((change) =>
      conditions.some((condition) => applies(condition, change, areas)),
    );
    return own.length === 0 ? [] : [{ reviewer, files: [...new Set(own.map(({ path }) => path))] }];
  });
}

const TITLE = '### Prüf-Nachweis';
const HEADER = [TITLE, '', '| Prüfer | Ergebnis | Geprüfter Commit |', '|---|---|---|'];
const RESULTS = { true: 'keine Blocker', false: 'Blocker offen' };
const ROW = /^\| ([a-z0-9-]+) \| (keine Blocker|Blocker offen) \| ([0-9a-f]{40}) \|$/;

/**
 * `entries`: `{ reviewer, ok, commit }`.
 * @param {ProofEntry[]} entries
 */
export function formatProof(entries) {
  const rows = entries.map(
    ({ reviewer, ok, commit }) =>
      `| ${reviewer} | ${RESULTS[/** @type {keyof typeof RESULTS} */ (/** @type {unknown} */ (ok))]} | ${commit} |`,
  );
  return [...HEADER, ...rows].join('\n');
}

/**
 * Alle Einträge aus den Kommentaren, ältester zuerst. Eine unlesbare Zeile wirft: Sie könnte ein Blocker sein.
 * @param {(string | null)[]} comments
 * @returns {ProofEntry[]}
 */
export function readProofs(comments) {
  const proofs = comments
    .map((comment) => (comment ?? '').trimEnd().split(/\r?\n/))
    .filter(([title]) => title === TITLE);
  return proofs.flatMap((lines) => {
    const unreadable = lines.find((line, index) =>
      index < HEADER.length ? line !== HEADER[index] : !ROW.test(line),
    );
    if (unreadable !== undefined)
      throw new Error(
        `Zeile im Prüf-Nachweis unlesbar, Kommentar am Pull Request berichtigen: „${unreadable}“`,
      );
    return lines.slice(HEADER.length).map((line) => {
      const [, reviewer, result, commit] = /** @type {RegExpExecArray} */ (ROW.exec(line));
      return { reviewer, ok: result === RESULTS.true, commit };
    });
  });
}

/**
 * Ein Blocker gilt, bis derselbe Prüfer einen späteren Stand freigibt, der den beanstandeten enthält. Wurde der Commit
 * umgeschrieben, steckt er in keinem mehr; dann genügt jede spätere Freigabe.
 * @param {Branch} branch
 * @param {string} head
 * @param {ProofEntry[]} history
 */
async function hasOpenBlocker(branch, head, history) {
  for (const [index, { ok, commit }] of history.entries()) {
    if (ok) continue;
    let solved = false;
    const rewritten = !(await branch.contains(head, commit));
    for (const later of history.slice(index + 1))
      solved ||=
        later.ok &&
        later.commit !== commit &&
        (rewritten || (await branch.contains(later.commit, commit)));
    if (!solved) return true;
  }
  return false;
}

/**
 * Was vor dem Merge noch fehlt, je Prüfer: `missing` (kein Ergebnis), `outdated` (danach kam etwas dazu, das ihn angeht)
 * oder `blocker`. `base` ist der Stand von `main` im Zweig, `entries` kommt aus `readProofs`, `trusted` sind Commits, die
 * niemand prüfen muss.
 * @param {{ branch: Branch, base: string, head: string, entries: ProofEntry[], trusted?: string[], reviewers: Reviewers, areas: Rules }} input
 */
export async function openReviews({ branch, base, head, entries, trusted = [], reviewers, areas }) {
  /** @type {ProofEntry[]} */
  const own = [];
  for (const entry of entries)
    if (!entry.ok || (await branch.contains(head, entry.commit))) own.push(entry);

  /** @type {Map<string, Change[]>} */
  const unseen = new Map();
  /**
   * @param {string[]} commits
   * @returns {Promise<Change[]>}
   */
  const unseenSince = async (commits) => {
    const key = commits.join();
    if (!unseen.has(key))
      unseen.set(key, await branch.changes(await branch.expected(base, commits), head));
    return /** @type {Change[]} */ (unseen.get(key));
  };

  /** @type {OpenReview[]} */
  const open = [];
  for (const reviewer of new Set([
    ...Object.keys(reviewers),
    ...own.map((entry) => entry.reviewer),
  ])) {
    const history = own.filter((entry) => entry.reviewer === reviewer);
    if (await hasOpenBlocker(branch, head, history)) {
      open.push({ reviewer, problem: 'blocker' });
      continue;
    }
    const reviewed = history.filter(({ ok }) => ok).map(({ commit }) => commit);
    const only = { [reviewer]: reviewers[reviewer] ?? [] };
    const [found] = requiredReviews({
      changes: await unseenSince([...trusted, ...reviewed]),
      reviewers: only,
      areas,
    });
    if (found) open.push({ ...found, problem: reviewed.length === 0 ? 'missing' : 'outdated' });
  }
  return open;
}

/**
 * Bis zu drei Dateien, den Rest als Zahl.
 * @param {string[]} files
 */
export function fileList(files) {
  const more = files.length > 3 ? ` und ${files.length - 3} weitere` : '';
  return `${files.slice(0, 3).join(', ')}${more}`;
}

/** @type {Record<OpenReview['problem'], (entry: RequiredReview) => string>} */
const PROBLEMS = {
  missing: ({ files }) => `kein Ergebnis (${fileList(files)})`,
  outdated: ({ files }) => `danach noch geändert (${fileList(files)})`,
  blocker: () => 'Blocker offen (beheben, einchecken, erneut prüfen)',
};
/** @param {OpenReview[]} open */
export const reviewText = (open) =>
  open
    .map(
      (entry) =>
        `${entry.reviewer}: ${PROBLEMS[entry.problem](/** @type {RequiredReview} */ (entry))}`,
    )
    .join('; ');
