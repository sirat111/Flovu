import { parseArgs } from 'node:util';
import { collectMenuNames, importPlanMenuNames, planMenuImport } from '@fluvo/core';
import { menuNamesLeftOut, menuNamesPromptChars, promptNamesOf } from '@fluvo/module-voice';
import {
  ImportSheetSchema,
  RETELL_MAX_BOOSTED_KEYWORDS,
  RETELL_MENU_NAMES_PROMPT_MAX_CHARS,
  type MenuImportFiles,
  type MenuNameKind,
} from '@fluvo/schemas';
import type { CustomerFolder } from './read-customer-folder.js';

// Ablauf von `pnpm voice:measure-menu --dir <Kunden-Ordner>` (Q5, ADR 0068 Punkt 3), ohne Prozess-Seiteneffekte: Die
// Karte im Import-Format (kategorien.csv, gerichte.csv, extras.csv, pflichtauswahl.csv) wird wie bei `pnpm onboard`
// gelesen und geplant, ihre Namensliste gezählt. Ohne Datenbank, ohne Netz, ohne Umgebungsdatei. Ausgegeben werden nur
// Zahlen: kein Name, kein Zelleninhalt, nie der Pfad (er kann den Namen des Kunden tragen).

export interface MeasureMenuNamesPorts {
  readFolder(dir: string): Promise<CustomerFolder>;
}

export interface MeasureMenuNamesIo {
  // Ein Aufruf ist eine Zeile; der Zeilenumbruch kommt vom Prozess-Rand.
  out(text: string): void;
  err(text: string): void;
}

export const MEASURE_MENU_NAMES_USAGE = [
  'Aufruf: pnpm --silent voice:measure-menu --dir <Kunden-Ordner>',
  '  zählt die Namen der Karte im Import-Format, ohne Datenbank und ohne Netz; gibt nur Zahlen aus',
].join('\n');

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { dir: { type: 'string' } },
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (error) {
    // parseArgs nennt das falsche Argument im Text; nach außen geht nur „Aufruf falsch“.
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

// Der Ordner, oder `undefined` bei falschem Aufruf. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt.
function folderArg(argv: readonly string[]): string | undefined {
  const read = readSwitches(argv);
  if (read === undefined) return undefined;
  if (read.tokens.filter((token) => token.kind === 'option').length !== 1) return undefined;
  const dir = read.values.dir;
  return dir === undefined || dir === '' ? undefined : dir;
}

// Je Art, wie viele Einträge der zusammengelegten Liste sie tragen; ein Name unter zwei Arten zählt bei beiden.
const KIND_LABELS: readonly (readonly [MenuNameKind, string])[] = [
  ['item', 'Gerichte'],
  ['size', 'Größen'],
  ['choice', 'Wahlen'],
  ['extra', 'Extras'],
  ['combo', 'Kombis'],
  ['category', 'Kategorien'],
];

// 0: gemessen; 1: Ordner fehlt oder Karte nicht lesbar; 2: Aufruf falsch.
export async function runMeasureMenuNames(
  argv: readonly string[],
  ports: MeasureMenuNamesPorts,
  io: MeasureMenuNamesIo,
): Promise<number> {
  const dir = folderArg(argv);
  if (dir === undefined) {
    io.err(MEASURE_MENU_NAMES_USAGE);
    return 2;
  }

  const folder = await ports.readFolder(dir);
  if (folder.kind === 'dir_missing') {
    io.err('Abbruch: Den Kunden-Ordner gibt es nicht, oder er ist kein Ordner.');
    return 1;
  }
  const files: Record<string, Uint8Array> = {};
  for (const sheet of ImportSheetSchema.options) {
    const file = folder.files[sheet];
    if (file.kind === 'too_large' || file.kind === 'unreadable') {
      io.err(`Abbruch: ${sheet} lässt sich nicht lesen (zu groß, kein Zugriff oder keine Datei).`);
      return 1;
    }
    if (file.kind === 'ok') files[sheet] = file.bytes;
  }
  const menuFiles: MenuImportFiles = files;
  const plan = planMenuImport(menuFiles);
  if (!plan.ok) {
    // Nur die Anzahl: Die Fehler mit Zeile und Spalte zeigt der Probelauf von `pnpm onboard`.
    io.err(
      `Abbruch: Die Karte hat ${plan.errors.length} Fehler. Einzeln zeigt sie: pnpm --silent onboard --dir <Kunden-Ordner>`,
    );
    return 1;
  }

  const names = collectMenuNames(importPlanMenuNames(plan.plan));
  const count = (kind: MenuNameKind) => names.filter((entry) => entry.kinds.includes(kind)).length;
  const lengths = names.map((entry) => [...entry.name].length);
  io.out(`Namen gesamt: ${names.length}`);
  for (const [kind, label] of KIND_LABELS) {
    io.out(
      kind === 'combo'
        ? `${label}: ${count(kind)} (das Import-Format kennt keine Kombis)`
        : `${label}: ${count(kind)}`,
    );
  }
  io.out(`Zeichen gesamt: ${lengths.reduce((sum, n) => sum + n, 0)}`);
  io.out(`Längster Name: ${Math.max(0, ...lengths)} Zeichen`);
  io.out(`Doppelte: ${names.filter((entry) => entry.kinds.length > 1).length}`);
  io.out(
    `Über der Grenze von ${RETELL_MAX_BOOSTED_KEYWORDS} Hörhilfe-Wörtern: ${names.length > RETELL_MAX_BOOSTED_KEYWORDS ? 'ja' : 'nein'}`,
  );
  const inPrompt = promptNamesOf(names);
  const chars = `${menuNamesPromptChars(inPrompt)} von ${RETELL_MENU_NAMES_PROMPT_MAX_CHARS} Zeichen`;
  io.out(
    `Namen in den Anweisungen der KI: ${menuNamesLeftOut(inPrompt) ? `nein, Karte zu groß (${chars}); die KI arbeitet ohne Namensliste` : `ja, ${chars}`}`,
  );
  return 0;
}
