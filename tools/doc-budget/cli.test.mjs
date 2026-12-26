import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { RULE_FILES, RULES_LIMIT, SKILL_LIMIT, budgets } from './doc-budget.mjs';

// Der Befehl läuft als eigener Prozess über einem Wegwerf-Ordner, dessen Dateien alle Grenzen einhalten.
const CLI = join(dirname(fileURLToPath(import.meta.url)), 'cli.mjs');

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const packageFile = (id) =>
  `# ${id} · Titel\n\n- **Status:** in Arbeit\n- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-02\n- **Roadmap-Schritt:** 3\n- **Entsteht Code?** nein\n- **Rang:** 2 — Nutzen: kurz\n`;

const words = (n) => Array.from({ length: n }, () => 'wort').join(' ');

function checkDocs(files = {}, removed = []) {
  const root = mkdtempSync(join(tmpdir(), 'flovu-check-docs-'));
  created.push(root);
  const all = {
    ...Object.fromEntries(
      budgets(['.claude/rules/kurz.md', '.claude/skills/kurz/SKILL.md'])
        .flatMap((b) => b.files)
        .map((file) => [file, 'kurz']),
    ),
    'docs/arbeitspakete/README.md': '# Arbeitspakete',
    'docs/arbeitspakete/AP-001-eins.md': packageFile('AP-001'),
    'docs/decisions/0001-eins.md': 'x',
    'packages/db/migrations/0001_one.sql': 'x',
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  for (const file of removed) rmSync(join(root, file));
  const result = spawnSync(process.execPath, [CLI, root], { encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

describe('check:docs', () => {
  it('is green for unique numbers and complete headers', () => {
    expect(checkDocs()).toMatchObject({ status: 0 });
  });

  it.each([
    ['AP-001', { 'docs/arbeitspakete/AP-001-zwei.md': packageFile('AP-001') }],
    ['0001', { 'docs/decisions/0001-zwei.md': 'x' }],
    ['0001', { 'docs/archiv/alt/decisions/0001-zwei.md': 'x' }],
    ['0001', { 'packages/db/migrations/0001_two.sql': 'x' }],
  ])('is red when number %s is used twice, and names both files', (number, extra) => {
    const { status, output } = checkDocs(extra);
    expect(status).toBe(1);
    expect(output).toContain(`${number} doppelt`);
    expect(output).toContain(Object.keys(extra)[0]);
  });

  it('is red for a package the overview cannot read', () => {
    const { status, output } = checkDocs({
      'docs/arbeitspakete/AP-002-zwei.md': '# AP-002 · Titel\n',
    });
    expect(status).toBe(1);
    expect(output).toContain('AP-002-zwei.md');
  });

  it('is red for a package whose file name keeps it out of the overview', () => {
    const { status, output } = checkDocs({ 'docs/arbeitspakete/AP-002.md': packageFile('AP-002') });
    expect(status).toBe(1);
    expect(output).toContain('docs/arbeitspakete/AP-002.md');
  });

  it('is red when the table comes back into the readme, and names the way out', () => {
    const { status, output } = checkDocs({
      'docs/arbeitspakete/README.md':
        '# Arbeitspakete\n\n| 2 | [AP-001](AP-001-eins.md) | Titel |\n',
    });
    expect(status).toBe(1);
    expect(output).toContain('convert-table');
  });

  it('is red with a plain message when a folder is there but holds none of its files', () => {
    const { status, output } = checkDocs({}, [
      '.claude/rules/kurz.md',
      '.claude/skills/kurz/SKILL.md',
    ]);
    expect(status).toBe(1);
    expect(output).toContain(`${RULE_FILES}: fehlt`);
    expect(output).toContain('.claude/skills/: fehlt');
    expect(output).not.toContain('EISDIR');
  });

  it('is red when the files every session reads are too long together, though each is short enough', () => {
    const { status, output } = checkDocs({
      '.claude/rules/eins.md': words(RULES_LIMIT / 2),
      '.claude/rules/zwei.md': words(RULES_LIMIT / 2),
    });
    expect(status).toBe(1);
    expect(output).toContain(`${RULE_FILES}: ${RULES_LIMIT + 3} Wörter, Grenze ${RULES_LIMIT}`);
  });

  it('is red for a skill over its limit, and names it', () => {
    const { status, output } = checkDocs({ '.claude/skills/neu/SKILL.md': words(SKILL_LIMIT + 1) });
    expect(status).toBe(1);
    expect(output).toContain('.claude/skills/neu/SKILL.md');
  });

  it('warns close to a word limit and stays green', () => {
    const { limit } = budgets([]).find((b) => b.name === 'docs/roadmap.md');
    const near = words(limit - 1);
    const { status, output } = checkDocs({ 'docs/roadmap.md': near });
    expect(status).toBe(0);
    expect(output).toMatch(/Warnung.*docs\/roadmap\.md/);
  });
});
