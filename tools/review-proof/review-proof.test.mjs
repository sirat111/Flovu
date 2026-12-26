import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  clonedRepo,
  commit,
  git,
  newFolder,
  removeFolders,
  removeTemplate,
  write,
} from '../../.claude/hooks/test/throwaway-repo.mjs';
import { formatProof, readProofs } from '../../.claude/hooks/lib/reviews.mjs';
import { reviewProof } from './review-proof.mjs';
import { readRuns } from './runs.mjs';

afterEach(removeFolders);
afterAll(removeTemplate);

const CODE = 'packages/core/src/x.ts';
const ROUTE = 'apps/api/src/routes/x.ts';
const SESSION = 'aaaaaaaa';
const later = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();

/** Zweig mit einer Änderung, GitHub als Ersatz und ein leeres Protokoll. */
function project() {
  const { main: root } = clonedRepo('flovu-review-proof-');
  git(root, 'switch', '-q', '-c', 'feat/x');
  const log = [];
  const comments = { 12: [], 13: [] };
  const said = [];
  const github = {
    view: async () => ({ state: 'OPEN', headRefOid: git(root, 'rev-parse', 'HEAD') }),
    comments: async (number) => comments[number],
    dependabotCommits: async () => [],
    comment: async (number, body) => void comments[number].push(body),
  };
  /** Ein Prüfer-Lauf, wie ihn der Protokoll-Hook festhält. */
  const reviewed = (reviewer, { start = 1, end = 2, session = SESSION } = {}) =>
    log.push({ reviewer, start: later(start), end: end === null ? null : later(end), session });
  const run = (...args) => runIn(SESSION, ...args);
  const runIn = async (session, ...args) => {
    const lines = [];
    const code = await reviewProof(args, {
      folder: root,
      session,
      github,
      runs: () => log,
      say: (text) => (lines.push(text), said.push(text)),
    });
    return { code, text: lines.join('\n') };
  };
  const plan = async () => /^Stand: ([0-9a-f]{40})/m.exec((await run('plan')).text)[1];
  return {
    root,
    github,
    said,
    comments,
    reviewed,
    run,
    runIn,
    plan,
    head: () => git(root, 'rev-parse', 'HEAD'),
  };
}

describe('plan', () => {
  it('nennt den Stand und die nötigen Prüfer mit ihren Dateien', async () => {
    const { root, run, head } = project();
    commit(root, ROUTE, 'route');
    const { code, text } = await run('plan');
    expect(code).toBe(0);
    expect(text).toContain(`Stand: ${head()}`);
    for (const name of ['code-reviewer', 'security-reviewer', 'tenant-isolation-guard'])
      expect(text).toContain(`${name} (${ROUTE})`);
    // Der Befehl darf unverändert nichts eintragen: Das Ergebnis steht noch nicht fest.
    const [, ...args] = /cli\.mjs (post <PR> .*)$/m.exec(text)[1].replace('<PR>', '12').split(' ');
    expect((await run('post', ...args)).code).toBe(2);
  });

  it('sagt es, wenn kein Prüfer nötig ist', async () => {
    const { root, run } = project();
    commit(root, 'docs/x.md', 'text');
    expect((await run('plan')).text).toContain('kein Prüfer nötig');
  });

  it('hält auch fest, was noch nicht eingecheckt ist, ohne den Ordner zu ändern', async () => {
    const { root, plan, head } = project();
    commit(root, CODE, 'code');
    write(root, CODE, 'changed\n');
    write(root, 'packages/core/src/new.ts', 'new\n');
    const before = git(root, 'status', '--porcelain');
    const state = await plan();
    expect(state).not.toBe(head());
    expect(git(root, 'show', `${state}:${CODE}`)).toBe('changed');
    expect(git(root, 'show', `${state}:packages/core/src/new.ts`)).toBe('new');
    expect(git(root, 'status', '--porcelain')).toBe(before);
  });

  it('fragt nach dem Ordner, wenn es gar nichts zu prüfen gibt', async () => {
    const { run } = project();
    expect((await run('plan')).text).toContain(
      'Keine Änderung gegenüber main. Ist das der richtige Ordner?',
    );
  });

  it('nennt Dateien, die Git nicht kennt, damit nichts Liegengebliebenes mitgeprüft wird', async () => {
    const { root, run } = project();
    commit(root, CODE, 'code');
    expect((await run('plan')).text).not.toContain('Git unbekannt');
    write(root, 'tools/probe.txt', 'left over\n');
    expect((await run('plan')).text).toContain('Git unbekannt, zählt aber mit: tools/probe.txt');
  });
});

describe('post', () => {
  it('schreibt den Nachweis und sagt, was noch fehlt', async () => {
    const { root, comments, reviewed, run, plan, head } = project();
    commit(root, ROUTE, 'route');
    const state = await plan();
    reviewed('code-reviewer');
    const { code, text } = await run('post', '12', state, 'code-reviewer=ok');
    expect(code).toBe(0);
    expect(readProofs(comments[12])).toEqual([
      { reviewer: 'code-reviewer', ok: true, commit: head() },
    ]);
    expect(text).toContain('security-reviewer: kein Ergebnis');
    for (const name of ['security-reviewer', 'tenant-isolation-guard']) reviewed(name);
    const { text: last } = await run(
      'post',
      '12',
      state,
      'security-reviewer=ok',
      'tenant-isolation-guard=ok',
    );
    expect(last).toContain('vollständig');
    // Der Wächter ist nach seiner Meldung „Nachweis unvollständig“ beendet.
    expect(last).toContain('node .claude/hooks/pr-merge-guard.mjs 12');
  });

  it('nimmt ein Review vor dem Einchecken an, wenn danach nichts mehr geändert wurde', async () => {
    const { root, comments, reviewed, run, plan, head } = project();
    write(root, CODE, 'code\n');
    const state = await plan();
    reviewed('code-reviewer');
    commit(root, CODE, 'code', 'code\n');
    commit(root, 'docs/x.md', 'note');
    expect((await run('post', '12', state, 'code-reviewer=ok')).code).toBe(0);
    expect(readProofs(comments[12])[0].commit).toBe(head());
  });

  it('lehnt ab, wenn zwischen Review und Einchecken noch Code dazukam', async () => {
    const { root, comments, reviewed, run, plan } = project();
    write(root, CODE, 'code\n');
    const state = await plan();
    reviewed('code-reviewer');
    commit(root, CODE, 'code', 'code and more\n');
    const { code, text } = await run('post', '12', state, 'code-reviewer=ok');
    expect(code).toBe(2);
    expect(text).toContain(`code-reviewer hat das nicht gesehen: ${CODE}`);
    expect(text).toContain('unter „HEAD“ eintragen');
    expect(comments[12]).toEqual([]);
  });

  it.each([
    ['gar nicht lief', () => {}],
    ['vor dem Stand lief', (reviewed) => reviewed('code-reviewer', { start: -60, end: 5 })],
    [
      'in einer anderen Sitzung lief',
      (reviewed) => reviewed('code-reviewer', { session: 'ffffffff' }),
    ],
    ['noch nicht fertig ist', (reviewed) => reviewed('code-reviewer', { end: null })],
  ])('lehnt ein Ergebnis ab, wenn der Prüfer laut Protokoll %s', async (_case, prepare) => {
    const { root, comments, reviewed, run, plan } = project();
    commit(root, CODE, 'code');
    const state = await plan();
    prepare(reviewed);
    const { code, text } = await run('post', '12', state, 'code-reviewer=ok');
    expect(code).toBe(2);
    expect(text).toContain('code-reviewer: kein abgeschlossener Lauf');
    expect(comments[12]).toEqual([]);
  });

  it('sagt „eingetragen“, auch wenn GitHub danach nicht mehr antwortet oder den Kommentar noch nicht zeigt', async () => {
    const { root, github, said, reviewed, run, plan } = project();
    commit(root, CODE, 'code');
    const state = await plan();
    reviewed('code-reviewer');
    github.comments = async () => [];
    expect((await run('post', '12', state, 'code-reviewer=ok')).text).toContain('vollständig');
    github.comments = async () => {
      throw new Error('HTTP 502');
    };
    await expect(run('post', '12', state, 'code-reviewer=ok')).rejects.toThrow('502');
    expect(said.at(-1)).toBe('Eingetragen.');
  });

  it('nimmt von mehreren Runden vor dem Einchecken nur die letzte an', async () => {
    const { root, comments, reviewed, run, plan } = project();
    write(root, CODE, 'bad\n');
    const first = await plan();
    write(root, CODE, 'good\n');
    const second = await plan();
    reviewed('code-reviewer');
    commit(root, CODE, 'code', 'good\n');
    expect((await run('post', '12', first, 'code-reviewer=blocker')).text).toContain(
      'Nichts eingetragen',
    );
    // Auch, wenn die Zuordnung ihm die Behebung nicht zeigt: Sonst stünde der alte Blocker am fertigen Stand.
    expect((await run('post', '12', first, 'database-reviewer=blocker')).text).toContain(
      'Nichts eingetragen',
    );
    expect(comments[12]).toEqual([]);
    expect((await run('post', '12', second, 'code-reviewer=ok')).text).toContain('vollständig');
  });

  it('sagt bei einer Ablehnung, dass auch der Rest nicht eingetragen ist', async () => {
    const { root, comments, run, plan } = project();
    commit(root, CODE, 'code');
    const { text } = await run(
      'post',
      '12',
      await plan(),
      'code-reviewer=ok',
      'security-reviewer=blocker',
    );
    expect(text).toMatch(/^Nichts eingetragen/);
    expect(comments[12]).toEqual([]);
  });

  it('trägt außerhalb einer Claude-Sitzung nichts ein', async () => {
    const { root, comments, reviewed, runIn, plan } = project();
    commit(root, CODE, 'code');
    const state = await plan();
    reviewed('code-reviewer', { session: '' });
    const { code, text } = await runIn('', 'post', '12', state, 'code-reviewer=ok');
    expect(code).toBe(2);
    expect(text).toContain('Claude-Sitzung');
    expect(comments[12]).toEqual([]);
  });

  it('schreibt einen Blocker ohne Einzelheiten, denn der Kommentar ist öffentlich', async () => {
    const { root, comments, run, plan } = project();
    commit(root, CODE, 'code');
    const state = await plan();
    // Auch ohne Beleg: Eine schlechte Nachricht geht nie verloren.
    const { text } = await run('post', '12', state, 'code-reviewer=blocker');
    expect(comments[12][0]).toContain('| code-reviewer | Blocker offen |');
    expect(text).toContain('code-reviewer: Blocker offen');
    expect((await run('post', '12', state, 'code-reviewer=blocker: Lücke in x.ts')).code).toBe(2);
  });

  it.each([
    [[], 'Aufruf'],
    [['post'], 'Aufruf'],
    [['post', '12', 'HEAD'], 'Aufruf'],
    [['post', 'zwölf', 'HEAD', 'code-reviewer=ok'], 'Aufruf'],
    [['post', '12', 'HEAD', 'code-reviewer=gut'], 'code-reviewer=gut'],
    [['post', '12', 'HEAD', 'planner=ok'], 'planner'],
    [['post', '12', 'gibtesnicht', 'code-reviewer=ok'], 'gibtesnicht'],
  ])('erklärt den Aufruf bei %j', async (args, expected) => {
    const { root, comments, run } = project();
    commit(root, CODE, 'code');
    const { code, text } = await run(...args);
    expect(code).toBe(2);
    expect(text).toContain(expected);
    expect(comments[12]).toEqual([]);
  });
});

describe('adopt', () => {
  it('übernimmt die Nachweise der Pull Requests, die in diesem stecken', async () => {
    const { root, comments, run } = project();
    commit(root, CODE, 'code');
    const own = git(root, 'rev-parse', 'HEAD');
    comments[13].push(
      formatProof([
        { reviewer: 'code-reviewer', ok: true, commit: own },
        { reviewer: 'react-reviewer', ok: true, commit: 'f'.repeat(40) },
      ]),
    );
    const { code, text } = await run('adopt', '12', '13');
    expect(code).toBe(0);
    expect(readProofs(comments[12])).toEqual([
      { reviewer: 'code-reviewer', ok: true, commit: own },
    ]);
    expect(text).toContain('vollständig');
  });

  it('übernimmt auch einen Blocker, dessen Commit umgeschrieben wurde', async () => {
    const { root, comments, run } = project();
    commit(root, CODE, 'code');
    comments[13].push(
      formatProof([{ reviewer: 'react-reviewer', ok: false, commit: 'f'.repeat(40) }]),
    );
    expect((await run('adopt', '12', '13')).text).toContain('react-reviewer: Blocker offen');
  });

  it('sagt es, wenn es nichts zu übernehmen gibt', async () => {
    const { root, comments, run } = project();
    commit(root, CODE, 'code');
    expect((await run('adopt', '12', '13')).code).toBe(2);
    expect(comments[12]).toEqual([]);
  });
});

describe('Protokoll der Läufe', () => {
  const event = (kind, agentId, ts, extra = {}) =>
    JSON.stringify({
      ts,
      agent: 'code-reviewer',
      agentId,
      event: kind,
      session: 'aaaaaaaa',
      ...extra,
    });

  it('ordnet Anfang und Ende einander zu, auch bei fortgesetzten Prüfern und über beide Dateien', () => {
    const folder = newFolder('flovu-runs-');
    mkdirSync(join(folder, '.claude/state'), { recursive: true });
    writeFileSync(
      join(folder, '.claude/state/events.1.jsonl'),
      `${event('agent_start', 'a1', '2026-01-01T10:00:00Z')}\n`,
    );
    writeFileSync(
      join(folder, '.claude/state/events.jsonl'),
      [
        event('agent_stop', 'a1', '2026-01-01T10:05:00Z'),
        event('agent_start', 'a1', '2026-01-01T11:00:00Z'),
        'abgeschnitten{',
        event('agent_stop', 'a1', '2026-01-01T11:05:00Z'),
        event('agent_start', 'b2', '2026-01-01T12:00:00Z', { agent: 'react-reviewer' }),
      ].join('\n'),
    );
    expect(
      readRuns(folder).map(({ reviewer, session, start, end }) => [
        reviewer,
        session,
        start.slice(11, 16),
        end?.slice(11, 16) ?? null,
      ]),
    ).toEqual([
      ['code-reviewer', 'aaaaaaaa', '10:00', '10:05'],
      ['code-reviewer', 'aaaaaaaa', '11:00', '11:05'],
      ['react-reviewer', 'aaaaaaaa', '12:00', null],
    ]);
  });

  it('meldet ein fehlendes Protokoll, statt es für leer zu halten', () => {
    expect(() => readRuns(newFolder('flovu-runs-'))).toThrow('Protokoll');
  });
});
