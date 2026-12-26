import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { EXIT, LIMIT_MS } from '../../.claude/hooks/lib/quick-check.mjs';
import {
  REPO,
  clonedRepo,
  commit,
  git,
  removeFolders,
  removeTemplate,
  write,
} from '../../.claude/hooks/test/throwaway-repo.mjs';

// Der echte Befehl in einem Wegwerf-Repo. Die Werkzeuge dort sind Ersatz: Sie schreiben ihren Aufruf und enden mit
// dem Code aus `<werkzeug>.exit`.
afterEach(removeFolders);
afterAll(removeTemplate);

const CLI = join(REPO, 'tools/quick-check/cli.mjs');
const STUB = (name) => `const fs = require('node:fs');
console.log('${name} ' + process.argv.slice(2).join(' '));
process.exitCode = fs.existsSync('${name}.exit') ? Number(fs.readFileSync('${name}.exit', 'utf8')) : 0;
`;
const TOOLS = {
  tsc: 'node_modules/typescript/bin/tsc',
  depcruise: 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
  prettier: 'node_modules/prettier/bin/prettier.cjs',
  eslint: 'node_modules/eslint/bin/eslint.js',
};
const SCRIPTS = {
  typecheck:
    'tsc -p tsconfig.typecheck.json --noEmit && tsc -p apps/web-staff/tsconfig.json --noEmit',
  lint: 'node --max-old-space-size=512 ./node_modules/eslint/bin/eslint.js --concurrency=2 .',
  depcruise: 'depcruise apps --exclude "(a|b)"',
  'format:check': 'prettier --check .',
  'check:docs': 'node tools/docs.cjs',
  'check:migrations': 'node tools/migrations.cjs',
  'check:architektur': 'node tools/architecture.cjs',
  'check:traces': 'node tools/traces.cjs',
};

function project() {
  const { main: root } = clonedRepo('flovu-quick-check-');
  write(root, 'package.json', JSON.stringify({ name: 'x', scripts: SCRIPTS }));
  write(root, '.gitignore', 'node_modules/\n*.exit\n');
  for (const name of ['docs', 'migrations', 'architecture', 'traces'])
    write(root, `tools/${name}.cjs`, STUB(name));
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'project');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(root, 'switch', '-q', '-c', 'feat/x');
  for (const [name, path] of Object.entries(TOOLS)) {
    write(
      root,
      path,
      name === 'depcruise'
        ? STUB(name).replace("const fs = require('node:fs');", "import fs from 'node:fs';")
        : STUB(name),
    );
  }
  return root;
}

function quickCheck(root, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8' });
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
}
const FOREIGN_IMPORT = "import { a } from '@fluvo/module-printing';";
const MODULE_FILE = 'packages/modules/voice/src/x.ts';
/** Schreibt an den Schreib-Sperren vorbei, wie `echo … >> datei`. */
function appendByShell(root, file, line) {
  write(root, file, '');
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      `require('node:fs').appendFileSync(process.argv[1], process.argv[2] + '\\n')`,
      file,
      line,
    ],
    { cwd: root },
  );
  if (result.status !== 0) throw new Error(String(result.stderr));
}

describe('pnpm check:quick', () => {
  it('ist nach einer sauberen Änderung grün', () => {
    const root = project();
    write(root, MODULE_FILE, 'export const a = 1;\n');
    const { status, text } = quickCheck(root);
    expect(text).toContain('grün');
    expect(status).toBe(EXIT.green);
  });

  it('meldet einen per Befehlszeile geschriebenen Import eines fremden Moduls', () => {
    const root = project();
    appendByShell(root, MODULE_FILE, FOREIGN_IMPORT);
    const { status, text } = quickCheck(root);
    expect(status).toBe(EXIT.findings);
    expect(text).toContain(`${MODULE_FILE} — Modul "voice" importiert Modul "printing"`);
  });

  it('meldet alle Funde auf einmal, mit Weg zur Reparatur', () => {
    const root = project();
    appendByShell(root, MODULE_FILE, FOREIGN_IMPORT);
    for (const name of ['tsc', 'eslint', 'depcruise', 'prettier', 'docs', 'traces'])
      write(root, `${name}.exit`, '1');
    const { status, text } = quickCheck(root);
    expect(status).toBe(EXIT.findings);
    for (const name of [
      'Verbotene Inhalte',
      'Typen (tsconfig.typecheck.json)',
      'Lint',
      'Modulgrenzen',
      'Format',
      'Doku-Grenzen',
      'Prozess-Spuren',
    ]) {
      expect(text).toContain(`ROT · ${name}`);
    }
    expect(text).toContain('Reparieren:');
    expect(text).toContain(`eslint --no-warn-ignored -- ${MODULE_FILE}`);
    expect(text).toContain('depcruise apps --exclude (a|b)');
  });

  it('kostet ohne eigene Änderung keine Zeit', () => {
    const { status, text } = quickCheck(project());
    expect(status).toBe(EXIT.green);
    expect(text).toContain('Keine Änderung');
  });

  it('unterscheidet ein abgestürztes Werkzeug von einem Fund', () => {
    const root = project();
    write(root, MODULE_FILE, 'export const a = 1;\n');
    write(root, 'eslint.exit', '134');
    const { status, text } = quickCheck(root);
    expect(status).toBe(EXIT.incomplete);
    expect(text).toContain('NICHT GEPRÜFT · Lint');
  });

  it('ein Fund wiegt schwerer als ein Absturz', () => {
    const root = project();
    write(root, MODULE_FILE, 'export const a = 1;\n');
    write(root, 'eslint.exit', '134');
    write(root, 'tsc.exit', '2');
    expect(quickCheck(root).status).toBe(EXIT.findings);
  });

  it('hält an, wenn der Vergleichsstand fehlt, statt grün zu melden', () => {
    const root = project();
    git(root, 'update-ref', '-d', 'refs/remotes/origin/main');
    const { status, text } = quickCheck(root);
    expect([EXIT.green, EXIT.incomplete]).not.toContain(status);
    expect(text).toContain('git fetch origin main');
  });

  it('kürzt lange Ausgaben und nennt den Befehl für den Rest', () => {
    const root = project();
    write(root, MODULE_FILE, 'export const a = 1;\n');
    write(
      root,
      'tools/traces.cjs',
      "for (let i = 0; i < 500; i += 1) console.log('line ' + i); process.exitCode = 1;\n",
    );
    const { text } = quickCheck(root);
    expect(text).toContain('line 5');
    expect(text).not.toContain('line 499');
    expect(text).toMatch(/weitere Zeilen.*pnpm check:traces/);
  });

  it('bleibt mit ihrer Zeitgrenze unter zwei Minuten', () => {
    expect(LIMIT_MS).toBeLessThan(120_000);
  });
});

describe('vor dem Hochladen (--push)', () => {
  const head = (root) => git(root, 'rev-parse', 'HEAD');

  it('prüft den Commit, nicht nur den Ordner', () => {
    const root = project();
    commit(root, MODULE_FILE, 'add', `${FOREIGN_IMPORT}\n`);
    write(root, MODULE_FILE, 'export const fixedButNotCommitted = 1;\n');
    const { status, text } = quickCheck(root, '--push', head(root));
    expect(status).toBe(EXIT.findings);
    expect(text).toContain('importiert Modul "printing"');
    expect(text).toContain('nicht eingecheckt');
  });

  it('findet einen Schlüssel, den ein späterer Commit wieder entfernt', () => {
    const root = project();
    commit(root, 'docs/x.md', 'add', `token: ${'ghp_' + 'A'.repeat(36)}\n`);
    commit(root, 'docs/x.md', 'remove', 'clean\n');
    const { status, text } = quickCheck(root, '--push', head(root));
    expect(status).toBe(EXIT.findings);
    expect(text).toContain('GitHub-Token');
    expect(text).not.toContain('AAAAAAAA');
  });

  it('findet einen Schlüssel in der Nachricht eines Commits oder Tags', () => {
    const root = project();
    const token = 'ghp_' + 'A'.repeat(36);
    commit(root, 'docs/x.md', `use ${token}`, 'clean\n');
    const byCommit = quickCheck(root, '--push', head(root));
    expect(byCommit.status).toBe(EXIT.findings);
    expect(byCommit.text).toMatch(/Nachricht von Commit [0-9a-f]+ — GitHub-Token/);
    expect(byCommit.text).not.toContain('AAAAAAAA');

    git(root, 'tag', '-a', 'v1', '-m', `use ${token}`, 'origin/main');
    const byTag = quickCheck(root, '--push', git(root, 'rev-parse', 'v1'));
    expect(byTag.status).toBe(EXIT.findings);
    expect(byTag.text).toMatch(/Nachricht von Tag v1 — GitHub-Token/);
  });

  it('prüft mit --contents nur die Inhalte', () => {
    const root = project();
    commit(root, MODULE_FILE, 'add', 'export const a = 1;\n');
    write(root, 'tsc.exit', '1');
    expect(quickCheck(root, '--contents', head(root)).status).toBe(EXIT.green);
    commit(root, MODULE_FILE, 'change', `${FOREIGN_IMPORT}\n`);
    expect(quickCheck(root, '--contents', head(root)).status).toBe(EXIT.findings);
  });

  it('sagt bei einem anderen Zweig, dass nur Inhalte geprüft sind', () => {
    const root = project();
    commit(root, MODULE_FILE, 'add', `${FOREIGN_IMPORT}\n`);
    const other = head(root);
    git(root, 'switch', '-q', '-c', 'elsewhere', 'origin/main');
    write(root, 'tsc.exit', '1');
    const { status, text } = quickCheck(root, '--push', other);
    expect(status).toBe(EXIT.findings);
    expect(text).toContain('importiert Modul "printing"');
    expect(text).toContain('nicht ausgecheckt');
    expect(text).not.toContain('Typen (');
  });

  it('nennt die vorgesehenen Prüfer als Hinweis und hält deshalb nicht an', () => {
    const root = project();
    commit(root, 'docs/x.md', 'note');
    expect(quickCheck(root, '--push', head(root)).text).not.toContain('Prüfer');
    commit(root, MODULE_FILE, 'add', 'export const a = 1;\n');
    const { status, text } = quickCheck(root, '--push', head(root));
    expect(status).toBe(EXIT.green);
    expect(text).toMatch(/^Hinweis: Vorgesehene Prüfer: code-reviewer, .*voice-integrator/m);
  });

  it('lehnt unbekannte Angaben ab', () => {
    const { status } = quickCheck(project(), '--unbekannt');
    expect([EXIT.green, EXIT.incomplete]).not.toContain(status);
  });
});
