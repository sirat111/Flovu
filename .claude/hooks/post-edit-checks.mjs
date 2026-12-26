// PostToolUse (Write|Edit|MultiEdit): formatiert, prüft Typen und Modulgrenzen und warnt vor
// Personendaten in Logs. Läuft still durch, solange es noch keinen Code bzw. keine Werkzeuge gibt.
// Exit 2 = Rückmeldung an das Modell (die Datei ist bereits geschrieben).
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readInput, projectDir, checkoutFile, reject, findUp } from './lib.mjs';
import { codeFindings, isCodeFile } from './lib/code-patterns.mjs';

const input = readInput();
const filePath = (input.tool_input || {}).file_path;
if (!filePath) process.exit(0);
const abs = resolve(projectDir(input), filePath);
const { root, file } = checkoutFile(input, filePath);
// Typen und Modulgrenzen kosten je Änderung 5 bis 35 Sekunden. In Arbeitsordnern arbeiten mehrere Sitzungen
// gleichzeitig; dort prüfen das die Kurzprüfung vor dem Hochladen, `pnpm check` und die CI.
const inWorktree = root !== projectDir(input);
const outside = isAbsolute(file);
if (outside || !existsSync(abs) || file.startsWith('.claude/') || file.includes('node_modules/'))
  process.exit(0);

const isCode = isCodeFile(file);
const isFormattable = isCode || /\.(json|css|astro|md|ya?ml)$/.test(file);
/** @type {string[]} */
const findings = [];

/** @param {string} name */
const bin = (name) => {
  const p = join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
  return existsSync(p) ? p : null;
};
/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} cwd
 * @param {number} timeout
 */
const run = (cmd, args, cwd, timeout) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, shell: process.platform === 'win32' });

// 1) Formatierung — Prettier, falls installiert
const prettier = bin('prettier');
if (prettier && isFormattable)
  run(prettier, ['--write', '--log-level', 'silent', abs], root, 20000);

if (isCode) {
  const lines = readFileSync(abs, 'utf8').split(/\r?\n/);

  // 2) Personendaten in Logs, console im Produktivcode, Geld als Gleitkommazahl
  for (const { line, reason } of codeFindings(file, lines))
    findings.push(`${file}:${line} — ${reason}`);

  // 3) Typprüfung im nächstgelegenen Paket
  const tsc = bin('tsc');
  if (tsc && !inWorktree && /\.(ts|tsx|mts|cts)$/.test(file)) {
    const pkgDir = findUp(dirname(abs), 'tsconfig.json', root);
    if (pkgDir) {
      const r = run(tsc, ['--noEmit', '--pretty', 'false', '-p', pkgDir], root, 90000);
      if (r.status && r.stdout) {
        const errs = r.stdout.split(/\r?\n/).filter((l) => /error TS\d+/.test(l));
        if (errs.length)
          findings.push(
            `TypeScript meldet ${errs.length} Fehler:\n      ` + errs.slice(0, 12).join('\n      '),
          );
      }
    }
  }

  // 4) Modulgrenzen mit dependency-cruiser
  const depcruise = bin('depcruise');
  const hasConfig = [
    '.dependency-cruiser.cjs',
    '.dependency-cruiser.js',
    '.dependency-cruiser.mjs',
  ].some((f) => existsSync(join(root, f)));
  if (depcruise && hasConfig && !inWorktree && file.startsWith('packages/')) {
    const r = run(depcruise, ['--output-type', 'err', file], root, 60000);
    if (r.status)
      findings.push(
        'dependency-cruiser meldet einen Verstoß gegen die Paketgrenzen:\n      ' +
          (r.stdout || r.stderr || '').trim().split(/\r?\n/).slice(0, 12).join('\n      '),
      );
  }
}

if (findings.length) reject(`Prüfung nach Änderung an ${file}`, findings);
