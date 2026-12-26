// Prüf-Nachweis: nennt die nötigen Fachprüfer und schreibt ihre Ergebnisse als Kommentar an den Pull Request, wo der
// Merge-Wächter sie liest. Regeln und Form: .claude/hooks/lib/reviews.mjs.
//
// „Keine Blocker“ wird nur eingetragen, wenn das Protokoll einen Lauf des Prüfers in dieser Sitzung nach dem genannten
// Stand belegt. Was danach dazukam und ihn angeht, macht den Eintrag veraltet.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBranch } from '../../.claude/hooks/lib/branch.mjs';
import { LOCAL_RULES } from '../../.claude/hooks/lib/high-risk.mjs';
import { startText } from '../../.claude/hooks/lib/pr-merge.mjs';
import {
  LOCAL_REVIEWERS,
  fileList,
  formatProof,
  openReviews,
  readProofs,
  requiredReviews,
  reviewText,
} from '../../.claude/hooks/lib/reviews.mjs';

/** @import { ProofEntry, Reviewers } from '../../.claude/hooks/lib/reviews.mjs' */
const SELF = 'node tools/review-proof/cli.mjs';
export const USAGE = `Aufruf:
  ${SELF} plan                                        nötige Prüfer und der Stand, den sie prüfen
  ${SELF} post <PR> <Stand> <Prüfer>=ok|blocker …     Ergebnisse eintragen
  ${SELF} adopt <PR> <PR> …                           Nachweise aus Pull Requests übernehmen, die in diesem stecken`;

/** Ein Fehler, den der Aufrufer beheben kann; der Text sagt, wie. */
class Refusal extends Error {}

/**
 * @typedef {(args: string[], env?: Record<string, string>) => string} Git
 * @param {string} folder
 * @returns {Git}
 */
function gitIn(folder) {
  return (args, env = {}) =>
    execFileSync('git', args, {
      cwd: folder,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    }).trim();
}

/**
 * Der Ordner, wie er gerade ist, als loser Commit. Ist alles eingecheckt, ist es HEAD.
 * @param {Git} git
 */
function currentState(git) {
  if (git(['status', '--porcelain']) === '') return git(['rev-parse', 'HEAD']);
  const scratch = mkdtempSync(join(tmpdir(), 'flovu-review-proof-'));
  try {
    // Eine Kopie des Index, damit das Eigene unberührt bleibt.
    const index = { GIT_INDEX_FILE: join(scratch, 'index') };
    copyFileSync(
      resolve(git(['rev-parse', '--show-toplevel']), git(['rev-parse', '--git-path', 'index'])),
      index.GIT_INDEX_FILE,
    );
    git(['add', '--all'], index);
    const identity = [
      '-c',
      'user.name=review-proof',
      '-c',
      'user.email=review-proof@example.invalid',
      '-c',
      'commit.gpgsign=false',
    ];
    return git([
      ...identity,
      'commit-tree',
      git(['write-tree'], index),
      '-p',
      'HEAD',
      '-m',
      'state under review',
    ]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** @param {string[]} results */
function parseResults(results) {
  return results.map((result) => {
    const [, reviewer, verdict] = /^([a-z0-9-]+)=(ok|blocker)$/.exec(result) ?? [];
    if (reviewer === undefined)
      throw new Refusal(
        `„${result}“ nicht verstanden. Erlaubt: <Prüfer>=ok oder <Prüfer>=blocker, ohne Einzelheiten: Der Kommentar ist öffentlich.`,
      );
    if (LOCAL_REVIEWERS[reviewer] === undefined)
      throw new Refusal(
        `${reviewer} ist kein Prüfer. Bekannt: ${Object.keys(LOCAL_REVIEWERS).join(', ')}`,
      );
    return { reviewer, ok: verdict === 'ok' };
  });
}

/**
 * `session` ist die Kennung dieser Sitzung, wie sie im Protokoll steht, `github` kommt aus `createGitHub`, `runs` liefert
 * die Läufe (runs.mjs), `say` gibt Text aus. Ergebnis: Endcode.
 * @param {string[]} words
 * @param {{
 *   folder: string, session: string, github: import('../../.claude/hooks/lib/pr-merge.mjs').GitHub,
 *   runs: () => import('./runs.mjs').Run[], say: (text: string) => unknown
 * }} tools
 * @returns {Promise<number>}
 */
export async function reviewProof([command, ...args], { folder, session, github, runs, say }) {
  const git = gitIn(folder);
  const branch = createBranch(folder);
  const reviewers = LOCAL_REVIEWERS;
  const areas = LOCAL_RULES;

  async function plan() {
    const state = currentState(git);
    const changes = await branch.changes(await branch.base(state), state);
    if (changes.length === 0) {
      say('Keine Änderung gegenüber main. Ist das der richtige Ordner?');
      return;
    }
    const required = requiredReviews({ changes, reviewers, areas });
    say(`Stand: ${state}`);
    const unknown = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
    if (unknown.length > 0) say(`Git unbekannt, zählt aber mit: ${fileList(unknown)}`);
    if (required.length === 0) {
      say('Für diese Änderung ist kein Prüfer nötig.');
      return;
    }
    say(
      `Nötige Prüfer, jeder ohne Vorwissen auf diesem Stand:\n${required.map(({ reviewer, files }) => `- ${reviewer} (${fileList(files)})`).join('\n')}`,
    );
    say(
      `Aufheben; sobald es den Pull Request gibt, jedes … durch ok oder blocker ersetzen und ausführen:\n${SELF} post <PR> ${state} ${required.map(({ reviewer }) => `${reviewer}=…`).join(' ')}`,
    );
  }

  /** @param {string} number */
  async function headOf(number) {
    const { state, headRefOid } = await github.view(number);
    if (state !== 'OPEN') throw new Refusal(`Pull Request ${number} ist nicht offen.`);
    if (
      !(await branch.contains('HEAD', headRefOid)) &&
      !(await branch.contains(headRefOid, 'HEAD'))
    ) {
      throw new Refusal(
        `Pull Request ${number} steht auf ${headRefOid.slice(0, 8)}, und dieser Ordner passt nicht dazu. Erst git pull oder in den richtigen Ordner wechseln.`,
      );
    }
    return headRefOid;
  }

  /**
   * Schreibt die Einträge und sagt, was dem Wächter dann noch fehlt.
   * @param {string} number
   * @param {string} head
   * @param {ProofEntry[]} entries
   */
  async function publish(number, head, entries) {
    await github.comment(number, formatProof(entries));
    say('Eingetragen.');
    // Die eigenen dazu: Einen neuen Kommentar zeigt GitHub manchmal erst später.
    const all = [...readProofs(await github.comments(number)), ...entries];
    const trusted = await github.dependabotCommits(number);
    const open = await openReviews({
      branch,
      base: await branch.base(head),
      head,
      entries: all,
      trusted,
      reviewers,
      areas,
    });
    if (open.length > 0) say(`Noch offen: ${reviewText(open)}`);
    else
      say(
        `Der Nachweis ist vollständig. Hat der Wächter deswegen angehalten, ihn ${startText(number)}`,
      );
  }

  /** @param {string} name */
  function stateOf(name) {
    try {
      return git(['rev-parse', '--verify', '--end-of-options', `${name}^{commit}`]);
    } catch {
      throw new Refusal(
        `Den Stand „${name}“ gibt es hier nicht. Er steht in der Ausgabe von: ${SELF} plan`,
      );
    }
  }

  /**
   * @param {{ reviewer: string }[]} results
   * @param {string} state
   */
  function requireRuns(results, state) {
    if (results.length === 0) return;
    if (!session)
      throw new Refusal('Nur aus einer Claude-Sitzung: Sonst ist nicht belegbar, wer geprüft hat.');
    const since = Number(git(['show', '--no-patch', '--format=%ct', state])) * 1000;
    const log = runs();
    const unproven = results.filter(
      ({ reviewer }) =>
        !log.some(
          (run) =>
            run.reviewer === reviewer &&
            run.end !== null &&
            run.session === session &&
            Date.parse(run.start) >= since,
        ),
    );
    if (unproven.length === 0) return;
    const names = unproven.map(({ reviewer }) => reviewer).join(', ');
    throw new Refusal(
      `${names}: kein abgeschlossener Lauf in dieser Sitzung nach diesem Stand (nicht gestartet, noch nicht fertig, vor dem Stand oder nicht protokolliert). Erst „plan“, dann den Prüfer starten, dann eintragen.`,
    );
  }

  /**
   * Der Commit, unter dem das Ergebnis steht. Ein Stand von vor dem Einchecken wird zum Kopf des Pull Requests, wenn seither nichts dazukam.
   * @param {{ reviewer: string, ok: boolean }[]} results
   * @param {string} state
   * @param {string} head
   */
  async function reviewedCommit(results, state, head) {
    if (await branch.contains(head, state)) return state;
    const since = await branch.changes(
      await branch.expected(await branch.base(head), [state]),
      head,
    );
    // Ein Blocker nur, wenn gar nichts dazukam: Wo er behoben wurde, sagt die Zuordnung nicht.
    /** @type {Reviewers} */
    const involved = Object.fromEntries(
      results.map(({ reviewer, ok }) => [reviewer, ok ? reviewers[reviewer] : [{ paths: ['**'] }]]),
    );
    const unseen = requiredReviews({ changes: since, reviewers: involved, areas });
    if (unseen.length > 0) {
      const list = unseen.map(
        ({ reviewer, files }) => `${reviewer} hat das nicht gesehen: ${fileList(files)}`,
      );
      throw new Refusal(
        `${list.join('\n')}\nNur die letzte Runde zählt: den Prüfer auf dem jetzigen Stand laufen lassen und diesen eintragen. Einen Blocker, der weiter besteht, unter „HEAD“ eintragen.`,
      );
    }
    return head;
  }

  /** @param {string[]} args */
  async function post([number, name, ...rest]) {
    const results = parseResults(rest);
    const state = stateOf(name);
    const head = await headOf(number);
    requireRuns(
      results.filter(({ ok }) => ok),
      state,
    );
    const commit = await reviewedCommit(results, state, head);
    await publish(
      number,
      head,
      results.map((result) => ({ ...result, commit })),
    );
  }

  /** @param {string[]} args */
  async function adopt([number, ...sources]) {
    const head = await headOf(number);
    /** @type {ProofEntry[]} */
    const entries = [];
    for (const source of sources) {
      for (const entry of readProofs(await github.comments(source)))
        if (!entry.ok || (await branch.contains(head, entry.commit))) entries.push(entry);
    }
    if (entries.length === 0)
      throw new Refusal(
        'Nichts zu übernehmen: Dort steht kein Nachweis zu einem Commit, der in diesem Pull Request steckt.',
      );
    await publish(number, head, entries);
  }

  /** @param {string[]} list */
  const areNumbers = (list) => list.every((value) => /^[1-9]\d*$/.test(value));
  try {
    if (command === 'plan' && args.length === 0) await plan();
    else if (command === 'post' && args.length >= 3 && areNumbers(args.slice(0, 1)))
      await post(args);
    else if (command === 'adopt' && args.length >= 2 && areNumbers(args)) await adopt(args);
    else throw new Refusal(USAGE);
    return 0;
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    say(
      command === 'post' || command === 'adopt'
        ? `Nichts eingetragen. ${error.message}`
        : error.message,
    );
    return 2;
  }
}
