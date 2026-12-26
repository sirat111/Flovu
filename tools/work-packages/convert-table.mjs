// Umstellung der früher von Hand gepflegten Tabelle in docs/arbeitspakete/README.md, wiederholbar:
//
//   node tools/work-packages/convert-table.mjs --from origin/main
//
// nimmt die README dieses Stands (ohne Angabe: die im Ordner), überträgt Zusätze am Status, den Rang und spätere
// Daten in die AP-Dateien, meldet jede Angabe, die dort anders oder gar nicht steht, und schreibt die README ohne
// Tabelle. Aufruf im Wurzelordner des Repos.
// Wird überflüssig, sobald kein offener Zweig die Tabelle mehr ändert.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PACKAGES_DIR,
  baseStatus,
  isPackageFile,
  parseWorkPackage,
  tableRows,
} from './work-packages.mjs';

const README = `${PACKAGES_DIR}/README.md`;

const README_TEXT = `# Arbeitspakete

Gepflegt von **Jarvis**. Ein Arbeitspaket (AP) ist eine abgegrenzte Aufgabe mit klarem Ergebnis, die in ein bis wenigen Sitzungen fertig wird. Vorlage: [_vorlage.md](_vorlage.md).

Ablauf: \`vorgeschlagen\` → Sirat gibt frei → \`freigegeben\` → \`in Arbeit\` → \`fertig (geprüft)\` (oder \`blockiert\` / \`verworfen\`). Code entsteht nur, wenn Sirat es für das jeweilige Paket ausdrücklich ansagt.

## Übersicht

Die Übersicht ist das **Backlog** (ADR 0018), sortiert nach **Rang** (Nutzen · Risiko · Notwendigkeit). Sie entsteht bei jedem Aufruf aus den Kopfzeilen der AP-Dateien und liegt nicht als Tabelle im Repo: Sonst ändern zwei Zweige mit je einem neuen Paket immer dieselbe Datei.

- **Ansehen:** \`pnpm backlog\` (offene Pakete), \`pnpm backlog --alle\` (alle), als Board \`node tools/cockpit/server.mjs\` → http://localhost:4777
- **Neues Paket:** \`pnpm number ap\` nennt die nächste freie Nummer und hält sie frei. Dann die Datei nach der Vorlage anlegen; mehr ist nicht einzutragen.
- **Ändern:** nur in der AP-Datei. Status, Rang mit Begründung, Roadmap-Schritt, Code-Ansage und Datum stehen in ihren Kopfzeilen; \`pnpm check:docs\` meldet fehlende Angaben und doppelte Nummern.

Gearbeitet wird von oben. **Höchstens 2 APs \`in Arbeit\`** — ein Bau-Platz (Code), ein Klär-Platz (Konzept, Risikotest, Entscheidung). Große Vorhaben sind **Epics** und werden in kleine, vorführbare Scheiben zerlegt (Rang 4.1, 4.2 … gehören zum Epic mit Rang 4).

Archivierte APs (Design bis 2026-10-16, ADR [0031](../decisions/0031-design-archiviert-neuanfang.md)): [docs/archiv/](../archiv/README.md).
`;

const COLUMNS = [
  ['title', 'Titel'],
  ['roadmap', 'Roadmap-Schritt'],
  ['code', 'Code?'],
  ['reason', 'Warum dieser Rang'],
];

function parseRow(row) {
  const cells = row
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((text) => text.trim().replaceAll('\\|', '|'));
  const [rank, link, title, status, roadmap, code, reason, changed] = cells;
  return { rank, id: /AP-\d+/.exec(link)[0], title, status, roadmap, code, reason, changed };
}

const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.,_@/-][\p{L}\p{N}]+)*/gu) ?? [];

// Setzt einen Wert in den Kopfzeilen; dieselbe Zeile kann im Text darunter noch einmal vorkommen. undefined,
// wenn der bisherige Wert dort nicht steht.
function setHeader(text, field, from, to) {
  if (from === '') return undefined;
  const at = text.indexOf(`**${field}:** ${from}`);
  const end = text.search(/^## /m);
  if (at === -1 || (end !== -1 && at > end)) return undefined;
  const value = at + `**${field}:** `.length;
  return text.slice(0, value) + to + text.slice(value + from.length);
}

// Was die Tabelle für ein Paket besser weiß als seine Datei: Zusatz am Status, der Rang, nach dem sie sortiert
// ist, und ein späteres Datum. Alles andere bleibt, wie es in der Datei steht.
function corrections(row, current) {
  const found = [];
  if (row.status !== current.status) {
    const isAddition =
      row.status.startsWith(`${current.status} (`) && baseStatus(row.status) === current.status;
    found.push({ field: 'Status', from: isAddition ? current.status : '', to: row.status });
  }
  if (row.rank !== current.rank) {
    const areNumbers = [row.rank, current.rank].every((rank) => /^\d/.test(rank));
    found.push({ field: 'Rang', from: areNumbers ? current.rank : '', to: row.rank });
  }
  if (row.changed > current.changed)
    found.push({ field: 'Zuletzt geändert', from: current.changed, to: row.changed });
  return found;
}

// `files`: Dateiname → Inhalt. Ohne Tabelle in der README gibt es nichts zu tun (undefined). `taken` nennt, was in
// AP-Dateien übernommen ist, `missing`, was nur in der Tabelle steht.
export function convertTable(readme, files) {
  const rows = tableRows(readme).map(parseRow);
  if (rows.length === 0) return undefined;

  const packages = new Map(
    [...files].map(([file, text]) => [parseWorkPackage(file, text).id, { file, text }]),
  );
  const lost = rows.filter((row) => !packages.has(row.id)).map((row) => row.id);
  if (lost.length > 0) throw new Error(`Zeilen ohne AP-Datei, nichts geändert: ${lost.join(', ')}`);

  const changedFiles = new Map();
  const taken = [];
  const missing = [];
  for (const row of rows) {
    const { file, text } = packages.get(row.id);
    const current = parseWorkPackage(file, text);
    let next = text;
    for (const { field, from, to } of corrections(row, current)) {
      const changed = setHeader(next, field, from, to);
      if (changed === undefined)
        missing.push(`${row.id}: ${field} in der Tabelle „${to}“, in der Datei anders`);
      else {
        taken.push(`${row.id}: ${field} „${from}“ → „${to}“`);
        next = changed;
      }
    }
    // Verglichen werden Wörter, nicht Sätze: Dieselbe Angabe ist in der Datei oft anders formuliert. Ein „ja“ oder
    // eine „3“ steht aber leicht irgendwo im Text, deshalb zählt bei Schritt und Code-Entscheidung der Kopf.
    const known = new Set(words(text));
    const steps = new Set(words(current.roadmap));
    const [decision] = words(current.code);
    const isKnown = (key, word, index) => {
      if (key === 'roadmap') return steps.has(word);
      if (key === 'code' && index === 0) return word === decision;
      return known.has(word);
    };
    for (const [key, label] of COLUMNS) {
      const unknown = words(row[key]).filter((word, index) => !isKnown(key, word, index));
      if (unknown.length > 0)
        missing.push(
          `${row.id}: ${label} „${row[key]}“, in der Datei anders oder nicht: ${unknown.join(', ')}`,
        );
    }
    if (next !== text) changedFiles.set(file, next);
  }
  return { readme: README_TEXT, changedFiles, taken, missing };
}

function readmeAt(root, ref) {
  if (ref === undefined) return readFileSync(join(root, README), 'utf8');
  const result = spawnSync('git', ['show', '--end-of-options', `${ref}:${README}`], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`git show ${ref}:${README}: ${result.stderr.trim()}`);
  return result.stdout;
}

function main(args, root) {
  if (args.length > 0 && (args.length !== 2 || args[0] !== '--from')) {
    throw new Error('Aufruf: node tools/work-packages/convert-table.mjs [--from <Zweig>]');
  }
  const dir = join(root, PACKAGES_DIR);
  const files = new Map(
    readdirSync(dir)
      .filter(isPackageFile)
      .map((file) => [file, readFileSync(join(dir, file), 'utf8')]),
  );
  const result = convertTable(readmeAt(root, args[1]), files);
  if (result === undefined) {
    process.stdout.write('Keine Tabelle in der README, nichts zu tun.\n');
    return;
  }
  for (const [file, text] of result.changedFiles) writeFileSync(join(dir, file), text);
  writeFileSync(join(root, README), result.readme);
  const list = (title, lines) =>
    process.stdout.write(`${[`${title}: ${lines.length}`, ...lines].join('\n')}\n\n`);
  list('Nur in der Tabelle, bitte ansehen', result.missing);
  list('In die AP-Dateien übernommen', result.taken);
  process.stdout.write('README ohne Tabelle geschrieben.\n');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.cwd());
}
