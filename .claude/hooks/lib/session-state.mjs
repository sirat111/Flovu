// Der Stand des Repos für den Start-Text: Roadmap, Arbeitspakete, offene Fragen, letzte Übergabe, Git. Er kommt aus dem
// Ordner der Sitzung; der Hauptordner kann auf einem anderen Zweig stehen.
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readGit } from './git.mjs';
import { readQuestions } from '../../../tools/work-packages/questions.mjs';
import { isOpen, readWorkPackages, tableRow } from '../../../tools/work-packages/work-packages.mjs';

async function checkoutAt(dir) {
  const paths = await readGit(
    dir,
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
  );
  if (paths === null) return null;
  const [top, common] = paths.split(/\r?\n/);
  return { top, repository: realpathSync.native(common) };
}

/** Wurzel des Ordners, in dem die Sitzung arbeitet; der Projektordner, wenn der weg ist oder nicht zu diesem Repo gehört. */
async function sessionFolder({ root, cwd }) {
  const [project, own] = await Promise.all([checkoutAt(root), checkoutAt(cwd)]);
  return own !== null && own.repository === project?.repository ? own.top : root;
}

// Zeilen kappen: die Roadmap darf lange Zellen haben, der Sitzungskontext nicht.
const clip = (line, max = 300) => (line.length > max ? line.slice(0, max) + ' …' : line);

function roadmap(read) {
  const current = read('docs/roadmap.md')
    .split(/\r?\n/)
    .filter((l) => /^\|/.test(l) && /(in Arbeit|als Nächstes)/i.test(l));
  return current.length
    ? ['', '## Aktuell laut docs/roadmap.md', ...current.slice(0, 5).map((l) => clip(l))]
    : [];
}

function workPackages(folder) {
  // Eine unlesbare Datei (gesperrt, gerade verschwunden) darf nicht den ganzen Start-Text kosten.
  try {
    const packages = readWorkPackages(folder).filter(isOpen);
    return [
      '',
      `## Offene Arbeitspakete (${packages.length}) — nach Rang, alle mit \`pnpm backlog\``,
      ...(packages.length ? packages.slice(0, 10).map((p) => clip(tableRow(p), 220)) : ['- keine']),
    ];
  } catch (error) {
    return ['', `## Arbeitspakete nicht lesbar: ${error.message}`];
  }
}

// Konzept-Artefakte: nur Zählstand. Seit ADR 0014 gibt es keine feste Reihenfolge mehr.
function conceptArtifacts(read) {
  const artifacts = read('docs/konzept/README.md')
    .split(/\r?\n/)
    .filter((l) => /^\|\s*K\d+\s*\|/.test(l))
    .map((l) =>
      l
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim()),
    );
  if (!artifacts.length) return [];
  const done = artifacts.filter((a) => /abgenommen/i.test(a[3] || '')).length;
  return [
    '',
    `## Konzept-Artefakte — ${done} von ${artifacts.length} abgenommen (docs/konzept/README.md); entstehen fallweise mit dem Code (ADR 0014)`,
  ];
}

function openQuestions(read) {
  const open = readQuestions(read('docs/open-questions.md')).filter((question) => question.open);
  if (!open.length) return [];
  return [
    '',
    `## Offene Fragen (${open.length}) — nicht raten, Sirat fragen`,
    ...open.slice(0, 12).map(({ title }) => `- ${title}`),
    ...(open.length > 12 ? [`- … und ${open.length - 12} weitere in docs/open-questions.md`] : []),
  ];
}

function lastHandoff(folder) {
  const dir = join(folder, 'docs', 'handoffs');
  if (!existsSync(dir)) return [];
  const last = readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f))
    .sort()
    .at(-1);
  if (!last) return [];
  return [
    '',
    `## Letzte Übergabe: docs/handoffs/${last}`,
    readFileSync(join(dir, last), 'utf8').split(/\r?\n/).slice(0, 40).join('\n'),
  ];
}

// Business Brain: die letzten Operationen (nur Überschriften — keine Inhalte, keine Zahlen)
function businessBrain() {
  const vault = process.env.FLUVO_BUSINESS_BRAIN || 'C:/Users/sirat/Business_Brain/Business_Brain';
  if (!existsSync(join(vault, 'log.md'))) {
    return [
      '',
      `## Business Brain nicht gefunden unter ${vault} — Sirat fragen, bevor du Geschäftliches behauptest.`,
    ];
  }
  const ops = readFileSync(join(vault, 'log.md'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^## \[/.test(l));
  return [
    '',
    `## Business Brain (${vault}) — nur lesen, Einstieg über index.md`,
    ...ops.slice(-4).map((l) => '- ' + l.replace(/^##\s*/, '')),
  ];
}

async function gitStatus(folder) {
  const status = await readGit(folder, 'status', '--short', '--branch');
  if (status === null) return ['', `## Git-Stand nicht lesbar in ${folder}`];
  const lines = status.split(/\r?\n/);
  return [
    '',
    `## Git in ${folder}`,
    ...lines.slice(0, 15),
    ...(lines.length > 15 ? [`… ${lines.length - 15} weitere`] : []),
  ];
}

export async function report(session) {
  const folder = await sessionFolder(session);
  const read = (file) =>
    existsSync(join(folder, file)) ? readFileSync(join(folder, file), 'utf8') : '';
  return [
    existsSync(join(folder, 'package.json'))
      ? 'Arbeitsmodus: Code existiert. Produktionscode trotzdem nur auf ausdrückliche Ansage von Sirat.'
      : 'Arbeitsmodus: Discovery-Phase — es gibt noch keinen Code. Produktionscode nur auf ausdrückliche Ansage von Sirat.',
    ...roadmap(read),
    ...workPackages(folder),
    ...conceptArtifacts(read),
    ...openQuestions(read),
    ...lastHandoff(folder),
    ...businessBrain(),
    ...(await gitStatus(folder)),
  ];
}
