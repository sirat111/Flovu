// SessionStart: gibt dem Agenten den aktuellen Stand mit — Bauschritt, offene Fragen, letzte Übergabe.
// Die Ausgabe (stdout) landet im Kontext der Sitzung. Bewusst kurz gehalten.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readInput, projectDir } from './lib.mjs';
import { isOpen, readWorkPackages, tableRow } from '../../tools/work-packages/work-packages.mjs';

const root = projectDir(readInput());
const read = (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : '');
const out = ['# flovu — Stand zu Sitzungsbeginn', ''];

// Die Desktop-App startet Sitzungen in Arbeitsordnern mit den Einstellungen und Hooks des Hauptordners. Steht der
// auf einem älteren Zweig, fehlen neuere Hooks ohne jede Meldung.
const HOOK_FILES = ['.claude/settings.json', '.claude/hooks', 'tools/work-packages/work-packages.mjs', ':(exclude).claude/hooks/test'];
const missing = spawnSync('git', ['log', '--format=%h %s', 'HEAD..origin/main', '--', ...HOOK_FILES], { cwd: root, encoding: 'utf8' });
if (missing.status !== 0) {
  out.push(`Stand der Hooks nicht prüfbar (kein Vergleich mit origin/main in ${root}).`, '');
} else if (missing.stdout.trim()) {
  const commits = missing.stdout.trim().split(/\r?\n/);
  const branch = (spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).stdout || '').trim();
  out.push(
    '## ACHTUNG: Hooks veraltet',
    `Die Hooks dieser Sitzung laufen aus ${root} (${branch ? `Zweig ${branch}` : 'kein Zweig'}). Dort fehlt gegenüber main:`,
    ...commits.slice(0, 5).map((c) => `- ${c}`),
    ...(commits.length > 5 ? [`- … und ${commits.length - 5} weitere`] : []),
    'Sirat melden; den Zweig dort nicht selbst umstellen.',
    ...(read('.claude/settings.json').includes('pr-merge-guard')
      ? []
      : ['Den Merge-Wächter nach `gh pr create` von Hand starten, im Hintergrund: node .claude/hooks/pr-merge-guard.mjs <Nummer>']),
    '',
  );
}

out.push(existsSync(join(root, 'package.json'))
  ? 'Arbeitsmodus: Code existiert. Produktionscode trotzdem nur auf ausdrückliche Ansage von Sirat.'
  : 'Arbeitsmodus: Discovery-Phase — es gibt noch keinen Code. Produktionscode nur auf ausdrückliche Ansage von Sirat.');

const roadmap = read('docs/roadmap.md');
// Zeilen kappen: die Roadmap darf lange Zellen haben, der Sitzungskontext nicht.
const clip = (l, n = 300) => (l.length > n ? l.slice(0, n) + ' …' : l);
const current = roadmap.split(/\r?\n/).filter((l) => /^\|/.test(l) && /(in Arbeit|als Nächstes)/i.test(l));
if (current.length) out.push('', '## Aktuell laut docs/roadmap.md', ...current.slice(0, 5).map((l) => clip(l)));

// Eine unlesbare Datei (gesperrt, gerade verschwunden) darf nicht den ganzen Start-Text kosten.
try {
  const packages = readWorkPackages(root).filter(isOpen);
  out.push('', `## Offene Arbeitspakete (${packages.length}) — nach Rang, alle mit \`pnpm backlog\``, ...(packages.length ? packages.slice(0, 10).map((p) => clip(tableRow(p), 220)) : ['- keine']));
} catch (error) {
  out.push('', `## Arbeitspakete nicht lesbar: ${error.message}`);
}

// Konzept-Artefakte: nur Zählstand. Seit ADR 0014 gibt es keine feste Reihenfolge mehr.
const artifacts = read('docs/konzept/README.md').split(/\r?\n/).filter((l) => /^\|\s*K\d+\s*\|/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
if (artifacts.length) {
  const done = artifacts.filter((a) => /abgenommen/i.test(a[3] || '')).length;
  out.push('', `## Konzept-Artefakte — ${done} von ${artifacts.length} abgenommen (docs/konzept/README.md); entstehen fallweise mit dem Code (ADR 0014)`);
}

const questions = read('docs/open-questions.md');
const open = questions.split(/\r?\n/).filter((l) => /^###\s/.test(l) && !/✅|erledigt|geschlossen/i.test(l));
if (open.length) {
  out.push('', `## Offene Fragen (${open.length}) — nicht raten, Sirat fragen`, ...open.slice(0, 12).map((l) => '- ' + l.replace(/^###\s*/, '')));
  if (open.length > 12) out.push(`- … und ${open.length - 12} weitere in docs/open-questions.md`);
}

const handoffDir = join(root, 'docs', 'handoffs');
if (existsSync(handoffDir)) {
  const notes = readdirSync(handoffDir).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f)).sort();
  const last = notes.at(-1);
  if (last) {
    const body = readFileSync(join(handoffDir, last), 'utf8').split(/\r?\n/).slice(0, 40).join('\n');
    out.push('', `## Letzte Übergabe: docs/handoffs/${last}`, body);
  }
}

// Business Brain: die letzten Operationen (nur Überschriften — keine Inhalte, keine Zahlen)
const vault = process.env.FLUVO_BUSINESS_BRAIN || 'C:/Users/sirat/Business_Brain/Business_Brain';
if (existsSync(join(vault, 'log.md'))) {
  const ops = readFileSync(join(vault, 'log.md'), 'utf8').split(/\r?\n/).filter((l) => /^## \[/.test(l));
  out.push('', `## Business Brain (${vault}) — nur lesen, Einstieg über index.md`, ...ops.slice(-4).map((l) => '- ' + l.replace(/^##\s*/, '')));
} else {
  out.push('', `## Business Brain nicht gefunden unter ${vault} — Sirat fragen, bevor du Geschäftliches behauptest.`);
}

const git = spawnSync('git', ['status', '--short', '--branch'], { cwd: root, encoding: 'utf8' }).stdout || '';
if (git.trim()) {
  const lines = git.trim().split(/\r?\n/);
  out.push('', '## Git', ...lines.slice(0, 15), ...(lines.length > 15 ? [`… ${lines.length - 15} weitere`] : []));
}

out.push('', 'Quelle der Wahrheit: docs/briefing.md. [FEST] nicht neu diskutieren. Sitzung mit /handoff abschließen.');
process.stdout.write(out.join('\n') + '\n');
