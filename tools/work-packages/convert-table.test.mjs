import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { convertTable } from './convert-table.mjs';

const file = (
  id,
  { status = 'in Arbeit', rank = '2 — Nutzen: kurz', changed = '2026-12-02', body = '' } = {},
) =>
  `# ${id} · Titel\n\n- **Status:** ${status}\n- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** ${changed}\n- **Roadmap-Schritt:** 3\n- **Entsteht Code?** nein\n- **Rang:** ${rank}\n\n## Ziel\n\n${body}\n`;
const row = (id, cells = {}) => {
  const all = {
    rank: '2',
    title: 'Titel',
    status: 'in Arbeit',
    roadmap: '3',
    code: 'nein',
    reason: 'Nutzen: kurz',
    changed: '2026-12-02',
    ...cells,
  };
  return `| ${all.rank} | [${id}](${id}-x.md) | ${all.title} | ${all.status} | ${all.roadmap} | ${all.code} | ${all.reason} | ${all.changed} |`;
};
const readme = (...rows) => `# Arbeitspakete\n\n| Rang | AP |\n|---|---|\n${rows.join('\n')}\n`;
const files = (entries) =>
  new Map(Object.entries(entries).map(([id, text]) => [`${id}-x.md`, text]));
const convertOne = (cells, options) =>
  convertTable(readme(row('AP-001', cells)), files({ 'AP-001': file('AP-001', options) }));

describe('convertTable', () => {
  it('replaces the table by the fixed text and leaves matching files alone', () => {
    const result = convertOne();
    expect(result.readme).toContain('pnpm backlog');
    expect(result.readme).not.toMatch(/^\|.*AP-001/m);
    expect(result).toMatchObject({ changedFiles: new Map(), taken: [], missing: [] });
  });

  it('is finished when there is no table left', () => {
    expect(convertTable(convertOne().readme, files({ 'AP-001': file('AP-001') }))).toBeUndefined();
  });

  it.each([
    [
      'an addition to the status',
      { status: 'in Arbeit (Epic, belegt keinen WIP-Platz)' },
      { status: 'in Arbeit (Epic, belegt keinen WIP-Platz)' },
    ],
    ['the rank the table was sorted by', { rank: '2.5' }, { rank: '2.5 — Nutzen: kurz' }],
    ['a later date', { changed: '2026-12-09' }, { changed: '2026-12-09' }],
  ])('takes %s into the header, and says so', (_, cells, expected) => {
    // Dieselben Zeilen stehen auch im Text darunter und bleiben dort, wie sie sind.
    const body = '- **Status:** in Arbeit\n- **Rang:** 2 — alt\n**Zuletzt geändert:** 2026-12-02';
    const { changedFiles, taken, missing } = convertOne(cells, { body });
    expect(changedFiles.get('AP-001-x.md')).toBe(file('AP-001', { ...expected, body }));
    expect(taken).toHaveLength(1);
    expect(taken[0]).toContain('AP-001');
    expect(missing).toEqual([]);
  });

  it('keeps the later date of the file', () => {
    expect(convertOne({ changed: '2026-11-30' })).toMatchObject({
      changedFiles: new Map(),
      taken: [],
      missing: [],
    });
  });

  it.each([
    [
      'a status that contradicts the file',
      { status: 'fertig (geprüft)' },
      {},
      /Status.*fertig \(geprüft\)/,
    ],
    [
      'a rank the file has no readable place for',
      { rank: '2.5' },
      { rank: 'hoch — Nutzen: kurz', body: '- **Rang:** 7 — alt' },
      /Rang.*2\.5/,
    ],
    ['a missing rank that contradicts the file', { rank: '—' }, {}, /Rang.*—/],
    ['a title with more in it', { title: 'Titel: Kabel tauschen' }, {}, /Titel.*kabel, tauschen/],
    ['a different code decision', { code: 'ja — Sirat 2026-12-05' }, {}, /Code.*2026-12-05/],
    ['a different roadmap step', { roadmap: 'R2' }, {}, /Roadmap.*r2/],
    // Kurze Wörter kommen im Text darunter leicht vor; hier zählt nur der Kopf.
    ['the opposite code decision', { code: 'ja' }, { body: 'Ja, so bauen.' }, /Code.*ja/],
    ['another roadmap step', { roadmap: '5' }, { body: 'Danach Stufe 5.' }, /Roadmap.*5/],
    [
      'a reason with more in it',
      { reason: 'Nutzen: kurz; Kabel fehlt' },
      {},
      /Warum.*kabel, fehlt/,
    ],
  ])('leaves the file alone and reports %s', (_, cells, options, pattern) => {
    const { changedFiles, missing } = convertOne(cells, options);
    expect(changedFiles).toEqual(new Map());
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatch(/^AP-001: /);
    expect(missing[0]).toMatch(pattern);
  });

  it('does not report the same facts in other words of the file', () => {
    const { missing } = convertOne(
      { code: 'nein — „Kabel“ zuerst' },
      { body: 'Zuerst das Kabel.' },
    );
    expect(missing).toEqual([]);
  });

  it('stops when a row has no file, because its content would be lost, also without a rank', () => {
    const table = readme(row('AP-001'), row('AP-002', { rank: '—' }));
    expect(() => convertTable(table, files({ 'AP-001': file('AP-001') }))).toThrow(/AP-002/);
  });
});

describe('convert-table command', () => {
  const CLI = join(dirname(fileURLToPath(import.meta.url)), 'convert-table.mjs');
  const created = [];
  afterEach(() => {
    for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function git(repo, ...args) {
    const identity = [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
    ];
    const result = spawnSync('git', [...identity, ...args], { cwd: repo, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  }

  function repository() {
    const repo = mkdtempSync(join(tmpdir(), 'flovu-convert-'));
    created.push(repo);
    const dir = join(repo, 'docs', 'arbeitspakete');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'README.md'),
      readme(row('AP-001', { rank: '2.5', title: 'Titel mit Kabel' })),
    );
    writeFileSync(join(dir, 'AP-001-x.md'), file('AP-001'));
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'table');
    return { repo, readmePath: join(dir, 'README.md'), packagePath: join(dir, 'AP-001-x.md') };
  }

  const run = (repo, ...args) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8' });

  it('converts the folder it runs in once and has nothing to do afterwards', () => {
    const { repo, readmePath, packagePath } = repository();
    const first = run(repo);
    expect(first.status).toBe(0);
    expect(first.stdout).toMatch(/AP-001: Titel.*kabel/);
    expect(readFileSync(readmePath, 'utf8')).not.toContain('AP-001');
    expect(readFileSync(packagePath, 'utf8')).toBe(file('AP-001', { rank: '2.5 — Nutzen: kurz' }));
    expect(run(repo).stdout).toContain('nichts zu tun');
  });

  it('takes the table of another state when the readme here is in conflict', () => {
    const { repo, readmePath, packagePath } = repository();
    writeFileSync(readmePath, '<<<<<<< HEAD\n=======\n>>>>>>> main\n');
    expect(run(repo, '--from', 'main').status).toBe(0);
    expect(readFileSync(readmePath, 'utf8')).toContain('pnpm backlog');
    expect(readFileSync(packagePath, 'utf8')).toContain('**Rang:** 2.5 —');
  });

  it('changes nothing when the other state or the arguments are wrong', () => {
    const { repo, readmePath } = repository();
    const before = readFileSync(readmePath, 'utf8');
    expect(run(repo, '--from', 'missing').status).not.toBe(0);
    expect(run(repo, 'main').status).not.toBe(0);
    expect(run(repo, '--from', '--output=written.txt').status).not.toBe(0);
    expect(readdirSync(repo).toSorted()).toEqual(['.git', 'docs']);
    expect(readFileSync(readmePath, 'utf8')).toBe(before);
  });
});
