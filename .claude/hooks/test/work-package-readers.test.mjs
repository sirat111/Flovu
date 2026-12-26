import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Start-Text und Statuszeile lesen die Pakete aus ihren Dateien. Die alte Tabelle in der README darf noch
// daliegen: Der Hauptordner, aus dem die Hooks laufen, kann auf einem älteren Zweig stehen.
const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PACKAGES = [
  ['AP-003', 'fertig (geprüft)', '1'],
  ['AP-004', 'in Arbeit (Epic, belegt keinen WIP-Platz)', '10'],
  ['AP-005', 'blockiert', '9'],
  ['AP-006', 'vorgeschlagen', '2.5'],
];
const OLD_TABLE = `| Rang | AP | Titel | Status |\n|---|---|---|---|\n${PACKAGES.map(
  ([id, status, rank]) =>
    `| ${rank} | [${id}](${id}-x.md) | Titel | ${status} | 3 | nein | alt | 2026-12-02 |`,
).join('\n')}\n`;

function project(readme) {
  const root = mkdtempSync(join(tmpdir(), 'flovu-readers-'));
  created.push(root);
  const dir = join(root, 'docs', 'arbeitspakete');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'README.md'), readme);
  for (const [id, status, rank] of PACKAGES) {
    writeFileSync(
      join(dir, `${id}-x.md`),
      `# ${id} · Titel\n\n- **Status:** ${status}\n- **Angelegt:** 2026-12-01 · **Zuletzt geändert:** 2026-12-02\n- **Roadmap-Schritt:** 3\n- **Entsteht Code?** nein\n- **Rang:** ${rank} — Nutzen: „blockiert“ kommt hier nur im Text vor\n`,
    );
  }
  return root;
}

function run(hook, root) {
  const result = spawnSync(process.execPath, [join(HOOKS, hook)], {
    input: JSON.stringify({ cwd: root }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, FLUVO_BUSINESS_BRAIN: join(root, 'none') },
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  return result.stdout;
}

describe.each([
  ['with the old table', OLD_TABLE],
  ['without a table', '# Arbeitspakete\n'],
])('readers of the packages, readme %s', (_, readme) => {
  it('the start text lists the open packages by rank', () => {
    const output = run('session-start.mjs', project(readme));
    expect(output).toContain('## Offene Arbeitspakete (3)');
    expect(output.match(/^\| [\d.]+ \| \[AP-\d+/gm)).toEqual([
      '| 2.5 | [AP-006',
      '| 9 | [AP-005',
      '| 10 | [AP-004',
    ]);
  });

  it('the status line counts by status', () => {
    const output = run('statusline.mjs', project(readme));
    expect(output).toContain('AP-004 in Arbeit');
    expect(output).toContain('(3 offen)');
    expect(output).toContain('1 blockiert');
  });
});

// Ein Ordner mit dem Namen eines Pakets lässt sich nicht als Datei lesen, wie eine gesperrte Datei.
it('both still answer when a package cannot be read, and say so', () => {
  const root = project('# Arbeitspakete\n');
  mkdirSync(join(root, 'docs', 'arbeitspakete', 'AP-007-ordner.md'));
  writeFileSync(join(root, 'docs', 'open-questions.md'), '### Q1 · Frage\n');
  const text = run('session-start.mjs', root);
  expect(text).toMatch(/Arbeitspakete nicht lesbar.*EISDIR/);
  expect(text).toContain('## Offene Fragen (1)');
  expect(run('statusline.mjs', root)).toContain('Arbeitspakete nicht lesbar');
});

it('both answer in a project without packages', () => {
  const root = mkdtempSync(join(tmpdir(), 'flovu-readers-'));
  created.push(root);
  expect(run('session-start.mjs', root)).toContain('## Offene Arbeitspakete (0)');
  expect(run('statusline.mjs', root)).toContain('0 AP offen');
});
