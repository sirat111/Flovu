// Regeln des Merge-Wächters (pr-merge-guard.mjs), ohne eigene Uhr; Netz und Git kommen herein. GitHub sperrt `main` selbst,
// solange `merge-gate` und `e2e-gate` nicht grün sind (.github/rulesets/main.json). Der Wächter ist strenger:
// Auch jede Prüfung, die GitHub nicht verlangt (Image, Türsteher, Server), muss fertig und grün sein, und
// er mergt nie, was die Stufe „hoch“ hat (high-risk.mjs), was in Sirats Namen entscheidet (decisions.mjs) oder was die
// nötigen Prüfer nicht in genau diesem Stand gesehen haben (reviews.mjs).
import { readFileSync } from 'node:fs';
import { decisionClaims } from './decisions.mjs';
import { LOCAL_RULES, RULES_PATH, combineRules, highRiskReasons } from './high-risk.mjs';
import {
  LOCAL_REVIEWERS,
  REVIEWERS_PATH,
  fileList,
  openReviews,
  readProofs,
  reviewText,
} from './reviews.mjs';
import { parseCommand } from './shell-command.mjs';

/**
 * @import { Branch } from './branch.mjs'
 * @import { ChangedFile, Reason, Rules } from './high-risk.mjs'
 * @import { OpenReview, Reviewers } from './reviews.mjs'
 * @import { HookInput } from '../lib.mjs'
 * @typedef {{ name?: string, context?: string, workflowName?: string, startedAt?: string, status?: string, conclusion?: string, state?: string }} CheckItem
 * @typedef {{
 *   number: number, state: string, isDraft: boolean, isCrossRepository: boolean, baseRefName: string,
 *   headRefOid: string, mergeStateStatus: string, mergeable?: string, createdAt: string, statusCheckRollup: CheckItem[] | null
 * }} PullRequest
 * @typedef {'merged' | 'closed' | 'draft' | 'fork' | 'other-base' | 'red' | 'conflict'} StopOutcome
 * @typedef {{ action: 'stop', outcome: StopOutcome, failed?: string[], skipped?: string[], draft?: boolean }} Stop
 * @typedef {Stop | { action: 'merge' | 'update', green?: false } | { action: 'wait', green: boolean }} Decision
 * @typedef {{ reasons: Reason[], decisions: { path: string, text: string }[], reviews: OpenReview[] }} Held
 * @typedef {{ outcome: 'merged', byGuard: boolean }
 *   | { outcome: 'red', head: string, failed: string[], draft?: boolean }
 *   | { outcome: 'draft', head: string, skipped?: string[] }
 *   | { outcome: 'protected' | 'unreviewed' } & Held
 *   | { outcome: 'merge-refused' | 'stuck' | 'github-error', detail: string }
 *   | { outcome: 'closed' | 'released' | 'fork' | 'other-base' | 'conflict' | 'not-new' | 'always-behind' | 'timeout' }
 * } Ending
 * @typedef {{ number: number, updates: number } & Ending} WatchResult
 * @typedef {ReturnType<typeof createGitHub>} GitHub
 */
export const REPO = 'sirat111/Flovu';
// Woraus der Wächter selbst besteht. Gestartet wird er auch aus Arbeitsordnern; entscheiden darf nur die Fassung
// auf main, sonst könnte ein Zweig sich mit einem gelockerten Wächter selbst freigeben.
export const GUARD_FILES = [
  '.claude/hooks/pr-merge-guard.mjs',
  '.claude/hooks/lib.mjs',
  '.claude/hooks/lib/branch.mjs',
  '.claude/hooks/lib/decisions.mjs',
  '.claude/hooks/lib/gh.mjs',
  '.claude/hooks/lib/git.mjs',
  '.claude/hooks/lib/high-risk.mjs',
  '.claude/hooks/lib/pr-merge.mjs',
  '.claude/hooks/lib/reviews.mjs',
  '.claude/hooks/lib/shell-command.mjs',
];
// Beim Start gelesen: Wird der Ordner nachgezogen, während der Wächter wartet, läuft er trotzdem in der alten Fassung.
const OWN = new Map(
  GUARD_FILES.map((path) => [
    path,
    readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8'),
  ]),
);
const REQUIRED_GATES = ['merge-gate', 'e2e-gate'];

const MINUTE = 60_000;
export const LIMITS = Object.freeze({
  pollMs: MINUTE / 2,
  totalMs: 170 * MINUTE,
  newPullRequestMs: 15 * MINUTE,
  updates: 5,
  mergeAttempts: 3,
  errorsInARow: 20,
  // So lange darf GitHub nach dem letzten grünen Lauf brauchen, bis es den Merge freigibt.
  stuckPolls: 20,
});

const PASSED = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);
const UNFINISHED = new Set(['', 'PENDING', 'EXPECTED']);

// Nach einer Wiederholung stehen alter und neuer Lauf nebeneinander; es zählt der neuere.
/** @param {CheckItem[] | null} rollup */
function latestChecks(rollup) {
  /** @type {Map<string, { name: string, startedAt: string, result: string }>} */
  const latest = new Map();
  for (const item of rollup ?? []) {
    const name = /** @type {string} */ (item.name ?? item.context);
    const key = `${item.workflowName ?? ''}/${name}`;
    const startedAt = item.startedAt ?? '';
    const known = latest.get(key);
    if (known && known.startedAt > startedAt) continue;
    const unfinished = item.status !== undefined && item.status !== 'COMPLETED';
    latest.set(key, {
      name,
      startedAt,
      result: unfinished ? '' : (item.conclusion ?? item.state ?? ''),
    });
  }
  return [...latest.values()];
}

/**
 * @param {StopOutcome} outcome
 * @param {{ failed?: string[], skipped?: string[], draft?: boolean }} [extra]
 * @returns {Stop}
 */
const stop = (outcome, extra = {}) => ({ action: 'stop', outcome, ...extra });

/**
 * Was mit dem Pull Request in diesem Augenblick zu tun ist: merge, update, wait oder stop. Bei einem Entwurf wird nur
 * das Ergebnis der Prüfungen abgewartet, nie aktualisiert oder gemergt.
 * @param {PullRequest} pr
 * @returns {Decision}
 */
export function decide(pr) {
  if (pr.state === 'MERGED') return stop('merged');
  if (pr.state !== 'OPEN') return stop('closed');
  if (pr.isCrossRepository) return stop('fork');
  if (pr.baseRefName !== 'main') return stop('other-base');

  const checks = latestChecks(pr.statusCheckRollup);
  // Unbekannte Ergebnisse zählen als rot, nicht als grün.
  const failed = checks.filter((c) => !PASSED.has(c.result) && !UNFINISHED.has(c.result));
  if (failed.length > 0) {
    return stop('red', {
      failed: failed.map((c) => c.name),
      ...(pr.isDraft ? { draft: true } : {}),
    });
  }
  if (pr.mergeStateStatus === 'DIRTY' || pr.mergeable === 'CONFLICTING') return stop('conflict');
  if (!pr.isDraft && pr.mergeStateStatus === 'BEHIND') return { action: 'update' };

  const gatesGreen = REQUIRED_GATES.every((gate) =>
    checks.some((c) => c.name === gate && c.result === 'SUCCESS'),
  );
  const green = gatesGreen && checks.every((c) => PASSED.has(c.result));
  if (!green) return { action: 'wait', green: false };
  if (pr.isDraft) {
    const skipped = checks.filter((c) => c.result === 'SKIPPED').map((c) => c.name);
    return stop('draft', skipped.length > 0 ? { skipped } : {});
  }
  return pr.mergeStateStatus === 'CLEAN' ? { action: 'merge' } : { action: 'wait', green: true };
}

// Hier beginnt in PowerShell ein neuer Aufruf: `{ … }`, `$url = …`; ohne Leerzeichen klebt beides am Namen.
const STARTS_CALL = /^[{}=]$/;
const GLUED_TO_CALL = /^(?:\{|\$[\w:]+=)+/;
const WITHOUT_EFFECT = /^--(?:help|dry-run|web|undo)$/;

/** @param {string[]} words */
function skipOptions(words) {
  while (words[0]?.startsWith('-')) words.splice(0, words[0].includes('=') ? 1 : 2);
}

/**
 * Der Unterbefehl eines wirksamen Aufrufs von `gh pr`, etwa `create`; sonst null.
 * @param {string[]} words
 */
function ghPullRequestCommand([first = '', ...words]) {
  if (first.replace(GLUED_TO_CALL, '').replace(/\.exe$/i, '') !== 'gh') return null;
  skipOptions(words);
  if (words.shift() !== 'pr' || words.some((word) => WITHOUT_EFFECT.test(word))) return null;
  skipOptions(words);
  return words[0]?.replace(/\}+$/, '') ?? null;
}

/**
 * Alle davon in einer Befehlszeile. Text in Anführungszeichen und Heredocs zählt nicht.
 * @param {string} command
 * @param {boolean} powershell
 */
function ghPullRequestCommands(command, powershell) {
  return parseCommand(command, null, powershell).flatMap(({ name, args }) => {
    /** @type {string[][]} */
    const calls = [[]];
    for (const word of [name, ...args]) {
      if (STARTS_CALL.test(word)) calls.push([]);
      else calls.at(-1)?.push(word);
    }
    return calls.map(ghPullRequestCommand);
  });
}

/**
 * Der Pull Request, den ein Befehl erstellt oder freigegeben hat; null, wenn der Befehl das nicht tat.
 * @param {HookInput} input
 * @returns {{ number: number, created: boolean, unclear?: false } | { unclear: true } | null}
 */
export function pullRequestFromHook(input) {
  const command = String(input.tool_input?.command ?? '');
  const response = input.tool_response ?? {};
  const output =
    typeof response === 'string' ? response : `${response.stdout ?? ''}\n${response.stderr ?? ''}`;
  const calls = ghPullRequestCommands(command, input.tool_name === 'PowerShell');
  const create = calls.includes('create') || calls.includes('new');
  if (!create && !calls.includes('ready')) return null;

  const pattern = create
    ? new RegExp(`https://github\\.com/${REPO}/pull/(\\d+)`, 'gi')
    : new RegExp(`${REPO}#(\\d+) is (?:marked as|already) "ready for review"`, 'gi');
  const numbers = [...new Set([...output.matchAll(pattern)].map((match) => Number(match[1])))];
  if (numbers.length === 1) return { number: numbers[0], created: create };
  const repos = [...output.matchAll(/https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d/gi)];
  const elsewhere = repos.every(([, repo]) => repo.toLowerCase() !== REPO.toLowerCase());
  if (numbers.length === 0 && repos.length > 0 && elsewhere) return null;
  return { unclear: true };
}

const VIEW_FIELDS =
  'number,state,isDraft,isCrossRepository,baseRefName,headRefOid,mergeStateStatus,mergeable,createdAt,statusCheckRollup';

/**
 * Alle Zugriffe auf GitHub; `gh` ruft die Kommandozeile auf und liefert ihre Ausgabe.
 * @param {(...args: string[]) => Promise<string>} gh
 */
export function createGitHub(gh) {
  const api = `repos/${REPO}/pulls`;
  // null, wenn es die Datei in diesem Stand nicht gibt; jeder andere Fehler hält den Merge auf.
  /**
   * @param {string} path
   * @param {string} ref
   */
  const readText = async (path, ref) => {
    try {
      const content = await gh(
        'api',
        `repos/${REPO}/contents/${path}?ref=${ref}`,
        '--jq',
        '.content',
      );
      return Buffer.from(content, 'base64').toString('utf8');
    } catch (error) {
      if (/HTTP 404/.test(error.message)) return null;
      throw error;
    }
  };
  /**
   * @param {string} path
   * @param {string} ref
   */
  const readJson = async (path, ref) => JSON.parse((await readText(path, ref)) ?? 'null');
  return {
    /**
     * @param {number | string} number
     * @returns {Promise<PullRequest>}
     */
    view: async (number) =>
      JSON.parse(await gh('pr', 'view', String(number), '--repo', REPO, '--json', VIEW_FIELDS)),
    // Über die Schnittstelle statt `gh pr view --json files`: das endet nach 100 Dateien. Bei Umbenennungen
    // zählt auch der alte Ort. Der Inhalt kommt nur bei Code mit.
    /**
     * @param {number | string} number
     * @returns {Promise<ChangedFile[]>}
     */
    files: async (number) => {
      const jq =
        '.[] | {path: .filename, previous: .previous_filename, status: .status, changes: .changes, ' +
        'patch: (if (.filename | test("[.][cm]?[jt]sx?$")) then .patch else null end)} | @json';
      const lines = await gh(
        'api',
        '--paginate',
        `${api}/${number}/files?per_page=100`,
        '--jq',
        jq,
      );
      return lines
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    // Die Liste auf main zählt mit, sonst könnte ein Zweig sie für sich selbst lockern. Fehlt sie dort noch,
    // gilt nur die eigene.
    /** @returns {Promise<Rules>} */
    rulesOnMain: async () => (await readJson(RULES_PATH, 'main')) ?? {},
    /** @returns {Promise<Reviewers>} */
    reviewersOnMain: async () => (await readJson(REVIEWERS_PATH, 'main')) ?? {},
    // Nur vom Inhaber des Repos, ältester zuerst: Das Repo ist öffentlich, kommentieren kann jeder.
    /**
     * @param {number | string} number
     * @returns {Promise<(string | null)[]>}
     */
    comments: async (number) => {
      const jq = '.[] | select(.author_association == "OWNER") | .body | @json';
      const lines = await gh(
        'api',
        '--paginate',
        `repos/${REPO}/issues/${number}/comments?per_page=100`,
        '--jq',
        jq,
      );
      return lines
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    // Am Konto und daran erkannt, dass GitHub selbst den Commit erzeugt und signiert hat: Den Verfasser kann jeder setzen.
    /** @param {number | string} number */
    dependabotCommits: async (number) => {
      const jq =
        '.[] | select(.author.login == "dependabot[bot]" and .committer.login == "web-flow" and .commit.verification.verified) | .sha';
      const lines = await gh(
        'api',
        '--paginate',
        `${api}/${number}/commits?per_page=100`,
        '--jq',
        jq,
      );
      return lines.split('\n').filter(Boolean);
    },
    /**
     * @param {number | string} number
     * @param {string} body
     */
    comment: (number, body) => gh('pr', 'comment', String(number), '--repo', REPO, '--body', body),
    // Skripte und Namen fremder Pakete; eine neue Fassung allein braucht keinen Menschen.
    /**
     * @param {string} ref
     * @param {string} path
     */
    manifest: async (ref, path) => {
      const { scripts = {}, ...rest } = (await readJson(path, ref)) ?? {};
      const specs = Object.entries({
        ...rest.dependencies,
        ...rest.devDependencies,
        ...rest.optionalDependencies,
      });
      const packages = specs
        .filter(([, spec]) => !spec.startsWith('workspace:'))
        .map(([name]) => name);
      return JSON.stringify({ scripts, packages: packages.toSorted() });
    },
    outdatedGuardFiles: async () => {
      /** @param {string | null | undefined} text */
      const lines = (text) => text?.replaceAll('\r\n', '\n');
      const outdated = [];
      for (const [path, own] of OWN) {
        if (lines(own) !== lines(await readText(path, 'main'))) outdated.push(path);
      }
      return outdated;
    },
    /**
     * @param {number | string} number
     * @param {string} sha
     */
    merge: (number, sha) =>
      gh('pr', 'merge', String(number), '--repo', REPO, '--merge', '--match-head-commit', sha),
    /**
     * @param {number | string} number
     * @param {string} sha
     */
    update: (number, sha) =>
      gh(
        'api',
        '--method',
        'PUT',
        `${api}/${number}/update-branch`,
        '-f',
        `expected_head_sha=${sha}`,
      ),
  };
}

const STALE_GUARD = 'Der Wächter läuft nicht in der Fassung von main';
/**
 * @param {string | null} path
 * @returns {path is string}
 */
const isManifest = (path) => path !== null && /(?:^|\/)package\.json$/.test(path);

/**
 * Warum die Änderung die Stufe „hoch“ hat.
 * @param {GitHub} github
 * @param {number} number
 * @param {string} sha
 * @param {Rules} rules
 * @returns {Promise<Reason[]>}
 */
async function highRisk(github, number, sha, rules) {
  const files = await github.files(number);
  const manifests = files.flatMap(({ path, previous }) => [path, previous]).filter(isManifest);
  const changedManifests = [];
  for (const path of new Set(manifests)) {
    if ((await github.manifest('main', path)) !== (await github.manifest(sha, path)))
      changedManifests.push(path);
  }
  const outdated = await github.outdatedGuardFiles();
  return [
    ...highRiskReasons({ files, rules, changedManifests }),
    ...outdated.map((path) => ({ reason: STALE_GUARD, path })),
  ];
}

/**
 * Alles, was dem Merge im Weg steht; null, wenn der Wächter mergen darf.
 * @param {{ github: GitHub, branch: Branch, number: number, pr: PullRequest }} input
 * @returns {Promise<{ outcome: 'protected' | 'unreviewed' } & Held | null>}
 */
async function holdOf({ github, branch, number, pr }) {
  const head = pr.headRefOid;
  const areas = combineRules(LOCAL_RULES, await github.rulesOnMain());
  const reasons = await highRisk(github, number, head, areas);
  const base = await branch.fetchBase(head);
  const decisions = decisionClaims({
    questionsBefore: await branch.questions(base),
    questionsAfter: await branch.questions(head),
    changes: await branch.changes(base, head),
  });
  const reviews = await openReviews({
    branch,
    base,
    head,
    entries: readProofs(await github.comments(number)),
    // Dependabot hebt nur Fassungen an; was jemand dazulegt, braucht Prüfer.
    trusted: await github.dependabotCommits(number),
    reviewers: combineRules(LOCAL_REVIEWERS, await github.reviewersOnMain()),
    areas,
  });
  if (reasons.length + decisions.length > 0)
    return { outcome: 'protected', reasons, decisions, reviews };
  return reviews.length > 0 ? { outcome: 'unreviewed', reasons, decisions, reviews } : null;
}

const MAX_QUOTES = 10;

/** @param {number | string} number */
export const startText = (number) =>
  `neu starten (im Hintergrund): node .claude/hooks/pr-merge-guard.mjs ${number}`;
/** @param {number | string} number */
export const againText = (number) => `Danach den Wächter ${startText(number)}`;

/**
 * Der geprüfte Stand gehört in die Meldung: Sie kann eintreffen, wenn schon ein neuer hochgeladen ist.
 * @param {string} head
 */
const checkedText = (head) => `Gilt für Stand ${head.slice(0, 8)}.`;

/** @param {{ number: number, head: string, failed: string[], draft?: boolean }} result */
export const redText = ({ number, head, failed, draft }) =>
  `${draft ? 'Entwurf' : 'NICHT gemergt'}, rot: ${failed.join(', ')}. ${checkedText(head)} Ursache beheben und pushen. ${againText(number)}`;

/** @param {{ number: number, head: string, skipped?: string[] }} result */
export const draftText = ({ number, head, skipped }) =>
  `Entwurf, alle Prüfungen grün${skipped ? ` (übersprungen: ${skipped.join(', ')})` : ''}, nicht gemergt. ${checkedText(head)} Nach weiterem Hochladen den Wächter ${startText(number)}. Darf der Pull Request gemergt werden (Vorführung bestätigt): \`gh pr ready\`, dann mergt er.`;

/**
 * Was zu tun ist, in der Reihenfolge, in der es zu tun ist: erst die Prüfer, dann fragt Jarvis Sirat.
 * @param {{ number: number, outcome: string } & Held} held
 */
export function heldText({ number, outcome, reasons, decisions, reviews }) {
  const parts = ['CI grün, aber NICHT gemergt.'];
  if (reviews.length > 0) {
    parts.push(
      `Prüf-Nachweis unvollständig: ${reviewText(reviews)}. Diese Prüfer auf dem jetzigen Stand laufen lassen und eintragen: node tools/review-proof/cli.mjs plan. ${outcome === 'unreviewed' ? againText(number) : ''}`.trim(),
    );
  }
  if (decisions.length > 0) {
    const quotes = decisions.slice(0, MAX_QUOTES).map(({ path, text }) => `- ${text} (${path})`);
    // Sehr lange Meldungen kürzt Claude Code, dann fehlte das Ende.
    if (decisions.length > MAX_QUOTES)
      quotes.push(`- und ${decisions.length - MAX_QUOTES} weitere im Diff`);
    parts.push(
      `Hier gilt etwas als entschieden. Sirat jede Stelle wörtlich zeigen und fragen, ob sie stimmt:\n${quotes.join('\n')}\nStimmt etwas nicht: zurücknehmen und hochladen. ${againText(number)}`,
    );
  }
  const highRiskChanges = reasons.filter(({ reason }) => reason !== STALE_GUARD);
  if (highRiskChanges.length > 0) {
    const byReason = [...Map.groupBy(highRiskChanges, ({ reason }) => reason)];
    const list = byReason.map(
      ([reason, entries]) =>
        `${reason} (${fileList([...new Set(entries.map(({ path }) => path))])})`,
    );
    parts.push(
      `Stufe „hoch“: ${list.join('; ')}. Sirat in Alltagssprache sagen, was sich dort ändert.`,
    );
  }
  if (highRiskChanges.length < reasons.length)
    parts.push(`${STALE_GUARD}. Ihn aus einem Ordner auf aktuellem main ${startText(number)}`);
  if (highRiskChanges.length + decisions.length > 0)
    parts.push('Bei seinem Ja mergt Sirat selbst.');
  return parts.join('\n');
}

/**
 * Beobachtet einen Pull Request, bis er gemergt ist oder ein Mensch gebraucht wird. `github` kommt aus `createGitHub`,
 * `branch` aus branch.mjs; gemergt wird nur genau der Commit, dessen Prüfungen grün waren.
 * @param {{ number: number, github: GitHub, branch: Branch, now: () => number, sleep: (ms: number) => Promise<unknown>, justCreated?: boolean }} options
 */
export async function watchPullRequest({
  number,
  github,
  branch,
  now,
  sleep,
  justCreated = false,
}) {
  const start = now();
  let updates = 0;
  /** @type {string | null} */
  let updatedSha = null;
  let mergeAttempts = 0;
  let refusal = 'Merge angenommen, aber ohne Wirkung';
  let errors = 0;
  /** @type {string | null} */
  let lastError = null;
  let stuck = 0;
  let wasDraft = false;
  /**
   * @param {WatchResult['outcome']} outcome
   * @param {object} [extra]
   */
  const end = (outcome, extra = {}) =>
    /** @type {WatchResult} */ ({ number, updates, outcome, ...extra });

  for (let first = true; now() - start < LIMITS.totalMs; first = false) {
    if (!first) await sleep(LIMITS.pollMs);
    try {
      const pr = await github.view(number);
      if (first && justCreated && now() - Date.parse(pr.createdAt) > LIMITS.newPullRequestMs) {
        return end('not-new');
      }
      // Das Freigeben per `gh pr ready` startet einen eigenen Wächter; zwei würden denselben Pull Request mergen.
      if (wasDraft && !pr.isDraft && pr.state === 'OPEN') return end('released');
      wasDraft = pr.isDraft;
      const next = decide(pr);
      if (next.action === 'stop') {
        const { action: _action, outcome, ...details } = next;
        if (outcome === 'merged') return end(outcome, { byGuard: mergeAttempts > 0 });
        return end(outcome, { ...details, head: pr.headRefOid });
      }
      if (next.action === 'merge') {
        const held = await holdOf({ github, branch, number, pr });
        if (held !== null) return end(held.outcome, held);
        if (mergeAttempts >= LIMITS.mergeAttempts) return end('merge-refused', { detail: refusal });
        mergeAttempts += 1;
        try {
          await github.merge(number, pr.headRefOid);
        } catch (error) {
          // Vielleicht kam nur die Antwort nicht an; die nächste Abfrage zeigt es.
          refusal = error.message;
        }
      } else if (next.action === 'update' && pr.headRefOid !== updatedSha) {
        if (updates >= LIMITS.updates) return end('always-behind');
        await github.update(number, pr.headRefOid);
        updates += 1;
        updatedSha = pr.headRefOid;
      }
      stuck = next.green ? stuck + 1 : 0;
      if (stuck >= LIMITS.stuckPolls) return end('stuck', { detail: pr.mergeStateStatus });
      errors = 0;
    } catch (error) {
      errors += 1;
      lastError = error.message;
      if (errors >= LIMITS.errorsInARow) return end('github-error', { detail: lastError });
    }
  }
  return errors > 0 ? end('github-error', { detail: lastError }) : end('timeout');
}
