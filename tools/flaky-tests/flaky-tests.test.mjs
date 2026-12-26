import { describe, expect, it } from 'vitest';
import {
  attemptsByCommit,
  days,
  failedTests,
  firstError,
  flakyTests,
  ownRuns,
  summary,
} from './flaky-tests.mjs';

// Zeilen wie aus `gh run view --log-failed`: Job, Schritt und Zeitstempel davor, Farbcodes als `^[[31m` oder roh.
const line = (text, job = 'check') => `${job}\tpnpm check\t2026-12-22T14:16:40.2617237Z ${text}`;

const VITEST = [
  line(
    '^[[41m^[[1m FAIL ^[[22m^[[49m ^[[30m^[[44m web-operator ^[[49m^[[39m apps/web-operator/src/x.test.tsx^[[2m > ^[[22ma ticket^[[2m > ^[[22mgoes out once',
  ),
  line('AssertionError: expected 1 to be 2'),
  line('\u001b[41m FAIL \u001b[49m  unit  tools/a b/y.test.mjs > number > prints it'),
  line(' FAIL   unit  tools/a b/y.test.mjs > number > prints it'),
  // So meldet Vitest eine Datei, die als Ganzes scheitert: am Import oder an der Vorbereitung für alle Fälle.
  line(
    '^[[41m^[[1m FAIL ^[[22m^[[49m ^[[30m^[[45m db ^[[49m^[[39m packages/db/test/z.db.test.ts^[[2m [ packages/db/test/z.db.test.ts ]^[[22m',
  ),
  line(' Test Files  3 failed | 933 passed (936)'),
].join('\n');

const PLAYWRIGHT = [
  line('  ✘  12 [chromium] › e2e/heute.spec.ts:9:3 › Heute › zeigt die Liste (5.0s)', 'e2e'),
  line('  1) [chromium] › e2e/heute.spec.ts:9:3 › Heute › zeigt die Liste ────────────', 'e2e'),
  line('    Error: expect(locator).toBeVisible() failed', 'e2e'),
  line('  1 failed', 'e2e'),
  line('    [chromium] › e2e/heute.spec.ts:9:3 › Heute › zeigt die Liste ──────', 'e2e'),
].join('\n');

const CRASH = line(
  'Caused by: Error: Worker exited unexpectedly with exit code 3221226505 during started state while running test file /home/runner/work/Flovu/Flovu/apps/api/test/send.test.ts',
);

describe('failedTests', () => {
  it('names every failed Vitest case once, without colours, step and time', () => {
    expect(failedTests(VITEST)).toEqual([
      'apps/web-operator/src/x.test.tsx > a ticket > goes out once',
      'tools/a b/y.test.mjs > number > prints it',
      'packages/db/test/z.db.test.ts',
    ]);
  });

  it('names a failed Playwright case without line numbers, which move with every edit', () => {
    expect(failedTests(PLAYWRIGHT)).toEqual(['e2e/heute.spec.ts > Heute > zeigt die Liste']);
  });

  it('names the file in which the test process died', () => {
    expect(failedTests(CRASH)).toEqual(['apps/api/test/send.test.ts (Testprozess abgestürzt)']);
  });

  it('passes nothing on that would steer the terminal or turn the text around', () => {
    const steering = '\u001b[2J\u001b]0;title\u0007\u202e\u0008';
    const [name] = failedTests(line(` FAIL   unit  tools/x.test.mjs > ${steering}a case`));
    expect(name).toMatch(/^tools\/x\.test\.mjs > .*a case$/);
    expect(name).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(firstError(line(`##[error]${steering}fatal`))).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  it('cuts an endless line short', () => {
    const [name] = failedTests(line(` FAIL   unit  tools/x.test.mjs > ${'a'.repeat(5_000)}`));
    expect(name.length).toBeLessThan(2_001);
  });

  it('finds nothing in a log without a failed test', () => {
    expect(failedTests(line('##[error]fatal: unable to access github.com'))).toEqual([]);
  });
});

describe('firstError', () => {
  it('is the first error of the log, not the closing line of a step', () => {
    const log = [
      line('##[error]Process completed with exit code 1.'),
      line('##[error]fatal: unable to access github.com'),
      line('##[error]second'),
    ].join('\n');
    expect(firstError(log)).toBe('fatal: unable to access github.com');
    expect(firstError(line('nothing here'))).toBeUndefined();
  });
});

const run = (id, patch = {}) => ({
  id,
  name: 'CI',
  event: 'pull_request',
  run_attempt: 1,
  conclusion: 'success',
  head_sha: 'a'.repeat(40),
  created_at: `2026-12-2${id}T10:00:00Z`,
  html_url: `https://github.com/o/r/actions/runs/${id}`,
  ...patch,
});

describe('ownRuns', () => {
  const home = {
    path: '.github/workflows/ci.yml',
    repository: { id: 7 },
    head_repository: { id: 7 },
  };

  it('leaves out what others wrote: forks, deleted forks and the workflows GitHub runs itself', () => {
    const runs = [
      run(1, home),
      run(2, { ...home, head_repository: { id: 8 } }),
      run(3, { ...home, head_repository: null }),
      run(4, { ...home, path: 'dynamic/dependabot/dependabot-updates' }),
    ];
    expect(ownRuns(runs).map(({ id }) => id)).toEqual([1]);
  });
});

describe('attemptsByCommit', () => {
  it('takes earlier attempts of a repeated run into account, which GitHub shows only as green', async () => {
    const asked = [];
    const groups = await attemptsByCommit([run(1, { run_attempt: 3 })], async (id, attempt) => {
      asked.push([id, attempt]);
      return attempt === 1 ? 'failure' : 'cancelled';
    });
    expect(asked).toEqual([
      [1, 1],
      [1, 2],
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].map(({ attempt, conclusion }) => [attempt, conclusion])).toEqual([
      [1, 'failure'],
      [2, 'cancelled'],
      [3, 'success'],
    ]);
  });

  it('puts separate runs on the same commit together, oldest first, but never two workflows or commits', async () => {
    const groups = await attemptsByCommit(
      [
        run(3),
        run(1, { conclusion: 'failure' }),
        run(2, { name: 'E2E' }),
        run(4, { head_sha: 'b'.repeat(40) }),
        run(5, { event: 'push' }),
      ],
      async () => 'success',
    );
    expect(groups.map((group) => group.map(({ id }) => id))).toEqual([[1, 3], [2], [4], [5]]);
  });
});

describe('flakyTests', () => {
  const red = {
    id: 1,
    attempt: 1,
    conclusion: 'failure',
    name: 'CI',
    at: '2026-12-21T10:00:00Z',
    sha: 'a',
    url: 'u/1',
  };
  const green = { ...red, attempt: 2, conclusion: 'success' };

  it('lists a test that was red and then green on the same commit', async () => {
    const result = await flakyTests([[red, green]], async () => VITEST);
    expect(result.tests.map(({ name, seen }) => [name, seen.length])).toEqual([
      ['apps/web-operator/src/x.test.tsx > a ticket > goes out once', 1],
      ['packages/db/test/z.db.test.ts', 1],
      ['tools/a b/y.test.mjs > number > prints it', 1],
    ]);
    expect(result.repeated).toBe(1);
  });

  it('counts the same test over several commits and puts the most frequent first', async () => {
    const other = { ...red, id: 2, sha: 'b', at: '2026-12-22T10:00:00Z', url: 'u/2' };
    const logs = { 1: `${PLAYWRIGHT}\n${CRASH}`, 2: PLAYWRIGHT };
    const result = await flakyTests(
      [
        [red, green],
        [other, { ...green, id: 2, sha: 'b' }],
      ],
      async ({ id }) => logs[id],
    );
    expect(result.tests.map(({ name, seen }) => [name, seen.map(({ url }) => url)])).toEqual([
      ['e2e/heute.spec.ts > Heute > zeigt die Liste', ['u/2', 'u/1']],
      ['apps/api/test/send.test.ts (Testprozess abgestürzt)', ['u/1']],
    ]);
  });

  it('does not ask for the log of a commit that was red once and never repeated', async () => {
    const result = await flakyTests([[red]], async () => {
      throw new Error('not needed');
    });
    expect(result).toEqual({ tests: [], other: [], undecided: [], unread: [], repeated: 0 });
  });

  // Zwei Versuche mit verschiedenen roten Tests sprechen für Zufall, zweimal derselbe für einen Fehler.
  it('names the failed tests of every attempt when a repeated commit never turned green', async () => {
    const again = { ...red, attempt: 2 };
    const result = await flakyTests([[red, again]], async ({ attempt }) =>
      attempt === 1 ? VITEST : PLAYWRIGHT,
    );
    expect(result.tests).toEqual([]);
    expect(result.undecided).toEqual([
      { ...red, failed: failedTests(VITEST) },
      { ...again, failed: failedTests(PLAYWRIGHT) },
    ]);
  });

  it('does not take green before red for a flaky test', async () => {
    const result = await flakyTests(
      [
        [
          { ...green, attempt: 1 },
          { ...red, attempt: 2 },
        ],
      ],
      async () => VITEST,
    );
    expect(result.tests).toEqual([]);
  });

  it('keeps repeats without a failed test apart and names their first error', async () => {
    const result = await flakyTests([[red, green]], async () =>
      line('##[error]fatal: no route to host'),
    );
    expect(result.tests).toEqual([]);
    expect(result.other).toEqual([{ ...red, reason: 'fatal: no route to host' }]);
  });

  it.each([undefined, '', '\n'])(
    'keeps a run apart whose log is gone or empty (%j)',
    async (log) => {
      const again = { ...red, id: 2, attempt: 2 };
      const result = await flakyTests(
        [
          [red, green],
          [{ ...red, id: 2 }, again],
        ],
        async () => log,
      );
      expect(result.other).toEqual([]);
      expect(result.undecided).toEqual([]);
      expect(result.unread.map(({ id, attempt }) => [id, attempt])).toEqual([
        [1, 1],
        [2, 1],
        [2, 2],
      ]);
    },
  );

  // Ein hängender Test endet nicht rot, sondern mit der Zeitgrenze des Ablaufs.
  it.each(['cancelled', 'timed_out'])(
    'names an attempt that ended as %s before the same commit was green',
    async (conclusion) => {
      const stopped = { ...red, conclusion };
      const result = await flakyTests([[stopped, green], [{ ...stopped, sha: 'b' }]], async () => {
        throw new Error('not needed');
      });
      expect(result.other).toEqual([
        { ...stopped, reason: 'abgebrochen: Zeitgrenze, neuer Commit oder von Hand' },
      ]);
      expect(result.repeated).toBe(1);
    },
  );
});

describe('summary', () => {
  const at = { from: '2026-12-01', to: '2026-12-25', runs: 40 };

  it('says how much was looked at, even when nothing was found', () => {
    const text = summary({ tests: [], other: [], undecided: [], unread: [], repeated: 0 }, at);
    expect(text).toContain('40 Läufe vom 2026-12-01 bis 2026-12-25');
    expect(text).toContain('Kein Test war auf demselben Commit erst rot und dann grün.');
  });

  it('never says „no test“ when a log or every run is missing', () => {
    const red = { name: 'CI', at: '2026-12-21T10:00:00Z', attempt: 1, url: 'https://x/1' };
    const unread = summary({ tests: [], other: [], undecided: [], unread: [red], repeated: 1 }, at);
    expect(unread).not.toContain('Kein Test');
    expect(unread).toMatch(/unvollständig[\s\S]*https:\/\/x\/1/);
    const none = summary(
      { tests: [], other: [], undecided: [], unread: [], repeated: 0 },
      { ...at, runs: 0 },
    );
    expect(none).not.toContain('Kein Test');
    expect(none).toContain('0 Läufe');
  });

  it('names test, count, day and run', () => {
    const red = { name: 'CI', at: '2026-12-21T10:00:00Z', attempt: 1, url: 'https://x/1' };
    const text = summary(
      {
        tests: [{ name: 'a.test.ts > b', seen: [red] }],
        other: [{ ...red, reason: 'kein Netz' }],
        undecided: [{ ...red, failed: ['c.spec.ts > d'] }],
        unread: [],
        repeated: 2,
      },
      at,
    );
    expect(text).toContain('1× a.test.ts > b');
    expect(text).toContain('2026-12-21 · CI, Versuch 1 · https://x/1');
    expect(text).toContain('kein Netz');
    expect(text).toMatch(/nie grün[\s\S]*c\.spec\.ts > d/);
  });
});

describe('days', () => {
  it('splits the time span, because GitHub returns at most 1000 runs per question', () => {
    expect(days(new Date('2026-12-25T12:00:00Z'), 9)).toEqual([
      '2026-12-16..2026-12-20',
      '2026-12-21..2026-12-25',
    ]);
    expect(days(new Date('2026-12-25T12:00:00Z'), 0)).toEqual(['2026-12-25..2026-12-25']);
  });
});
