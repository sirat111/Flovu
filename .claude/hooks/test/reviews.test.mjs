import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createBranch } from '../lib/branch.mjs';
import { LOCAL_RULES } from '../lib/high-risk.mjs';
import {
  LOCAL_REVIEWERS,
  formatProof,
  openReviews,
  readProofs,
  requiredReviews,
  reviewText,
} from '../lib/reviews.mjs';
import {
  REPO,
  clonedRepo,
  commit,
  git,
  removeFolders,
  removeTemplate,
  write,
} from './throwaway-repo.mjs';

afterEach(removeFolders);
afterAll(removeTemplate);

const names = (path, added = ['x']) =>
  requiredReviews({
    changes: [{ path, added, removed: [] }],
    reviewers: LOCAL_REVIEWERS,
    areas: LOCAL_RULES,
  })
    .map(({ reviewer }) => reviewer)
    .toSorted();

describe('welche Datei welchen Prüfer braucht', () => {
  it.each([
    ['docs/roadmap.md', []],
    ['.claude/commands/review.md', []],
    ['docs/konzept/bild.png', []],
    ['pnpm-lock.yaml', ['security-reviewer']],
    ['tools/numbers/numbers.mjs', ['code-reviewer']],
    ['packages/core/test/price.test.ts', ['code-reviewer']],
    ['packages/core/src/compare-text.ts', ['code-reviewer']],
    [
      'packages/db/migrations/0099_new.sql',
      ['code-reviewer', 'database-reviewer', 'tenant-isolation-guard'],
    ],
    [
      'apps/api/src/routes/orders.ts',
      ['code-reviewer', 'security-reviewer', 'tenant-isolation-guard'],
    ],
    [
      'apps/web-staff/src/today/today-screen.tsx',
      ['a11y-architect', 'code-reviewer', 'react-reviewer'],
    ],
    ['apps/web-staff/src/today/today-screen.test.tsx', ['code-reviewer']],
    ['packages/schemas/src/order.ts', ['code-reviewer', 'type-design-analyzer']],
    ['packages/modules/printing/src/print-queue.ts', ['code-reviewer', 'silent-failure-hunter']],
    [
      'packages/modules/voice/src/publish-agent.ts',
      [
        'code-reviewer',
        'compliance-guard',
        'security-reviewer',
        'silent-failure-hunter',
        'voice-integrator',
      ],
    ],
    ['packages/core/src/erase-customer-data.ts', ['code-reviewer', 'compliance-guard']],
    [
      '.claude/hooks/pre-bash-guard.mjs',
      ['code-reviewer', 'security-reviewer', 'silent-failure-hunter'],
    ],
    ['deploy/server/deploy.sh', ['code-reviewer', 'security-reviewer']],
    ['packages/core/src/owner-access.ts', ['code-reviewer', 'security-reviewer']],
    [
      'apps/api/ops/run-onboard.ts',
      ['code-reviewer', 'security-reviewer', 'tenant-isolation-guard'],
    ],
  ])('%s: %j', (path, expected) => expect(names(path)).toEqual(expected));

  it('verlangt bei Abfragen und Kern-Typen zusätzliche Prüfer, erkannt an der geänderten Zeile', () => {
    const file = 'packages/core/src/order-reads.ts';
    expect(names(file, ['  const rows = await tx.select().from(orders);'])).toEqual([
      'code-reviewer',
      'database-reviewer',
      'tenant-isolation-guard',
    ]);
    expect(names(file, ['    where tenant_id = ${TENANT} and id = ${id}'])).toEqual([
      'code-reviewer',
      'database-reviewer',
      'tenant-isolation-guard',
    ]);
    expect(names(file, ['    order by created_at desc'])).toContain('database-reviewer');
    expect(names(file, ['export type OrderResult = A | B;'])).toEqual([
      'code-reviewer',
      'type-design-analyzer',
    ]);
    expect(names(file, ["  | { ok: false; reason: 'closed' }"])).toEqual([
      'code-reviewer',
      'type-design-analyzer',
    ]);
  });

  it('nennt jede Datei einmal, auch wenn sie an mehreren Stellen geändert ist', async () => {
    const { main: root } = clonedRepo('flovu-reviews-');
    const line = (n) => `line ${n}\n`;
    commit(root, 'docs/x.md', 'long text', [1, 2, 3, 4, 5].map(line).join(''));
    const before = git(root, 'rev-parse', 'HEAD');
    commit(root, 'docs/x.md', 'two places', [0, 2, 3, 4, 6].map(line).join(''));
    const changes = await createBranch(root).changes(before, 'HEAD');
    expect(changes).toEqual([
      { path: 'docs/x.md', added: ['line 0'], removed: ['line 1'] },
      { path: 'docs/x.md', added: ['line 6'], removed: ['line 5'] },
    ]);
    const reviewers = { 'code-reviewer': [{ paths: ['docs/**'] }] };
    expect(requiredReviews({ changes, reviewers, areas: {} })).toEqual([
      { reviewer: 'code-reviewer', files: ['docs/x.md'] },
    ]);
  });

  it('liest die Zeilen auch, wenn der Zweig sie für Git zu Binärdaten erklärt', async () => {
    const { main: root } = clonedRepo('flovu-reviews-');
    const before = git(root, 'rev-parse', 'HEAD');
    commit(root, '.gitattributes', 'hide', '*.md -diff\n*.ts binary\n');
    commit(root, 'docs/x.md', 'text', 'visible\n');
    commit(root, 'docs/y.md', 'with a zero byte', 'visible\0\n');
    const changes = await createBranch(root).changes(before, 'HEAD');
    expect(
      changes.filter(({ path }) => path.startsWith('docs/')).flatMap(({ added }) => added),
    ).toEqual(['visible', 'visible\0']);
  });

  it('nennt nur Prüfer, die es gibt, und keinen Pfad, der ins Leere zeigt', () => {
    const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, maxBuffer: 1 << 26 })
      .toString()
      .trim()
      .split('\n');
    // Noch nicht angelegt; stehen schon hier, damit das erste Paket dort nicht ohne Prüfer durchgeht.
    const planned = /^(?:packages\/modules\/(?:fiscal|privacy)|apps\/site)\//;
    for (const [reviewer, conditions] of Object.entries(LOCAL_REVIEWERS)) {
      expect(existsSync(join(REPO, `.claude/agents/${reviewer}.md`)), reviewer).toBe(true);
      for (const { paths = [], areas = [] } of conditions) {
        expect(areas.filter((area) => LOCAL_RULES[area] === undefined)).toEqual([]);
        const dead = paths
          .filter((glob) => !planned.test(glob))
          .filter((glob) => {
            const only = { [reviewer]: [{ paths: [glob] }] };
            return !tracked.some(
              (path) =>
                requiredReviews({
                  changes: [{ path, added: [], removed: [] }],
                  reviewers: only,
                  areas: {},
                }).length > 0,
            );
          });
        expect(dead, reviewer).toEqual([]);
      }
    }
  });
});

describe('der Nachweis', () => {
  const sha = (letter) => letter.repeat(40);

  it('steht lesbar da und wird genau so gelesen, wie er dasteht', () => {
    const entries = [
      { reviewer: 'code-reviewer', ok: true, commit: sha('a') },
      { reviewer: 'security-reviewer', ok: false, commit: sha('b') },
    ];
    const text = formatProof(entries);
    expect(text).toContain(`| code-reviewer | keine Blocker | ${sha('a')} |`);
    expect(text).toContain(`| security-reviewer | Blocker offen | ${sha('b')} |`);
    expect(readProofs(['Danke!', text])).toEqual(entries);
    expect(readProofs([text.replaceAll('\n', '\r\n')])).toEqual(entries);
  });

  it('übergeht andere Kommentare, aber keine beschädigte Zeile', () => {
    const row = `| code-reviewer | keine Blocker | ${sha('a')} |`;
    expect(readProofs([row, 'Nachweis folgt', `> ${formatProof([])}\n> ${row}`, null])).toEqual([]);
    const damaged = formatProof([{ reviewer: 'code-reviewer', ok: true, commit: sha('a') }]);
    // Eine beschädigte Zeile könnte ein Blocker sein; sie darf nicht einfach fehlen.
    expect(() => readProofs([damaged.replace('keine Blocker', 'fast keine Blocker')])).toThrow(
      'fast keine Blocker',
    );
    expect(() => readProofs([damaged.replace(sha('a'), 'abc1234')])).toThrow('unlesbar');
    expect(() => readProofs([damaged.replace('\n\n', '\n')])).toThrow('unlesbar');
  });
});

const CODE = 'packages/core/src/x.ts';
const VIEW = 'apps/web-staff/src/x.tsx';
const REVIEWERS = {
  'code-reviewer': [{ paths: ['**'], except: ['**/*.md'] }],
  'react-reviewer': [{ paths: ['apps/web-staff/src/**/*.tsx'] }],
};

/** Ein Zweig mit Quellcode auf `main`; Hilfen, um weiterzubauen und nach offenen Prüfungen zu fragen. */
function project() {
  const { github, main: root } = clonedRepo('flovu-reviews-');
  git(github, 'config', 'receive.denyCurrentBranch', 'ignore');
  const onMain = (file, text) => {
    git(root, 'switch', '-q', 'main');
    commit(root, file, 'on main', text);
    git(root, 'push', '-q', 'origin', 'main');
    git(root, 'switch', '-q', 'feat/x');
  };
  commit(root, CODE, 'code', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  git(root, 'push', '-q', 'origin', 'main');
  git(root, 'switch', '-q', '-c', 'feat/x');
  const head = () => git(root, 'rev-parse', 'HEAD');
  const change = (file, text) => {
    commit(root, file, `change ${file}`, text);
    return head();
  };
  const branch = createBranch(root);
  const open = async (entries, trusted = []) => {
    const found = await openReviews({
      branch,
      base: await branch.base(head()),
      head: head(),
      entries,
      trusted,
      reviewers: REVIEWERS,
      areas: {},
    });
    return found.map(({ reviewer, problem, files }) =>
      [reviewer, problem, ...(files ?? [])].join(' '),
    );
  };
  return { root, change, head, onMain, open };
}
const ok = (reviewer, commitId) => ({ reviewer, ok: true, commit: commitId });
const blocker = (reviewer, commitId) => ({ reviewer, ok: false, commit: commitId });

describe('offene Prüfungen', () => {
  it('nennt fehlende Prüfer und verlangt für reine Doku keinen', async () => {
    const { change, open } = project();
    change('docs/x.md', 'text\n');
    expect(await open([])).toEqual([]);
    change(CODE, 'changed\n');
    change(VIEW, 'view\n');
    expect(await open([])).toEqual([
      `code-reviewer missing ${VIEW} ${CODE}`,
      `react-reviewer missing ${VIEW}`,
    ]);
  });

  it('ist zufrieden, wenn alle nötigen Prüfer den Stand gesehen haben', async () => {
    const { change, open } = project();
    const reviewed = change(VIEW, 'view\n');
    expect(await open([ok('code-reviewer', reviewed), ok('react-reviewer', reviewed)])).toEqual([]);
  });

  it('meldet Quellcode nach dem geprüften Commit, aber nur dem Prüfer, den er angeht', async () => {
    const { change, open } = project();
    const reviewed = change(VIEW, 'view\n');
    const proof = [ok('code-reviewer', reviewed), ok('react-reviewer', reviewed)];
    change('docs/x.md', 'text\n');
    expect(await open(proof)).toEqual([]);
    const later = change(CODE, 'later\n');
    expect(await open(proof)).toEqual([`code-reviewer outdated ${CODE}`]);
    expect(await open([...proof, ok('code-reviewer', later)])).toEqual([]);
  });

  it('meldet auch gelöschten Quellcode', async () => {
    const { root, change, open } = project();
    const reviewed = change(VIEW, 'view\n');
    git(root, 'rm', '-q', CODE);
    git(root, 'commit', '-q', '-m', 'remove');
    expect(await open([ok('code-reviewer', reviewed), ok('react-reviewer', reviewed)])).toEqual([
      `code-reviewer outdated ${CODE}`,
    ]);
  });

  it('zählt das Einmischen von main nicht, auch nicht in derselben Datei', async () => {
    const { root, change, onMain, open } = project();
    const reviewed = change(CODE, 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    onMain(CODE, 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
    onMain('packages/core/src/other.ts', 'from main\n');
    git(root, 'merge', '-q', '--no-edit', 'main');
    expect(await open([ok('code-reviewer', reviewed)])).toEqual([]);
  });

  it('meldet, was beim Einmischen von Hand entstand', async () => {
    const { root, change, onMain, open } = project();
    const reviewed = change(CODE, 'ONE\n');
    onMain('packages/core/src/other.ts', 'from main\n');
    git(root, 'merge', '-q', '--no-commit', '--no-ff', 'main');
    write(root, CODE, 'ONE\nsneaked in\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'merge');
    expect(await open([ok('code-reviewer', reviewed)])).toEqual([`code-reviewer outdated ${CODE}`]);
  });

  it('meldet einen von Hand gelösten Konflikt, bis der Prüfer auch die Lösung gesehen hat', async () => {
    const { root, change, head, onMain, open } = project();
    const reviewed = change(CODE, 'branch\n');
    onMain(CODE, 'main\n');
    expect(() => git(root, 'merge', '-q', '--no-edit', 'main')).toThrow();
    write(root, CODE, 'solved\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'merge');
    expect(await open([ok('code-reviewer', reviewed)])).toEqual([`code-reviewer outdated ${CODE}`]);
    expect(await open([ok('code-reviewer', reviewed), ok('code-reviewer', head())])).toEqual([]);
    change('docs/x.md', 'text\n');
    expect(
      await open([
        ok('code-reviewer', reviewed),
        ok('code-reviewer', git(root, 'rev-parse', 'HEAD~1')),
      ]),
    ).toEqual([]);
  });

  it('verlangt für Commits, die niemand prüfen muss, keinen Prüfer, für alles daneben schon', async () => {
    const { root, change, onMain, open } = project();
    const trusted = change(CODE, 'bumped\n');
    expect(await open([], [trusted])).toEqual([]);
    onMain('packages/core/src/other.ts', 'from main\n');
    git(root, 'merge', '-q', '--no-edit', 'main');
    expect(await open([], [trusted])).toEqual([]);
    write(root, VIEW, 'added while merging\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '--amend', '--no-edit');
    expect(await open([], [trusted])).toEqual([
      `code-reviewer missing ${VIEW}`,
      `react-reviewer missing ${VIEW}`,
    ]);
  });

  it('nimmt mehrere einzeln geprüfte Zweige in einem Pull Request an', async () => {
    const { root, change, open } = project();
    const first = change(CODE, 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    git(root, 'switch', '-q', '-c', 'feat/y', 'main');
    const second = change(CODE, 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
    git(root, 'switch', '-q', 'feat/x');
    git(root, 'merge', '-q', '--no-edit', 'feat/y');
    expect(await open([ok('code-reviewer', first)])).toEqual([`code-reviewer outdated ${CODE}`]);
    expect(await open([ok('code-reviewer', first), ok('code-reviewer', second)])).toEqual([]);
  });

  it('hält an, solange ein Blocker offen ist, bis derselbe Prüfer einen späteren Stand freigibt', async () => {
    const { change, open } = project();
    const reviewed = change(CODE, 'bad\n');
    const fixed = change(CODE, 'good\n');
    const history = [blocker('code-reviewer', reviewed), ok('react-reviewer', fixed)];
    expect(await open(history)).toEqual(['code-reviewer blocker']);
    expect(await open([...history, ok('code-reviewer', fixed)])).toEqual([]);
    expect(await open([ok('code-reviewer', fixed), blocker('code-reviewer', fixed)])).toEqual([
      'code-reviewer blocker',
    ]);
    // Noch einmal fragen reicht nicht: Zu jedem Blocker gehört eine Änderung.
    expect(await open([blocker('code-reviewer', fixed), ok('code-reviewer', fixed)])).toEqual([
      'code-reviewer blocker',
    ]);
  });

  it('nimmt einen Blocker auch von einem Prüfer an, der nicht vorgesehen war', async () => {
    const { change, open } = project();
    const reviewed = change(CODE, 'x\n');
    expect(
      await open([ok('code-reviewer', reviewed), blocker('react-reviewer', reviewed)]),
    ).toEqual(['react-reviewer blocker']);
  });

  it('vergisst einen Blocker nicht, wenn sein Commit umgeschrieben wurde', async () => {
    const { root, change, head, open } = project();
    const reviewed = change(CODE, 'bad\n');
    git(root, 'commit', '-q', '--amend', '-m', 'rewritten');
    expect(await open([ok('code-reviewer', head()), blocker('react-reviewer', reviewed)])).toEqual([
      'react-reviewer blocker',
    ]);
    expect(await open([blocker('code-reviewer', reviewed), ok('code-reviewer', head())])).toEqual(
      [],
    );
  });

  it('lässt sich einen Blocker nicht von der Freigabe eines anderen Zweigs nehmen', async () => {
    const { root, change, open } = project();
    const first = change(CODE, 'bad\n');
    git(root, 'switch', '-q', '-c', 'feat/y', 'main');
    const second = change('packages/core/src/y.ts', 'fine\n');
    git(root, 'switch', '-q', 'feat/x');
    git(root, 'merge', '-q', '--no-edit', 'feat/y');
    expect(await open([blocker('code-reviewer', first), ok('code-reviewer', second)])).toEqual([
      'code-reviewer blocker',
    ]);
  });

  it('übergeht einen Commit, der nicht zum Zweig gehört', async () => {
    const { change, open } = project();
    change(CODE, 'x\n');
    expect(await open([ok('code-reviewer', 'f'.repeat(40))])).toEqual([
      `code-reviewer missing ${CODE}`,
    ]);
  });
});

describe('die Zeitgrenze', () => {
  it('nennt einen hängenden Git-Aufruf beim Namen', async () => {
    const { main: root } = clonedRepo('flovu-reviews-');
    git(root, 'config', 'remote.origin.uploadpack', 'sleep 5; git-upload-pack');
    await expect(createBranch(root, { timeoutMs: 100 }).fetchBase('main')).rejects.toThrow(
      'git ls-remote: Zeitüberschreitung',
    );
  });
});

describe('fetchBase', () => {
  it('holt einen Zweig und main, die es hier noch nicht gibt, ohne etwas anzufassen', async () => {
    const { github, main: root } = clonedRepo('flovu-reviews-');
    const before = git(root, 'for-each-ref');
    const onGitHub = (file) => {
      commit(github, file, file);
      return git(github, 'rev-parse', 'HEAD');
    };
    const base = onGitHub('one.md');
    git(github, 'switch', '-q', '-c', 'feat/x');
    const head = onGitHub('two.md');
    git(github, 'switch', '-q', 'main');
    onGitHub('three.md');
    const branch = createBranch(root);
    expect(await branch.fetchBase(head)).toBe(base);
    expect((await branch.changes(base, head)).map(({ path }) => path)).toEqual(['two.md']);
    expect(git(root, 'for-each-ref')).toBe(before);
    expect(git(root, 'status', '--porcelain')).toBe('');
  });
});

describe('die Fragen eines Commits', () => {
  it('liest die Überschriften aller Fragen und hält an, wenn es keine einzige gibt', async () => {
    const { main: root } = clonedRepo('flovu-reviews-');
    commit(
      root,
      'docs/open-questions.md',
      'questions',
      '# Fragen\n\n### Q7 · Kurz oder lang?\n\nText\n\n### Q8 · Hell oder dunkel?\n',
    );
    const branch = createBranch(root);
    const path = 'docs/open-questions.md';
    expect(await branch.questions('HEAD')).toEqual([
      { path, text: 'Q7 · Kurz oder lang?' },
      { path, text: 'Q8 · Hell oder dunkel?' },
    ]);
    // Die beantworteten daneben sagen nichts über das Format der offenen.
    commit(root, 'docs/open-questions-erledigt.md', 'answered', '### Q1 · Alt ✅ beantwortet\n');
    commit(root, path, 'other format', '- Q7: Kurz oder lang?\n');
    await expect(branch.questions('HEAD')).rejects.toThrow('keine Frage erkannt');
  });

  it('erkennt eine Frage auch an einer leicht anderen Überschrift', async () => {
    const { main: root } = clonedRepo('flovu-reviews-');
    commit(
      root,
      'docs/open-questions.md',
      'questions',
      '### Q7: Kurz oder lang?\n##### **Q8** – Hell?\n#### Zu Q9 mehr\n',
    );
    expect((await createBranch(root).questions('HEAD')).map(({ text }) => text)).toEqual([
      'Q7: Kurz oder lang?',
      'Q8 – Hell?',
    ]);
  });
});

describe('die Meldung', () => {
  it('sagt je Prüfer, was fehlt', () => {
    const text = reviewText([
      { reviewer: 'code-reviewer', problem: 'outdated', files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'] },
      { reviewer: 'react-reviewer', problem: 'missing', files: ['x.tsx'] },
      { reviewer: 'security-reviewer', problem: 'blocker' },
    ]);
    expect(text).toBe(
      'code-reviewer: danach noch geändert (a.ts, b.ts, c.ts und 1 weitere); react-reviewer: kein Ergebnis (x.tsx); security-reviewer: Blocker offen (beheben, einchecken, erneut prüfen)',
    );
  });
});
