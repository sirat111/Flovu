// Regeln des Merge-Wächters (pr-merge-guard.mjs), ohne eigene Uhr; Netz und Git kommen herein. GitHub sperrt `main` selbst,
// solange `merge-gate` und `e2e-gate` nicht grün sind (.github/rulesets/main.json). Der Wächter ist strenger:
// Auch jede Prüfung, die GitHub nicht verlangt (Image, Türsteher, Server), muss fertig und grün sein, und
// er mergt nie, was die Stufe „hoch“ hat (high-risk.mjs), was in Sirats Namen entscheidet (decisions.mjs) oder was die
// nötigen Prüfer nicht in genau diesem Stand gesehen haben (reviews.mjs).
import { readFileSync } from 'node:fs';
import { decisionClaims } from './decisions.mjs';
import { LOCAL_RULES, RULES_PATH, combineRules, highRiskReasons } from './high-risk.mjs';
import { LOCAL_REVIEWERS, REVIEWERS_PATH, fileList, openReviews, readProofs, reviewText } from './reviews.mjs';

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
];
// Beim Start gelesen: Wird der Ordner nachgezogen, während der Wächter wartet, läuft er trotzdem in der alten Fassung.
const OWN = new Map(GUARD_FILES.map((path) => [path, readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')]));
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
function latestChecks(rollup) {
  const latest = new Map();
  for (const item of rollup ?? []) {
    const name = item.name ?? item.context;
    const key = `${item.workflowName ?? ''}/${name}`;
    const startedAt = item.startedAt ?? '';
    const known = latest.get(key);
    if (known && known.startedAt > startedAt) continue;
    const unfinished = item.status !== undefined && item.status !== 'COMPLETED';
    latest.set(key, { name, startedAt, result: unfinished ? '' : (item.conclusion ?? item.state ?? '') });
  }
  return [...latest.values()];
}

const stop = (outcome, extra = {}) => ({ action: 'stop', outcome, ...extra });

/** Was mit dem Pull Request in diesem Augenblick zu tun ist: merge, update, wait oder stop. */
export function decide(pr) {
  if (pr.state === 'MERGED') return stop('merged');
  if (pr.state !== 'OPEN') return stop('closed');
  if (pr.isDraft) return stop('draft');
  if (pr.isCrossRepository) return stop('fork');
  if (pr.baseRefName !== 'main') return stop('other-base');

  const checks = latestChecks(pr.statusCheckRollup);
  // Unbekannte Ergebnisse zählen als rot, nicht als grün.
  const failed = checks.filter((c) => !PASSED.has(c.result) && !UNFINISHED.has(c.result));
  if (failed.length > 0) return stop('red', { failed: failed.map((c) => c.name) });
  if (pr.mergeStateStatus === 'DIRTY') return stop('conflict');
  if (pr.mergeStateStatus === 'BEHIND') return { action: 'update' };

  const gatesGreen = REQUIRED_GATES.every((gate) =>
    checks.some((c) => c.name === gate && c.result === 'SUCCESS'),
  );
  const green = gatesGreen && checks.every((c) => PASSED.has(c.result));
  if (!green) return { action: 'wait', green: false };
  return pr.mergeStateStatus === 'CLEAN' ? { action: 'merge' } : { action: 'wait', green: true };
}

// `gh` am Anfang eines Befehls, auch nach `&&`, in `$(…)`, nach `$url =` oder Umgebungsvariablen.
const ghCommand = (sub) => new RegExp(`(?:^|[\\n;&|(=])\\s*(?:\\w+=\\S*\\s+)*gh\\s+pr\\s+${sub}\\b[^\\n;&|]*`, 'i');
const CREATE = ghCommand('create');
const READY = ghCommand('ready');

/** Der Pull Request, den ein Befehl erstellt oder freigegeben hat; null, wenn der Befehl das nicht tat. */
export function pullRequestFromHook(input) {
  const command = String(input.tool_input?.command ?? '');
  const response = input.tool_response ?? {};
  const output = typeof response === 'string' ? response : `${response.stdout ?? ''}\n${response.stderr ?? ''}`;
  const create = CREATE.exec(command);
  const ready = create ? null : READY.exec(command);
  if (!create && !ready) return null;

  const pattern = create
    ? new RegExp(`https://github\\.com/${REPO}/pull/(\\d+)`, 'gi')
    : new RegExp(`${REPO}#(\\d+) is (?:marked as|already) "ready for review"`, 'gi');
  const numbers = [...new Set([...output.matchAll(pattern)].map((match) => Number(match[1])))];
  if (numbers.length === 1) return { number: numbers[0], created: Boolean(create) };
  if (numbers.length === 0) {
    if (/\s--(?:help|dry-run|web|undo)\b/.test((create ?? ready)[0])) return null;
    if (/https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i.test(output)) return null;
  }
  return { unclear: true };
}

const VIEW_FIELDS =
  'number,state,isDraft,isCrossRepository,baseRefName,headRefOid,mergeStateStatus,createdAt,statusCheckRollup';

/** Alle Zugriffe auf GitHub; `gh` ruft die Kommandozeile auf und liefert ihre Ausgabe. */
export function createGitHub(gh) {
  const api = `repos/${REPO}/pulls`;
  // null, wenn es die Datei in diesem Stand nicht gibt; jeder andere Fehler hält den Merge auf.
  const readText = async (path, ref) => {
    try {
      const content = await gh('api', `repos/${REPO}/contents/${path}?ref=${ref}`, '--jq', '.content');
      return Buffer.from(content, 'base64').toString('utf8');
    } catch (error) {
      if (/HTTP 404/.test(error.message)) return null;
      throw error;
    }
  };
  const readJson = async (path, ref) => JSON.parse((await readText(path, ref)) ?? 'null');
  return {
    view: async (number) =>
      JSON.parse(await gh('pr', 'view', String(number), '--repo', REPO, '--json', VIEW_FIELDS)),
    // Über die Schnittstelle statt `gh pr view --json files`: das endet nach 100 Dateien. Bei Umbenennungen
    // zählt auch der alte Ort. Der Inhalt kommt nur bei Code mit.
    files: async (number) => {
      const jq =
        '.[] | {path: .filename, previous: .previous_filename, status: .status, changes: .changes, ' +
        'patch: (if (.filename | test("[.][cm]?[jt]sx?$")) then .patch else null end)} | @json';
      const lines = await gh('api', '--paginate', `${api}/${number}/files?per_page=100`, '--jq', jq);
      return lines
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    // Die Liste auf main zählt mit, sonst könnte ein Zweig sie für sich selbst lockern. Fehlt sie dort noch,
    // gilt nur die eigene.
    rulesOnMain: async () => (await readJson(RULES_PATH, 'main')) ?? {},
    reviewersOnMain: async () => (await readJson(REVIEWERS_PATH, 'main')) ?? {},
    // Nur vom Inhaber des Repos, ältester zuerst: Das Repo ist öffentlich, kommentieren kann jeder.
    comments: async (number) => {
      const jq = '.[] | select(.author_association == "OWNER") | .body | @json';
      const lines = await gh('api', '--paginate', `repos/${REPO}/issues/${number}/comments?per_page=100`, '--jq', jq);
      return lines.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    },
    // Am Konto und daran erkannt, dass GitHub selbst den Commit erzeugt und signiert hat: Den Verfasser kann jeder setzen.
    dependabotCommits: async (number) => {
      const jq = '.[] | select(.author.login == "dependabot[bot]" and .committer.login == "web-flow" and .commit.verification.verified) | .sha';
      const lines = await gh('api', '--paginate', `${api}/${number}/commits?per_page=100`, '--jq', jq);
      return lines.split('\n').filter(Boolean);
    },
    comment: (number, body) => gh('pr', 'comment', String(number), '--repo', REPO, '--body', body),
    // Skripte und Namen fremder Pakete; eine neue Fassung allein braucht keinen Menschen.
    manifest: async (ref, path) => {
      const { scripts = {}, ...rest } = (await readJson(path, ref)) ?? {};
      const specs = Object.entries({ ...rest.dependencies, ...rest.devDependencies, ...rest.optionalDependencies });
      const packages = specs.filter(([, spec]) => !spec.startsWith('workspace:')).map(([name]) => name);
      return JSON.stringify({ scripts, packages: packages.toSorted() });
    },
    outdatedGuardFiles: async () => {
      const lines = (text) => text?.replaceAll('\r\n', '\n');
      const outdated = [];
      for (const [path, own] of OWN) {
        if (lines(own) !== lines(await readText(path, 'main'))) outdated.push(path);
      }
      return outdated;
    },
    merge: (number, sha) =>
      gh('pr', 'merge', String(number), '--repo', REPO, '--merge', '--match-head-commit', sha),
    update: (number, sha) =>
      gh('api', '--method', 'PUT', `${api}/${number}/update-branch`, '-f', `expected_head_sha=${sha}`),
  };
}

const STALE_GUARD = 'Der Wächter läuft nicht in der Fassung von main';
const isManifest = (path) => path !== null && /(?:^|\/)package\.json$/.test(path);

/** Warum die Änderung die Stufe „hoch“ hat. */
async function highRisk(github, number, sha, rules) {
  const files = await github.files(number);
  const manifests = files.flatMap(({ path, previous }) => [path, previous]).filter(isManifest);
  const changedManifests = [];
  for (const path of new Set(manifests)) {
    if ((await github.manifest('main', path)) !== (await github.manifest(sha, path))) changedManifests.push(path);
  }
  const outdated = await github.outdatedGuardFiles();
  return [
    ...highRiskReasons({ files, rules, changedManifests }),
    ...outdated.map((path) => ({ reason: STALE_GUARD, path })),
  ];
}

/** Alles, was dem Merge im Weg steht; null, wenn der Wächter mergen darf. */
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
  if (reasons.length + decisions.length > 0) return { outcome: 'protected', reasons, decisions, reviews };
  return reviews.length > 0 ? { outcome: 'unreviewed', reasons, decisions, reviews } : null;
}

const MAX_QUOTES = 10;

export const startText = (number) => `neu starten (im Hintergrund): node .claude/hooks/pr-merge-guard.mjs ${number}`;
export const againText = (number) => `Danach den Wächter ${startText(number)}`;

/** Was zu tun ist, in der Reihenfolge, in der es zu tun ist: erst die Prüfer, dann fragt Jarvis Sirat. */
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
    if (decisions.length > MAX_QUOTES) quotes.push(`- und ${decisions.length - MAX_QUOTES} weitere im Diff`);
    parts.push(
      `Hier gilt etwas als entschieden. Sirat jede Stelle wörtlich zeigen und fragen, ob sie stimmt:\n${quotes.join('\n')}\nStimmt etwas nicht: zurücknehmen und hochladen. ${againText(number)}`,
    );
  }
  const highRiskChanges = reasons.filter(({ reason }) => reason !== STALE_GUARD);
  if (highRiskChanges.length > 0) {
    const byReason = [...Map.groupBy(highRiskChanges, ({ reason }) => reason)];
    const list = byReason.map(([reason, entries]) => `${reason} (${fileList([...new Set(entries.map(({ path }) => path))])})`);
    parts.push(
      `Stufe „hoch“: ${list.join('; ')}. Sirat in Alltagssprache sagen, was sich dort ändert.`,
    );
  }
  if (highRiskChanges.length < reasons.length) parts.push(`${STALE_GUARD}. Ihn aus einem Ordner auf aktuellem main ${startText(number)}`);
  if (highRiskChanges.length + decisions.length > 0) parts.push('Bei seinem Ja mergt Sirat selbst.');
  return parts.join('\n');
}

/**
 * Beobachtet einen Pull Request, bis er gemergt ist oder ein Mensch gebraucht wird. `github` kommt aus `createGitHub`,
 * `branch` aus branch.mjs; gemergt wird nur genau der Commit, dessen Prüfungen grün waren.
 */
export async function watchPullRequest({ number, github, branch, now, sleep, justCreated = false }) {
  const start = now();
  let updates = 0;
  let updatedSha = null;
  let mergeAttempts = 0;
  let refusal = 'Merge angenommen, aber ohne Wirkung';
  let errors = 0;
  let lastError = null;
  let stuck = 0;
  const end = (outcome, extra = {}) => ({ number, updates, outcome, ...extra });

  for (let first = true; now() - start < LIMITS.totalMs; first = false) {
    if (!first) await sleep(LIMITS.pollMs);
    try {
      const pr = await github.view(number);
      if (first && justCreated && now() - Date.parse(pr.createdAt) > LIMITS.newPullRequestMs) {
        return end('not-new');
      }
      const next = decide(pr);
      if (next.action === 'stop') {
        const { action: _action, outcome, ...details } = next;
        return end(outcome, outcome === 'merged' ? { byGuard: mergeAttempts > 0 } : details);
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
