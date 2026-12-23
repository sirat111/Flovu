import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createGitHub,
  decide,
  isProtectedPath,
  pullRequestFromHook,
  watchPullRequest,
} from '../lib/pr-merge.mjs';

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
const GATES = [check('merge-gate', 'SUCCESS'), check('e2e-gate', 'SUCCESS', { workflowName: 'E2E' })];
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
    const greenAgain = [check('merge-gate', 'FAILURE'), check('merge-gate', 'SUCCESS', later), GATES[1]];
    expect(decide(pull({ statusCheckRollup: greenAgain })).action).toBe('merge');
    const redAgain = [check('merge-gate', 'FAILURE', later), ...GATES];
    expect(decide(pull({ statusCheckRollup: redAgain })).outcome).toBe('red');
  });

  it('versteht auch einfache Statusmeldungen', () => {
    const status = (state) => ({ __typename: 'StatusContext', context: 'extern', state });
    const withStatus = (state) => decide(pull({ statusCheckRollup: [...GATES, status(state)] })).action;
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
    expect(decide(pull({ mergeStateStatus: 'BEHIND', statusCheckRollup: red })).outcome).toBe('red');
  });

  it.each(['BLOCKED', 'UNKNOWN', 'UNSTABLE'])('mergt nicht bei %s trotz grüner Prüfungen', (status) => {
    expect(decide(pull({ mergeStateStatus: status }))).toMatchObject({ action: 'wait', green: true });
  });
});

describe('isProtectedPath', () => {
  it.each(['.github/workflows/ci.yml', '.github/rulesets/main.json', 'tools/merge-gate/cli.mjs'])(
    'schützt %s',
    (path) => expect(isProtectedPath(path)).toBe(true),
  );
  it.each(['docs/.github/x.md', 'tools/merge-gate-alt/x.mjs', 'apps/api/src/server.ts'])(
    'schützt %s nicht',
    (path) => expect(isProtectedPath(path)).toBe(false),
  );
});

describe('pullRequestFromHook', () => {
  const hook = (command, stdout = '', stderr = '') => ({
    tool_name: 'Bash',
    tool_input: { command },
    tool_response: { stdout, stderr },
  });

  it.each([
    'gh pr create --fill',
    'git push -u origin x && gh pr create --title "a" --body "b"',
    'GH_PROMPT_DISABLED=1 gh pr create --fill',
    '$url = gh pr create --fill; $url',
    'url=$(gh pr create --fill); echo $url',
  ])('erkennt %s', (command) => {
    expect(pullRequestFromHook(hook(command, `${URL_12}\n`))).toEqual({ number: 12, created: true });
  });

  it('erkennt das Freigeben eines Entwurfs', () => {
    const out = '✓ Pull request sirat111/Flovu#12 is marked as "ready for review"';
    expect(pullRequestFromHook(hook('gh pr ready 12', '', out))).toEqual({ number: 12, created: false });
  });

  it.each([
    ['gh pr view 12', URL_12],
    ['gh pr list', URL_12],
    ['gh pr ready 12 --undo', 'Pull request sirat111/Flovu#12 is converted to "draft"'],
    ['gh pr create --help', 'usage'],
    ['gh pr create --dry-run --fill', 'would have'],
    ['echo "gh pr create"', URL_12],
    ['gh pr create --repo anderer/ort --fill', 'https://github.com/anderer/ort/pull/12'],
    ['', ''],
  ])('übergeht %s', (command, output) => {
    expect(pullRequestFromHook(hook(command, output))).toBeNull();
  });

  it('rät nicht, wenn keine oder mehrere Nummern in der Ausgabe stehen', () => {
    expect(pullRequestFromHook(hook('gh pr create --fill', ''))).toEqual({ unclear: true });
    const two = `${URL_12}\nhttps://github.com/sirat111/Flovu/pull/13`;
    expect(pullRequestFromHook(hook('gh pr create --fill; gh pr list', two))).toEqual({ unclear: true });
  });
});

// GitHub am Ersatz: `views` sind die aufeinanderfolgenden Antworten, die letzte bleibt stehen.
function fakeGitHub(views, { files = ['apps/api/src/server.ts'], mergeErrors = [] } = {}) {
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
      return files;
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
function watch(github, options = {}) {
  let clock = Date.parse('2026-01-01T10:01:00Z');
  return watchPullRequest({
    number: 12,
    github,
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

  it.each(['.github/workflows/ci.yml', 'tools/merge-gate/cli.mjs'])(
    'überlässt den Merge Sirat, wenn %s geändert ist',
    async (path) => {
      const github = fakeGitHub([pull()], { files: ['docs/a.md', path] });
      expect(await watch(github)).toMatchObject({ outcome: 'protected', files: [path] });
      expect(github.calls).toEqual(['files']);
    },
  );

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
    const behind = [...'abcdef'].map((c) => pull({ mergeStateStatus: 'BEHIND', headRefOid: c.repeat(40) }));
    const github = fakeGitHub(behind);
    expect((await watch(github)).outcome).toBe('always-behind');
    expect(github.calls).toHaveLength(5);
  });

  it('aktualisiert denselben Stand nur einmal, während GitHub noch den alten zeigt', async () => {
    const behind = pull({ mergeStateStatus: 'BEHIND' });
    const github = fakeGitHub([behind, behind, behind, pull({ headRefOid: 'b'.repeat(40) }), MERGED]);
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
    expect((await watch(fakeGitHub([pull({ mergeStateStatus: 'BLOCKED' })]))).outcome).toBe('stuck');
  });

  it('endet mit einer Meldung, wenn die Prüfung nie fertig wird', async () => {
    expect((await watch(fakeGitHub([PENDING]))).outcome).toBe('timeout');
  });

  it('fasst nach dem Erstellen nur einen frischen Pull Request an', async () => {
    const github = fakeGitHub([pull({ createdAt: '2025-12-01T10:00:00Z' })]);
    expect((await watch(github, { justCreated: true })).outcome).toBe('not-new');
    expect(github.calls).toEqual([]);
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

  it('liest alle Seiten der Dateiliste, bei Umbenennungen auch den alten Ort', async () => {
    const { calls, github } = recorded('["a.ts"]\n["b.yml",".github/b.yml"]\n');
    expect(await github.files(12)).toEqual(['a.ts', 'b.yml', '.github/b.yml']);
    expect(calls[0]).toContain('--paginate');
  });

  it('fragt alles ab, was die Entscheidung braucht', async () => {
    const { calls, github } = recorded('{}');
    await github.view(12);
    for (const field of Object.keys(pull())) expect(calls[0]).toContain(field);
  });
});

describe('pr-merge-guard', () => {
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
    const result = run({ tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: '' } });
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
