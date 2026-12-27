import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GUARD_FILES,
  LIMITS,
  createGitHub,
  decide,
  draftText,
  heldText,
  pullRequestFromHook,
  redText,
  watchPullRequest,
} from '../lib/pr-merge.mjs';
import { formatProof } from '../lib/reviews.mjs';
import { newFolder, removeFolders } from './throwaway-repo.mjs';

afterEach(removeFolders);

const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));
const URL_12 = 'https://github.com/sirat111/Flovu/pull/12';

const check = (name, conclusion, extra = {}) => ({
  __typename: 'CheckRun',
  workflowName: 'CI',
  name,
  status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
  conclusion: conclusion ?? '',
  startedAt: '2026-01-01T10:00:00Z',
  ...extra,
});
const GATES = [
  check('merge-gate', 'SUCCESS'),
  check('e2e-gate', 'SUCCESS', { workflowName: 'E2E' }),
];
const pull = (extra = {}) => ({
  number: 12,
  state: 'OPEN',
  isDraft: false,
  isCrossRepository: false,
  baseRefName: 'main',
  headRefOid: 'a'.repeat(40),
  mergeStateStatus: 'CLEAN',
  createdAt: '2026-01-01T10:00:00Z',
  statusCheckRollup: GATES,
  ...extra,
});

describe('decide', () => {
  it('mergt, wenn beide Tore und alle übrigen Prüfungen grün oder übersprungen sind', () => {
    const rollup = [...GATES, check('publish', 'SKIPPED'), check('check', 'SUCCESS')];
    expect(decide(pull({ statusCheckRollup: rollup })).action).toBe('merge');
  });

  it.each(['merge-gate', 'e2e-gate'])('wartet, solange %s noch nicht erschienen ist', (missing) => {
    const rollup = GATES.filter((c) => c.name !== missing);
    expect(decide(pull({ statusCheckRollup: rollup })).action).toBe('wait');
  });

  it('wartet ohne jede Prüfung', () => {
    expect(decide(pull({ statusCheckRollup: [] })).action).toBe('wait');
    expect(decide(pull({ statusCheckRollup: null })).action).toBe('wait');
  });

  it('gilt nicht als grün, wenn ein Tor nur übersprungen wurde', () => {
    const rollup = [check('merge-gate', 'SKIPPED'), GATES[1]];
    expect(decide(pull({ statusCheckRollup: rollup })).action).toBe('wait');
  });

  it('wartet auf eine Prüfung, die GitHub nicht verlangt', () => {
    const rollup = [...GATES, check('check-server', null, { workflowName: 'Server' })];
    expect(decide(pull({ statusCheckRollup: rollup })).action).toBe('wait');
  });

  it.each(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'])(
    'hält bei %s an, auch wenn die Tore grün sind',
    (conclusion) => {
      const rollup = [...GATES, check('check-server', conclusion, { workflowName: 'Server' })];
      expect(decide(pull({ statusCheckRollup: rollup }))).toMatchObject({
        action: 'stop',
        outcome: 'red',
        failed: ['check-server'],
      });
    },
  );

  it('zählt bei wiederholten Läufen nur den neuesten', () => {
    const later = { startedAt: '2026-01-01T11:00:00Z' };
    const greenAgain = [
      check('merge-gate', 'FAILURE'),
      check('merge-gate', 'SUCCESS', later),
      GATES[1],
    ];
    expect(decide(pull({ statusCheckRollup: greenAgain })).action).toBe('merge');
    const redAgain = [check('merge-gate', 'FAILURE', later), ...GATES];
    expect(decide(pull({ statusCheckRollup: redAgain })).outcome).toBe('red');
  });

  it('versteht auch einfache Statusmeldungen', () => {
    const status = (state) => ({ __typename: 'StatusContext', context: 'extern', state });
    const withStatus = (state) =>
      decide(pull({ statusCheckRollup: [...GATES, status(state)] })).action;
    expect(withStatus('SUCCESS')).toBe('merge');
    expect(withStatus('PENDING')).toBe('wait');
    expect(withStatus('ERROR')).toBe('stop');
  });

  it.each([
    ['draft', { isDraft: true }],
    ['other-base', { baseRefName: 'feat/x' }],
    ['fork', { isCrossRepository: true }],
    ['closed', { state: 'CLOSED' }],
    ['merged', { state: 'MERGED' }],
    ['conflict', { mergeStateStatus: 'DIRTY' }],
  ])('hält an: %s', (outcome, extra) => {
    expect(decide(pull(extra))).toMatchObject({ action: 'stop', outcome });
  });

  it('holt main herein, wenn der Zweig zurückliegt, aber nicht bei roter Prüfung', () => {
    expect(decide(pull({ mergeStateStatus: 'BEHIND' })).action).toBe('update');
    const red = [check('merge-gate', 'FAILURE')];
    expect(decide(pull({ mergeStateStatus: 'BEHIND', statusCheckRollup: red })).outcome).toBe(
      'red',
    );
  });

  it.each(['BLOCKED', 'UNKNOWN', 'UNSTABLE'])(
    'mergt nicht bei %s trotz grüner Prüfungen',
    (status) => {
      expect(decide(pull({ mergeStateStatus: status }))).toMatchObject({
        action: 'wait',
        green: true,
      });
    },
  );
});

describe('decide bei einem Entwurf', () => {
  const draft = (extra = {}) => pull({ isDraft: true, mergeStateStatus: 'BLOCKED', ...extra });

  it('wartet, solange Prüfungen laufen, und holt main nicht herein', () => {
    expect(decide(draft({ statusCheckRollup: [] }))).toEqual({ action: 'wait', green: false });
    const running = { statusCheckRollup: [check('check', null)], mergeStateStatus: 'BEHIND' };
    expect(decide(draft(running)).action).toBe('wait');
  });

  it('meldet eine rote Prüfung mit Namen, sobald sie da ist', () => {
    const rollup = [check('check', 'FAILURE'), check('e2e', null, { workflowName: 'E2E' })];
    expect(decide(draft({ statusCheckRollup: rollup }))).toEqual({
      action: 'stop',
      outcome: 'red',
      failed: ['check'],
      draft: true,
    });
  });

  it.each(['CLEAN', 'BLOCKED', 'BEHIND', 'DRAFT'])('mergt ihn auch grün nie (%s)', (status) => {
    expect(decide(draft({ mergeStateStatus: status }))).toEqual({
      action: 'stop',
      outcome: 'draft',
    });
  });

  it('meldet einen Konflikt mit main: Dann startet GitHub keine Prüfung', () => {
    const conflict = { mergeStateStatus: 'DIRTY', statusCheckRollup: [] };
    expect(decide(draft(conflict))).toMatchObject({ outcome: 'conflict' });
  });

  it('erkennt den Konflikt auch, wenn GitHub als Zustand nur den Entwurf nennt', () => {
    const conflict = { mergeStateStatus: 'DRAFT', mergeable: 'CONFLICTING', statusCheckRollup: [] };
    expect(decide(draft(conflict))).toMatchObject({ outcome: 'conflict' });
  });

  it('nennt übersprungene Prüfungen: Übersprungen ist nicht geprüft', () => {
    const rollup = [...GATES, check('check', 'SUCCESS'), check('e2e', 'SKIPPED')];
    expect(decide(draft({ statusCheckRollup: rollup }))).toEqual({
      action: 'stop',
      outcome: 'draft',
      skipped: ['e2e'],
    });
  });
});

describe('pullRequestFromHook', () => {
  const hook = (command, stdout = '', stderr = '', tool = 'Bash') => ({
    tool_name: tool,
    tool_input: { command },
    tool_response: { stdout, stderr },
  });

  it.each([
    'gh pr create --fill',
    'git push -u origin x && gh pr create --title "a" --body "b"',
    'GH_PROMPT_DISABLED=1 gh pr create --fill',
    'url=$(gh pr create --fill); echo $url',
    'if git push; then gh pr create --fill; fi',
    'gh pr new --fill',
    'gh pr -R sirat111/Flovu create --fill',
    'gh -R sirat111/Flovu pr create --fill',
    'gh --repo=sirat111/Flovu pr create --fill',
  ])('erkennt %s', (command) => {
    expect(pullRequestFromHook(hook(command, `${URL_12}\n`))).toEqual({
      number: 12,
      created: true,
    });
  });

  it.each([
    'cd "C:\\ordner\\"; gh pr create --fill',
    'gh pr create --title x --body "Siehe `"pnpm onboard --dry-run`""',
    '$url = gh pr create --fill; $url',
    'git push; if ($?) { gh pr create --draft --fill }',
    '$url=gh pr create --fill',
    '$url = gh.exe pr create --fill',
    'if($?){gh pr create --fill}',
    'if ($ok) { git push } else { gh pr create --fill }',
  ])('erkennt in PowerShell %s', (command) => {
    expect(pullRequestFromHook(hook(command, URL_12, '', 'PowerShell'))).toEqual({
      number: 12,
      created: true,
    });
  });

  it('meldet eine Freigabe, deren Bestätigung in der Ausgabe fehlt', () => {
    const command = 'gh pr ready 12 2>$null; gh pr view 12 --json url';
    expect(pullRequestFromHook(hook(command, URL_12))).toEqual({ unclear: true });
  });

  it('erkennt das Freigeben eines Entwurfs', () => {
    const out = '✓ Pull request sirat111/Flovu#12 is marked as "ready for review"';
    expect(pullRequestFromHook(hook('gh pr ready 12', '', out))).toEqual({
      number: 12,
      created: false,
    });
  });

  it.each([
    ['gh pr view 12', URL_12],
    ['gh pr list', URL_12],
    ['gh pr ready 12 --undo', 'Pull request sirat111/Flovu#12 is converted to "draft"'],
    ['gh pr create --help', 'usage'],
    ['gh pr create --dry-run --fill', 'would have'],
    ['echo "gh pr create"', URL_12],
    ["cat > test.mjs <<'EOF'\nit.each([\n  gh pr create --fill\n])\nEOF", ''],
    ['git commit -m "docs: gh pr create (gh pr create)"', URL_12],
    ['gh pr create --repo anderer/ort --fill', 'https://github.com/anderer/ort/pull/12'],
    ['', ''],
  ])('übergeht %s', (command, output) => {
    expect(pullRequestFromHook(hook(command, output))).toBeNull();
  });

  it('erkennt das Freigeben auch in einer Schleife von PowerShell', () => {
    const out = 'sirat111/Flovu#12 is marked as "ready for review"';
    const command = '12 | ForEach-Object { gh pr ready $_ }';
    expect(pullRequestFromHook(hook(command, out, '', 'PowerShell'))).toEqual({
      number: 12,
      created: false,
    });
  });

  it('übergeht das Zurücknehmen einer Freigabe, auch wenn die Ausgabe eine andere Nummer nennt', () => {
    const out = 'sirat111/Flovu#7 is marked as "ready for review"';
    expect(pullRequestFromHook(hook('gh pr ready --undo 5; gh pr view 7', out))).toBeNull();
  });

  it('rät nicht, wenn keine oder mehrere Nummern in der Ausgabe stehen', () => {
    expect(pullRequestFromHook(hook('gh pr create --fill', ''))).toEqual({ unclear: true });
    const two = `${URL_12}\nhttps://github.com/sirat111/Flovu/pull/13`;
    expect(pullRequestFromHook(hook('gh pr create --fill; gh pr list', two))).toEqual({
      unclear: true,
    });
  });
});

// GitHub am Ersatz: `views` sind die aufeinanderfolgenden Antworten, die letzte bleibt stehen.
const changed = (path) => ({ path, previous: null, status: 'modified', changes: 1, patch: null });
function fakeGitHub(
  views,
  {
    files = ['apps/api/src/server.ts'],
    mergeErrors = [],
    mainRules = {},
    mainReviewers = {},
    comments = [],
    dependabotCommits = [],
    manifests = {},
    outdated = [],
  } = {},
) {
  const calls = [];
  let index = 0;
  return {
    calls,
    async view() {
      const next = views[Math.min(index, views.length - 1)];
      index += 1;
      if (next instanceof Error) throw next;
      return next;
    },
    async files() {
      calls.push('files');
      return files.map(changed);
    },
    async rulesOnMain() {
      if (mainRules instanceof Error) throw mainRules;
      return mainRules;
    },
    async reviewersOnMain() {
      return mainReviewers;
    },
    async comments() {
      return comments;
    },
    async dependabotCommits() {
      return dependabotCommits;
    },
    async manifest(ref, path) {
      return manifests[`${ref.slice(0, 4)}:${path}`] ?? '{}';
    },
    async outdatedGuardFiles() {
      return outdated;
    },
    async merge(number, sha) {
      calls.push(`merge ${number} ${sha.slice(0, 4)}`);
      const error = mergeErrors.shift();
      if (error) throw error;
    },
    async update(number, sha) {
      calls.push(`update ${number} ${sha.slice(0, 4)}`);
    },
  };
}
// Der Zweig am Ersatz: `changes` ist, was er gegenüber main ändert, `since`, was nach dem geprüften Commit dazukam.
const line = (path, added = ['x'], removed = []) => ({ path, added, removed });
function fakeBranch({
  changes = [],
  since = changes,
  before = [],
  after = before,
  error = null,
} = {}) {
  return {
    async fetchBase() {
      if (error) throw error;
      return 'base';
    },
    expected: async (_base, commits) => (commits.length === 0 ? 'base' : 'reviewed'),
    changes: async (from) => (from === 'base' ? changes : since),
    contains: async () => true,
    questions: async (commit) => (commit === 'base' ? before : after),
  };
}
function watch(github, options = {}) {
  let clock = Date.parse('2026-01-01T10:01:00Z');
  return watchPullRequest({
    number: 12,
    github,
    branch: fakeBranch(),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    ...options,
  });
}
const PENDING = pull({ statusCheckRollup: [], mergeStateStatus: 'BLOCKED' });
const MERGED = pull({ state: 'MERGED' });

describe('watchPullRequest', () => {
  it('wartet auf Grün, mergt genau den geprüften Stand und bestätigt den Merge', async () => {
    const github = fakeGitHub([PENDING, PENDING, pull(), MERGED]);
    expect(await watch(github)).toMatchObject({ outcome: 'merged', byGuard: true });
    expect(github.calls).toEqual(['files', 'merge 12 aaaa']);
  });

  it('meldet keinen eigenen Merge, wenn jemand anderes gemergt hat', async () => {
    const github = fakeGitHub([PENDING, MERGED]);
    expect(await watch(github)).toMatchObject({ outcome: 'merged', byGuard: false });
  });

  it('mergt nie bei Rot', async () => {
    const github = fakeGitHub([PENDING, pull({ statusCheckRollup: [check('check', 'FAILURE')] })]);
    expect((await watch(github)).outcome).toBe('red');
    expect(github.calls).toEqual([]);
  });

  it('wartet bei einem Entwurf auf das Ergebnis der Prüfungen und mergt nie', async () => {
    const running = pull({ isDraft: true, statusCheckRollup: [] });
    const green = fakeGitHub([running, running, pull({ isDraft: true })]);
    expect(await watch(green, { justCreated: true })).toMatchObject({
      outcome: 'draft',
      head: 'a'.repeat(40),
    });
    expect(green.calls).toEqual([]);
    const failed = pull({ isDraft: true, statusCheckRollup: [check('check', 'FAILURE')] });
    const red = fakeGitHub([running, failed]);
    expect(await watch(red)).toMatchObject({
      outcome: 'red',
      failed: ['check'],
      draft: true,
      head: 'a'.repeat(40),
    });
    expect(red.calls).toEqual([]);
  });

  it('mergt auch dann nicht, wenn der Entwurf währenddessen freigegeben wird', async () => {
    // Das Freigeben startet einen eigenen Wächter; zwei würden denselben Pull Request mergen und zweimal wecken.
    const github = fakeGitHub([pull({ isDraft: true, statusCheckRollup: [] }), pull()]);
    expect((await watch(github)).outcome).toBe('released');
    expect(github.calls).toEqual([]);
  });

  it.each([
    ['.github/workflows/ci.yml', 'Prüfregeln'],
    ['.claude/hooks/lib/high-risk-paths.json', 'Prüfregeln'],
    ['packages/db/migrations/0099_new.sql', 'Datenbank und Mandantentrennung'],
  ])('überlässt den Merge Sirat, wenn %s geändert ist', async (path, reason) => {
    const github = fakeGitHub([pull()], { files: ['docs/a.md', path] });
    expect(await watch(github)).toMatchObject({
      outcome: 'protected',
      reasons: [{ path, reason }],
    });
    expect(github.calls).toEqual(['files']);
  });

  it('mergt reine Doku weiter von selbst', async () => {
    const github = fakeGitHub([pull(), MERGED], { files: ['docs/a.md', 'README.md'] });
    expect((await watch(github)).outcome).toBe('merged');
  });

  it('beachtet auch die Liste auf main, damit ein Zweig sie nicht für sich selbst lockert', async () => {
    const github = fakeGitHub([pull()], {
      files: ['apps/x.ts'],
      mainRules: { Geld: ['apps/x.ts'] },
    });
    expect(await watch(github)).toMatchObject({
      outcome: 'protected',
      reasons: [{ reason: 'Geld' }],
    });
  });

  it('mergt nicht, solange die Liste auf main nicht lesbar ist', async () => {
    const github = fakeGitHub([pull()], { mainRules: new Error('Netz weg') });
    expect(await watch(github)).toMatchObject({ outcome: 'github-error', detail: 'Netz weg' });
    expect(github.calls.filter((call) => call.startsWith('merge'))).toEqual([]);
  });

  it.each(['package.json', 'packages/db/package.json'])('vergleicht %s mit main', async (path) => {
    const files = [path, 'pnpm-lock.yaml'];
    const on = (main, branch) => ({ [`main:${path}`]: main, [`aaaa:${path}`]: branch });
    const same = fakeGitHub([pull(), MERGED], { files, manifests: on('{"a":"1"}', '{"a":"1"}') });
    expect((await watch(same)).outcome).toBe('merged');
    const other = fakeGitHub([pull()], { files, manifests: on('{"a":"1"}', '{"a":"2"}') });
    expect(await watch(other)).toMatchObject({ outcome: 'protected', reasons: [{ path }] });
  });

  it('mergt nicht, wenn er selbst in einer anderen Fassung läuft als auf main', async () => {
    const path = '.claude/hooks/lib/high-risk.mjs';
    const github = fakeGitHub([pull()], { files: ['docs/a.md'], outdated: [path] });
    expect(await watch(github)).toMatchObject({ outcome: 'protected', reasons: [{ path }] });
    expect(github.calls).toEqual(['files']);
  });

  it('holt main herein und wartet dann auf den neuen Lauf', async () => {
    const fresh = { headRefOid: 'b'.repeat(40) };
    const github = fakeGitHub([
      pull({ mergeStateStatus: 'BEHIND' }),
      pull({ ...fresh, statusCheckRollup: [], mergeStateStatus: 'BLOCKED' }),
      pull(fresh),
      MERGED,
    ]);
    expect(await watch(github)).toMatchObject({ outcome: 'merged', updates: 1 });
    expect(github.calls).toEqual(['update 12 aaaa', 'files', 'merge 12 bbbb']);
  });

  it('gibt nach fünf Aktualisierungen auf, statt endlos Läufe zu starten', async () => {
    const behind = [...'abcdef'].map((c) =>
      pull({ mergeStateStatus: 'BEHIND', headRefOid: c.repeat(40) }),
    );
    const github = fakeGitHub(behind);
    expect((await watch(github)).outcome).toBe('always-behind');
    expect(github.calls).toHaveLength(5);
  });

  it('aktualisiert denselben Stand nur einmal, während GitHub noch den alten zeigt', async () => {
    const behind = pull({ mergeStateStatus: 'BEHIND' });
    const github = fakeGitHub([
      behind,
      behind,
      behind,
      pull({ headRefOid: 'b'.repeat(40) }),
      MERGED,
    ]);
    expect(await watch(github)).toMatchObject({ outcome: 'merged', updates: 1 });
  });

  it('übersteht kurze Netzfehler, meldet aber anhaltende', async () => {
    const offline = new Error('offline');
    const shortly = fakeGitHub([offline, offline, pull(), MERGED]);
    expect((await watch(shortly)).outcome).toBe('merged');
    expect((await watch(fakeGitHub([offline]))).outcome).toBe('github-error');
  });

  it('meldet einen abgelehnten Merge, statt ihn endlos zu wiederholen', async () => {
    const refused = () => new Error('refused');
    const github = fakeGitHub([pull()], { mergeErrors: [refused(), refused(), refused()] });
    expect(await watch(github)).toMatchObject({ outcome: 'merge-refused', detail: 'refused' });
  });

  it('wiederholt auch einen angenommenen, aber wirkungslosen Merge höchstens dreimal', async () => {
    const github = fakeGitHub([pull()]);
    expect((await watch(github)).outcome).toBe('merge-refused');
    expect(github.calls.filter((call) => call.startsWith('merge'))).toHaveLength(3);
  });

  it('erkennt einen Merge, dessen Antwort verloren ging', async () => {
    const github = fakeGitHub([pull(), MERGED], { mergeErrors: [new Error('timeout')] });
    expect(await watch(github)).toMatchObject({ outcome: 'merged', byGuard: true });
  });

  it('meldet, wenn GitHub trotz Grün dauerhaft sperrt', async () => {
    expect((await watch(fakeGitHub([pull({ mergeStateStatus: 'BLOCKED' })]))).outcome).toBe(
      'stuck',
    );
  });

  it('endet mit einer Meldung, wenn die Prüfung nie fertig wird', async () => {
    expect((await watch(fakeGitHub([PENDING]))).outcome).toBe('timeout');
    // Wird es erst kurz vor Schluss grün und klappt dann etwas nicht, liegt es nicht an der CI.
    const late = fakeGitHub([...Array(LIMITS.totalMs / LIMITS.pollMs - 5).fill(PENDING), pull()]);
    const failing = fakeBranch({ error: new Error('git fetch: Netz weg') });
    expect(await watch(late, { branch: failing })).toMatchObject({
      outcome: 'github-error',
      detail: 'git fetch: Netz weg',
    });
  });

  it('fasst nach dem Erstellen nur einen frischen Pull Request an', async () => {
    const github = fakeGitHub([pull({ createdAt: '2025-12-01T10:00:00Z' })]);
    expect((await watch(github, { justCreated: true })).outcome).toBe('not-new');
    expect(github.calls).toEqual([]);
  });
});

describe('watchPullRequest vor dem Merge', () => {
  const SOURCE = line('tools/numbers/numbers.mjs');
  const proof = (ok = true) =>
    formatProof([{ reviewer: 'code-reviewer', ok, commit: 'c'.repeat(40) }]);
  const attempt = async ({
    comments = [],
    dependabotCommits = [],
    mainReviewers = {},
    ...state
  }) => {
    const github = fakeGitHub(state.error ? [pull()] : [pull(), MERGED], {
      files: [],
      comments,
      dependabotCommits,
      mainReviewers,
    });
    const result = await watch(github, { branch: fakeBranch(state) });
    if (result.outcome !== 'merged')
      expect(github.calls.filter((call) => call.startsWith('merge'))).toEqual([]);
    return result;
  };

  it('mergt nicht ohne Nachweis und nennt den fehlenden Prüfer', async () => {
    expect(await attempt({ changes: [SOURCE] })).toMatchObject({
      outcome: 'unreviewed',
      reviews: [{ reviewer: 'code-reviewer', problem: 'missing', files: [SOURCE.path] }],
    });
  });

  it('mergt mit frischem Nachweis', async () => {
    expect(
      await attempt({ changes: [SOURCE], since: [], comments: ['Hallo', proof()] }),
    ).toMatchObject({ outcome: 'merged' });
    expect(
      await attempt({ changes: [SOURCE], since: [line('docs/x.md')], comments: [proof()] }),
    ).toMatchObject({ outcome: 'merged' });
  });

  it('mergt nicht, wenn nach dem geprüften Commit noch Quellcode dazukam', async () => {
    expect(
      await attempt({ changes: [SOURCE], since: [SOURCE], comments: [proof()] }),
    ).toMatchObject({
      outcome: 'unreviewed',
      reviews: [{ reviewer: 'code-reviewer', problem: 'outdated' }],
    });
  });

  it('mergt nicht bei offenem Blocker', async () => {
    expect(await attempt({ changes: [SOURCE], since: [], comments: [proof(false)] })).toMatchObject(
      {
        outcome: 'unreviewed',
        reviews: [{ reviewer: 'code-reviewer', problem: 'blocker' }],
      },
    );
  });

  it('mergt reine Doku ohne Nachweis', async () => {
    expect(await attempt({ changes: [line('docs/a.md'), line('README.md')] })).toMatchObject({
      outcome: 'merged',
    });
  });

  it('beachtet auch die Zuordnung auf main, damit ein Zweig sie nicht für sich selbst lockert', async () => {
    const mainReviewers = { 'a11y-architect': [{ paths: ['docs/**'] }] };
    expect(await attempt({ changes: [line('docs/a.md')], mainReviewers })).toMatchObject({
      outcome: 'unreviewed',
      reviews: [{ reviewer: 'a11y-architect' }],
    });
  });

  it('verlangt für Commits von Dependabot keinen Nachweis, für alles danach schon', async () => {
    const dependabotCommits = ['d'.repeat(40)];
    expect(
      await attempt({ changes: [line('package.json')], since: [], dependabotCommits }),
    ).toMatchObject({ outcome: 'merged' });
    expect(
      await attempt({ changes: [line('package.json')], since: [SOURCE], dependabotCommits }),
    ).toMatchObject({
      outcome: 'unreviewed',
      reviews: [{ reviewer: 'code-reviewer', files: [SOURCE.path] }],
    });
  });

  it('mergt nicht, wenn eine offene Frage still beantwortet wird, auch bei reiner Doku', async () => {
    const question = { path: 'docs/open-questions.md', text: 'Q69 · Bestellnummern?' };
    expect(await attempt({ before: [question], after: [] })).toMatchObject({
      outcome: 'protected',
      decisions: [{ path: question.path }],
    });
  });

  it('mergt nicht, wenn ein ADR neu als angenommen dasteht', async () => {
    const adr = line('docs/decisions/0077-x.md', ['- **Status:** angenommen (Sirat, 2026-12-24)']);
    expect(await attempt({ changes: [adr] })).toMatchObject({
      outcome: 'protected',
      decisions: [{ path: adr.path }],
    });
  });

  it('mergt nicht, solange der Zweig nicht lesbar ist', async () => {
    expect(await attempt({ error: new Error('git fetch: Netz weg') })).toMatchObject({
      outcome: 'github-error',
      detail: 'git fetch: Netz weg',
    });
  });

  it('sagt alles auf einmal: erst die Prüfer, dann was Sirat entscheidet', () => {
    const text = heldText({
      number: 12,
      outcome: 'protected',
      reasons: [{ reason: 'Geld', path: 'a.ts' }],
      decisions: [
        { path: 'docs/decisions/0077-x.md', text: '„Status: angenommen (Sirat, 2026-12-24)“' },
      ],
      reviews: [{ reviewer: 'code-reviewer', problem: 'blocker' }],
    });
    const parts = [
      'code-reviewer: Blocker offen',
      '„Status: angenommen (Sirat, 2026-12-24)“ (docs/decisions/0077-x.md)',
      'Geld (a.ts)',
    ];
    const positions = parts.map((part) => text.indexOf(part));
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
    expect(positions).not.toContain(-1);
  });

  it('sagt bei einem Blocker, dass er erst behoben werden muss, und bei Entscheidungen auch den Weg zurück', () => {
    const reviews = [{ reviewer: 'code-reviewer', problem: 'blocker' }];
    expect(
      heldText({ number: 12, outcome: 'unreviewed', reasons: [], decisions: [], reviews }),
    ).toContain('Blocker offen (beheben, einchecken, erneut prüfen)');
    const decisions = Array.from({ length: 30 }, (_, i) => ({
      path: 'docs/decisions/0077-x.md',
      text: `„Satz ${i} (Sirat, 2026-12-24)“`,
    }));
    const text = heldText({
      number: 12,
      outcome: 'protected',
      reasons: [],
      decisions,
      reviews: [],
    });
    expect(text).toContain('und 20 weitere');
    expect(text).toContain('Stimmt etwas nicht');
    expect(text).toContain('node .claude/hooks/pr-merge-guard.mjs 12');
  });

  it('schickt niemanden zu Sirat, nur weil der Wächter veraltet ist', async () => {
    const github = fakeGitHub([pull()], {
      files: ['docs/a.md'],
      outdated: ['.claude/hooks/lib/high-risk.mjs'],
    });
    const text = heldText(await watch(github));
    expect(text).toContain('Der Wächter läuft nicht in der Fassung von main');
    expect(text).toContain('node .claude/hooks/pr-merge-guard.mjs 12');
    expect(text).not.toContain('Sirat');
    // Auch neben anderem: Der alte Wächter kennt womöglich nicht jeden Grund.
    const both = fakeGitHub([pull()], {
      files: ['deploy/x.sh'],
      outdated: ['.claude/hooks/lib/high-risk.mjs'],
    });
    expect(heldText(await watch(both))).toMatch(
      /Der Wächter läuft nicht in der Fassung von main[^]*Bei seinem Ja mergt Sirat selbst/,
    );
  });

  it('nennt beim Übergang den Weg zum Nachweis', () => {
    const text = heldText({
      number: 12,
      outcome: 'unreviewed',
      reasons: [],
      decisions: [],
      reviews: [{ reviewer: 'code-reviewer', problem: 'missing', files: ['a.ts'] }],
    });
    expect(text).toContain('node tools/review-proof/cli.mjs plan');
    expect(text).toContain('node .claude/hooks/pr-merge-guard.mjs 12');
    expect(text).not.toContain('Stufe');
  });
});

describe('createGitHub', () => {
  const sha = 'c'.repeat(40);
  function recorded(answer = '') {
    const calls = [];
    const github = createGitHub(async (...args) => {
      calls.push(args.join(' '));
      return answer;
    });
    return { calls, github };
  }

  it('mergt als Merge-Commit und nur, wenn der Zweig noch auf dem geprüften Commit steht', async () => {
    const { calls, github } = recorded();
    await github.merge(12, sha);
    expect(calls).toEqual([`pr merge 12 --repo sirat111/Flovu --merge --match-head-commit ${sha}`]);
  });

  it('holt main nur in den erwarteten Stand des Zweigs', async () => {
    const { calls, github } = recorded();
    await github.update(12, sha);
    expect(calls).toEqual([
      `api --method PUT repos/sirat111/Flovu/pulls/12/update-branch -f expected_head_sha=${sha}`,
    ]);
  });

  it('liest alle Seiten der Dateiliste mit altem Ort, Art der Änderung und Inhalt des Codes', async () => {
    const line = {
      path: 'b.yml',
      previous: '.github/b.yml',
      status: 'renamed',
      changes: 0,
      patch: null,
    };
    const { calls, github } = recorded(`${JSON.stringify(line)}\n${JSON.stringify(line)}\n`);
    expect(await github.files(12)).toEqual([line, line]);
    for (const part of [
      '--paginate',
      '.previous_filename',
      '.status',
      '.changes',
      '.patch',
      '[jt]sx?$',
    ]) {
      expect(calls[0]).toContain(part);
    }
  });

  const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64');

  it('liest die Liste auf main; fehlt sie dort noch, gilt nur die eigene', async () => {
    const { calls, github } = recorded(encoded({ Geld: ['a.ts'] }));
    expect(await github.rulesOnMain()).toEqual({ Geld: ['a.ts'] });
    expect(calls[0]).toContain('contents/.claude/hooks/lib/high-risk-paths.json?ref=main');
    const failing = (message) =>
      createGitHub(async () => {
        throw new Error(message);
      });
    expect(await failing('gh: Not Found (HTTP 404)').rulesOnMain()).toEqual({});
    await expect(failing('gh: Bad Gateway (HTTP 502)').rulesOnMain()).rejects.toThrow('502');
  });

  it('liest nur Kommentare des Repo-Inhabers: Das Repo ist öffentlich, kommentieren kann jeder', async () => {
    const { calls, github } = recorded(
      `${JSON.stringify('eins\nzwei')}\n${JSON.stringify('drei')}\n`,
    );
    expect(await github.comments(12)).toEqual(['eins\nzwei', 'drei']);
    for (const part of [
      '--paginate',
      'issues/12/comments',
      'select(.author_association == "OWNER")',
    ])
      expect(calls[0]).toContain(part);
  });

  it('erkennt Commits von Dependabot an Konto und Signatur, nicht am frei setzbaren Namen', async () => {
    const { calls, github } = recorded(`${sha}\n`);
    expect(await github.dependabotCommits(12)).toEqual([sha]);
    for (const part of [
      '--paginate',
      'pulls/12/commits',
      '.author.login == "dependabot[bot]"',
      '.committer.login == "web-flow"',
      '.commit.verification.verified',
    ])
      expect(calls[0]).toContain(part);
  });

  it('schreibt einen Kommentar an den Pull Request', async () => {
    const { calls, github } = recorded();
    await github.comment(12, 'Text');
    expect(calls).toEqual(['pr comment 12 --repo sirat111/Flovu --body Text']);
  });

  it('liest die Zuordnung der Prüfer auf main', async () => {
    const { calls, github } = recorded(encoded({ 'code-reviewer': [] }));
    expect(await github.reviewersOnMain()).toEqual({ 'code-reviewer': [] });
    expect(calls[0]).toContain('contents/.claude/hooks/lib/reviewers.json?ref=main');
  });

  it('liest Skripte und fremde Pakete eines Stands, unabhängig von ihren Fassungen', async () => {
    const manifest = {
      scripts: { check: 'x' },
      dependencies: { zod: '4', '@fluvo/core': 'workspace:*' },
      devDependencies: { vite: '1' },
    };
    const { calls, github } = recorded(encoded(manifest));
    expect(JSON.parse(await github.manifest(sha, 'packages/db/package.json'))).toEqual({
      scripts: { check: 'x' },
      packages: ['vite', 'zod'],
    });
    expect(calls[0]).toContain(`contents/packages/db/package.json?ref=${sha}`);
    const missing = createGitHub(async () => {
      throw new Error('gh: Not Found (HTTP 404)');
    });
    expect(JSON.parse(await missing.manifest(sha, 'packages/new/package.json'))).toEqual({
      scripts: {},
      packages: [],
    });
  });

  it('kennt jede Datei, aus der er besteht', () => {
    const root = join(HOOKS, '..', '..');
    const imported = new Set(['.claude/hooks/pr-merge-guard.mjs']);
    for (const path of imported) {
      const source = readFileSync(join(root, path), 'utf8');
      for (const [, target] of source.matchAll(/from '(\.[^']+)'/g))
        imported.add(join(dirname(path), target).replaceAll('\\', '/'));
    }
    expect(GUARD_FILES.toSorted()).toEqual([...imported].toSorted());
  });

  it('vergleicht die eigenen Dateien mit main, unabhängig vom Zeilenende', async () => {
    const own = (path) =>
      readFileSync(join(HOOKS, '..', '..', path), 'utf8').replaceAll('\r\n', '\n');
    const served = (change) =>
      createGitHub(async (_api, url) => {
        const path = url.replace(/^.*\/contents\/|\?ref=main$/g, '');
        return Buffer.from(change(path, own(path))).toString('base64');
      });
    expect(
      await served((_path, text) => text.replaceAll('\n', '\r\n')).outdatedGuardFiles(),
    ).toEqual([]);
    const other = served((path, text) => (path.endsWith('high-risk.mjs') ? `${text}// neu` : text));
    expect(await other.outdatedGuardFiles()).toEqual(['.claude/hooks/lib/high-risk.mjs']);
    const missing = createGitHub(async () => {
      throw new Error('gh: Not Found (HTTP 404)');
    });
    expect(await missing.outdatedGuardFiles()).toContain('.claude/hooks/pr-merge-guard.mjs');
  });

  it('merkt, dass er veraltet ist, auch wenn der Ordner nach seinem Start nachgezogen wurde', async () => {
    const folder = newFolder('flovu-guard-');
    cpSync(join(HOOKS, 'lib'), join(folder, '.claude/hooks/lib'), { recursive: true });
    for (const file of ['lib.mjs', 'pr-merge-guard.mjs'])
      cpSync(join(HOOKS, file), join(folder, '.claude/hooks', file));
    const running = await import(
      pathToFileURL(join(folder, '.claude/hooks/lib/pr-merge.mjs')).href
    );
    const updated = '.claude/hooks/lib/high-risk.mjs';
    writeFileSync(join(folder, updated), '// neue Fassung\n');
    const github = running.createGitHub(async (_api, url) => {
      const path = url.replace(/^.*\/contents\/|\?ref=main$/g, '');
      return Buffer.from(readFileSync(join(folder, path), 'utf8')).toString('base64');
    });
    expect(await github.outdatedGuardFiles()).toEqual([updated]);
  });

  it('fragt alles ab, was die Entscheidung braucht', async () => {
    const { calls, github } = recorded('{}');
    await github.view(12);
    for (const field of Object.keys(pull())) expect(calls[0]).toContain(field);
  });
});

describe('redText und draftText', () => {
  const head = '1234567890abcdef';

  it('nennen den geprüften Stand: Ein Ergebnis kann eintreffen, wenn schon ein neuer hochgeladen ist', () => {
    expect(redText({ number: 12, failed: ['check'], head })).toContain('Stand 12345678');
    expect(draftText({ number: 12, head })).toContain('Stand 12345678');
  });

  it('sagen, was nicht gelaufen ist und wie es weitergeht', () => {
    const text = draftText({ number: 12, head, skipped: ['e2e', 'check'] });
    expect(text).toContain('übersprungen: e2e, check');
    expect(text).toContain('node .claude/hooks/pr-merge-guard.mjs 12');
    expect(draftText({ number: 12, head })).not.toContain('übersprungen');
    expect(redText({ number: 12, failed: ['check'], head, draft: true })).toMatch(/^Entwurf, rot/);
    expect(redText({ number: 12, failed: ['check'], head })).toMatch(/^NICHT gemergt, rot/);
  });
});

describe('pr-merge-guard', () => {
  it('weckt die Sitzung auch, wenn er abstürzt: Sonst wartet sie auf einen Merge, der nie kommt', () => {
    const folder = newFolder('flovu-guard-');
    cpSync(join(HOOKS, 'lib'), join(folder, 'lib'), { recursive: true });
    for (const file of ['lib.mjs', 'pr-merge-guard.mjs'])
      cpSync(join(HOOKS, file), join(folder, file));
    const names = [
      'againText',
      'createGitHub',
      'draftText',
      'heldText',
      'pullRequestFromHook',
      'redText',
      'startText',
    ];
    const broken = `${names.map((name) => `export const ${name} = () => null;`).join('\n')}
export const REPO = 'x';
export const watchPullRequest = async () => { throw new Error('unerwartet'); };`;
    writeFileSync(join(folder, 'lib/pr-merge.mjs'), broken);
    const { status, stderr } = spawnSync(
      process.execPath,
      [join(folder, 'pr-merge-guard.mjs'), '12'],
      { input: '', encoding: 'utf8' },
    );
    expect(status).toBe(2);
    expect(stderr).toContain('abgestürzt, es läuft kein Wächter: unerwartet');
  });

  const run = (input, args = []) =>
    spawnSync(process.execPath, [join(HOOKS, 'pr-merge-guard.mjs'), ...args], {
      input: typeof input === 'string' ? input : JSON.stringify(input),
      encoding: 'utf8',
    });

  it('bleibt bei anderen Befehlen still', () => {
    const result = run({ tool_input: { command: 'git status' }, tool_response: { stdout: '' } });
    expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
  });

  it('sagt es, wenn er den Pull Request nicht erkennt', () => {
    const result = run({
      tool_input: { command: 'gh pr create --fill' },
      tool_response: { stdout: '' },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('kein Wächter');
  });

  it('weist eine ungültige Nummer im Handbetrieb ab', () => {
    expect(run('', ['12; rm']).status).toBe(2);
  });

  it('ist als weckender Hintergrund-Hook für beide Shells eingetragen und läuft lang genug', () => {
    const settings = JSON.parse(readFileSync(join(HOOKS, '..', 'settings.json'), 'utf8'));
    const entries = settings.hooks.PostToolUse.filter((e) =>
      e.hooks.some((h) => h.command.includes('pr-merge-guard.mjs')),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].matcher).toBe('Bash|PowerShell');
    const [hook] = entries[0].hooks;
    expect(hook.asyncRewake).toBe(true);
    expect(hook.timeout).toBeGreaterThan(170 * 60);
  });
});
