// Statuszeile: Agent · Modell · Arbeitspakete · Git-Zweig · Hook-Blockaden heute · Kontext.
// Bekommt Sitzungsdaten als JSON auf stdin und gibt genau eine Zeile aus.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isOpen, readWorkPackages } from '../../tools/work-packages/work-packages.mjs';

/** @type {{ workspace?: { project_dir?: string }, cwd?: string, agent?: { name?: string }, model?: { display_name?: string }, context_window?: { used_percentage?: number } }} */
let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8') || '{}');
} catch {
  /* leere Eingabe */
}

const root = resolve(
  process.env.CLAUDE_PROJECT_DIR || input.workspace?.project_dir || input.cwd || process.cwd(),
);
/** @param {string} p */
const read = (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : '');
/**
 * @param {string} code
 * @param {string} s
 */
const c = (code, s) => `\x1b[${code}m${s}\x1b[0m`;
const parts = [];

parts.push(
  c(
    '1;36',
    (input.agent?.name || 'kein Agent').replace(/^./, (x) => x.toUpperCase()),
  ),
);
if (input.model?.display_name) parts.push(c('2', input.model.display_name));

try {
  const packages = readWorkPackages(root);
  const working = packages.filter((p) => /^in Arbeit/i.test(p.status)).map((p) => p.id);
  const open = packages.filter(isOpen).length;
  const blocked = packages.filter((p) => /^blockiert/i.test(p.status)).length;
  parts.push(
    working.length
      ? c('33', `${working.join(', ')} in Arbeit`) + c('2', ` (${open} offen)`)
      : c('2', `${open} AP offen`),
  );
  if (blocked) parts.push(c('31', `${blocked} blockiert`));
} catch {
  // Den Grund nennt der Start-Text; hier zählt, dass die übrige Zeile stehen bleibt.
  parts.push(c('31', 'Arbeitspakete nicht lesbar'));
}

const branch = (
  spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout ||
  ''
).trim();
if (branch) parts.push(c('2', '⎇ ') + branch);

const today = new Date().toISOString().slice(0, 10);
const stops = read('.claude/state/events.jsonl')
  .split(/\r?\n/)
  .filter((l) => l.includes(`"ts":"${today}`) && l.includes('"event":"blocked"')).length;
if (stops) parts.push(c('31', `⛔ ${stops} heute`));

const ctx = input.context_window?.used_percentage;
if (typeof ctx === 'number') parts.push(c(ctx > 80 ? '31' : '2', `Kontext ${Math.round(ctx)} %`));

process.stdout.write(parts.join(c('2', ' · ')) + '\n');
