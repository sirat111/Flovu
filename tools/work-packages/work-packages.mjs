// Übersicht der Arbeitspakete aus den Kopfzeilen ihrer Dateien (docs/arbeitspakete/AP-*.md). Es gibt keine
// zweite Liste: Zwei Zweige mit je einem neuen Paket hätten sonst immer dieselbe Datei geändert.
//
// Leser: `pnpm backlog`, das Cockpit, der Start-Text und die Statuszeile (.claude/hooks/), `pnpm check:docs`.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const PACKAGES_DIR = 'docs/arbeitspakete';
export const STATUSES = ['vorgeschlagen', 'freigegeben', 'in Arbeit', 'blockiert', 'fertig (geprüft)', 'verworfen'];

const FILE_NAME = /^(AP-\d+)-.*\.md$/;
// Was neben den Paketen im Ordner liegen darf: README, Vorlage und Begleitdateien, die ihr Paket im Namen tragen.
const OTHER_FILE = /^(?:README|_vorlage|[a-z]+-AP-\d+-.+)\.md$/;

export const isPackageFile = (name) => FILE_NAME.test(name);

// Ein falsch benanntes Paket fehlte in der Übersicht, ohne dass es jemand merkt.
export const misnamedFiles = (names) =>
  names.filter((name) => /\.md$/i.test(name) && !isPackageFile(name) && !OTHER_FILE.test(name));

export function parseWorkPackage(file, text) {
  const [head] = text.split(/^## /m);
  // `[^\S\n]` statt `\s`: Ein leeres Feld darf nicht den Anfang der nächsten Zeile verschlucken.
  const field = (pattern) => (new RegExp(`\\*\\*${pattern}\\*\\*[^\\S\\n]*(.*)$`, 'm').exec(head)?.[1] ?? '').trim();
  const [, titleId = '', title = ''] = /^#[^\S\n]+(?:(AP-\d+)[^\S\n]*[·:-][^\S\n]*)?(.*)$/m.exec(head) ?? [];
  const [, rank = '', reason = ''] = /^(\d+(?:\.\d+)?|—)(?:\s+—)?(?:\s+(.*))?$/.exec(field('Rang:')) ?? [];
  return {
    id: FILE_NAME.exec(file)?.[1] ?? file,
    file,
    title: title.trim(),
    titleId,
    status: field('Status:'),
    rank,
    reason,
    roadmap: field('Roadmap-Schritt:'),
    code: field('Entsteht Code\\?'),
    changed: /^\d{4}-\d{2}-\d{2}/.exec(field('Zuletzt geändert:'))?.[0] ?? '',
  };
}

const idNumber = ({ id }) => Number(id.replace('AP-', ''));
// Ohne Rang (`—` oder unlesbar) ans Ende.
const rankValue = ({ rank }) => (/^\d/.test(rank) ? Number(rank) : Infinity);

export function byRank(a, b) {
  const [left, right] = [rankValue(a), rankValue(b)];
  return left === right ? idNumber(a) - idNumber(b) : left - right;
}

// Der Status ohne Zusatz in Klammern; undefined, wenn er unbekannt ist.
export const baseStatus = (status) => STATUSES.find((known) => status.startsWith(known));

export const isOpen = ({ status }) => !/^(fertig|verworfen)/i.test(status);

// Was die Übersicht nicht lesen kann, fehlt dort still. Deshalb meldet `pnpm check:docs` jede Lücke.
export function headerProblems(p) {
  const problems = [
    [p.title !== '' && p.titleId === p.id, `Überschrift nennt nicht „${p.id} · Titel“, sondern „${p.titleId} · ${p.title}“`],
    [baseStatus(p.status) !== undefined, `Status fehlt oder ist unbekannt: „${p.status}“`],
    [p.rank !== '', 'Rang fehlt oder ist keine Zahl (`Rang: 2.5 — Nutzen: …` oder `—`)'],
    [p.roadmap !== '', 'Roadmap-Schritt fehlt (`—`, wenn keiner)'],
    [p.code !== '', 'Entsteht Code? fehlt'],
    [p.changed !== '', 'Zuletzt geändert fehlt (JJJJ-MM-TT)'],
  ];
  return problems.filter(([ok]) => !ok).map(([, text]) => `${PACKAGES_DIR}/${p.file}: ${text}`);
}

const cell = (text) => (text === '' ? '—' : text.replaceAll('|', '\\|'));

export function tableRow(p) {
  const cells = [p.rank, `[${p.id}](${p.file})`, p.title, p.status, p.roadmap, p.code, p.reason, p.changed];
  return `| ${cells.map(cell).join(' | ')} |`;
}

export function renderTable(packages) {
  return [
    '| Rang | AP | Titel | Status | Roadmap | Code? | Warum dieser Rang | Zuletzt |',
    '|---|---|---|---|---|---|---|---|',
    ...packages.toSorted(byRank).map(tableRow),
  ].join('\n');
}

// Zeilen einer Paket-Tabelle in einem Text, auch der früher von Hand gepflegten in der README.
export const tableRows = (text) => text.split(/\r?\n/).filter((line) => /^\|\s*(?:(?:[\d.]+|—)\s*\|\s*)?\[?AP-\d+/.test(line));

// `root` ist der Projektordner. Fehlt der Ordner der Pakete, gibt es keine.
export function readWorkPackages(root) {
  const dir = join(root, PACKAGES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(isPackageFile)
    .map((file) => parseWorkPackage(file, readFileSync(join(dir, file), 'utf8')))
    .sort(byRank);
}
