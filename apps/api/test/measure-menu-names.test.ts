import { describe, expect, it } from 'vitest';
import type { ImportSheet } from '@fluvo/schemas';
import type {
  CustomerFile,
  CustomerFileName,
  CustomerFolder,
} from '../ops/read-customer-folder.js';
import { runMeasureMenuNames, type MeasureMenuNamesPorts } from '../ops/run-measure-menu-names.js';
import { bytesOf, menuFiles, restaurantCsv, templateText } from './helpers/onboard-folder.js';

// `pnpm voice:measure-menu --dir <Kunden-Ordner>` zählt die Namensliste einer Karte im Import-Format (Q5, ADR 0068):
// ohne Datenbank und ohne Netz, nur über das Lesen des Ordners. Ausgegeben werden nur Zahlen — kein Name, kein
// Zelleninhalt, nie der Pfad. Exit-Codes wie bei den anderen Betreiber-Befehlen: 0 gemessen, 1 Abbruch, 2 Aufruf
// falsch. Grundlage ist die erfundene „Testpizzeria“ der Vorlage im Repo.

const DIR = 'C:/kunden/testlokal-geheimordner';

// Die Namen der Vorlage, je Art einmal (Extras hängen an mehreren Gerichten).
const TEMPLATE_NAMES = {
  items: [
    'Pizza Testpizzeria Margherita',
    'Pizza Testpizzeria Salami',
    'Pizza Testpizzeria Klein',
    'Nudeln Testpizzeria',
    'Testwasser',
    'Testlimonade',
  ],
  sizes: ['26 cm', '32 cm', '0,33 l', '1,0 l'],
  choices: ['Spaghetti', 'Penne', 'Vollkorn-Penne', 'Tomate', 'Arrabbiata'],
  extras: ['Extra Käse', 'Oliven', 'Peperoni'],
  categories: ['Pizza', 'Nudeln', 'Getränke'],
} as const;
const ALL_NAMES: readonly string[] = Object.values(TEMPLATE_NAMES).flat();
const chars = (names: readonly string[]) => names.reduce((n, name) => n + [...name].length, 0);

const ok = (bytes: Uint8Array): CustomerFile => ({ kind: 'ok', bytes });
const MISSING: CustomerFile = { kind: 'missing' };

// Der Kunden-Ordner mit der Karte der Vorlage; einzelne Kartendateien durch eigene Bytes ersetzt, einzelne Dateien
// durch einen anderen Zustand (fehlt, zu groß).
function folder(
  sheets: Partial<Record<ImportSheet, Uint8Array>> = {},
  files: Partial<Record<CustomerFileName, CustomerFile>> = {},
): CustomerFolder {
  const menu = menuFiles(sheets);
  const sheetFile = (sheet: ImportSheet): CustomerFile => {
    const bytes = menu[sheet];
    return bytes === undefined ? MISSING : ok(bytes);
  };
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': ok(restaurantCsv()),
      'kategorien.csv': sheetFile('kategorien.csv'),
      'gerichte.csv': sheetFile('gerichte.csv'),
      'extras.csv': sheetFile('extras.csv'),
      'pflichtauswahl.csv': sheetFile('pflichtauswahl.csv'),
      'lieferzonen.csv': MISSING,
      'oeffnungszeiten.csv': MISSING,
      ...files,
    },
  };
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly dirs: readonly string[];
}

async function measure(
  argv: readonly string[],
  readFolder: MeasureMenuNamesPorts['readFolder'] = async () => folder(),
): Promise<Run> {
  const outs: string[] = [];
  const errs: string[] = [];
  const dirs: string[] = [];
  const code = await runMeasureMenuNames(
    argv,
    {
      readFolder: (dir) => {
        dirs.push(dir);
        return readFolder(dir);
      },
    },
    { out: (text) => void outs.push(text), err: (text) => void errs.push(text) },
  );
  return { code, out: outs.join('\n'), err: errs.join('\n'), dirs };
}

// Ein Wert einer Zeile `Bezeichnung: Wert`.
function line(out: string, label: string): string | undefined {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}: (.+)$`, 'm').exec(out)?.[1];
}

function expectNoNameOrPath(run: Run): void {
  const text = `${run.out}\n${run.err}`;
  for (const name of ALL_NAMES) expect(text).not.toContain(name);
  expect(text).not.toContain(DIR);
  expect(text).not.toContain('geheimordner');
}

describe('voice:measure-menu', () => {
  it('counts the names of the template by kind, merged, with their length and the limit', async () => {
    const run = await measure(['--dir', DIR]);
    expect(run.code).toBe(0);
    expect(run.dirs).toEqual([DIR]);
    expect(line(run.out, 'Namen gesamt')).toBe('21');
    expect(line(run.out, 'Kategorien')).toBe('3');
    expect(line(run.out, 'Gerichte')).toBe('6');
    expect(line(run.out, 'Größen')).toBe('4');
    expect(line(run.out, 'Wahlen')).toBe('5');
    expect(line(run.out, 'Extras')).toBe('3');
    expect(line(run.out, 'Kombis')).toMatch(/^0\b/);
    expect(line(run.out, 'Zeichen gesamt')).toBe(String(chars(ALL_NAMES)));
    expect(line(run.out, 'Längster Name')).toBe(
      `${[...'Pizza Testpizzeria Margherita'].length} Zeichen`,
    );
    expect(line(run.out, 'Doppelte')).toBe('0');
    expect(line(run.out, 'Über der Grenze von 100 Hörhilfe-Wörtern')).toBe('nein');
  });

  it('prints only numbers: no name of the menu and not the folder', async () => {
    const run = await measure(['--dir', DIR]);
    expect(run.code).toBe(0);
    expectNoNameOrPath(run);
    expect(run.err).toBe('');
  });

  it('counts a name under two kinds once and reports it as a duplicate', async () => {
    const extras = bytesOf(
      templateText('extras.csv').replace('Pizza-Extras;Oliven;', 'Pizza-Extras;Tomate;'),
    );
    const run = await measure(['--dir', DIR], async () => folder({ 'extras.csv': extras }));
    expect(run.code).toBe(0);
    expect(line(run.out, 'Extras')).toBe('3');
    expect(line(run.out, 'Wahlen')).toBe('5');
    expect(line(run.out, 'Namen gesamt')).toBe('20');
    expect(line(run.out, 'Doppelte')).toBe('1');
  });

  it('says when a menu has more names than one keyword list takes', async () => {
    const header = templateText('gerichte.csv').split(/\r?\n/)[0] ?? '';
    const rows = Array.from(
      { length: 101 },
      (_, i) => `Nudeln;;Testgericht ${String(i).padStart(3, '0')};;5,00;;;;keine;7 %;;;;;`,
    );
    const items = bytesOf(`${[header, ...rows].join('\r\n')}\r\n`);
    const run = await measure(['--dir', DIR], async () => folder({ 'gerichte.csv': items }));
    expect(run.code).toBe(0);
    expect(line(run.out, 'Gerichte')).toBe('101');
    expect(line(run.out, 'Über der Grenze von 100 Hörhilfe-Wörtern')).toBe('ja');
    expect(run.out).not.toContain('Testgericht');
  });

  it('says whether the names fit into the instructions of the agent, with the count of characters', async () => {
    const fits = await measure(['--dir', DIR]);
    expect(line(fits.out, 'Namen in den Anweisungen der KI')).toMatch(/^ja, \d+ von 4000 Zeichen$/);

    const header = templateText('gerichte.csv').split(/\r?\n/)[0] ?? '';
    const rows = Array.from(
      { length: 220 },
      (_, i) => `Nudeln;;Testgericht mit langem Namen ${i + 1};;5,00;;;;keine;7 %;;;;;`,
    );
    const items = bytesOf(`${[header, ...rows].join('\r\n')}\r\n`);
    const large = await measure(['--dir', DIR], async () => folder({ 'gerichte.csv': items }));
    expect(large.code).toBe(0);
    expect(line(large.out, 'Namen in den Anweisungen der KI')).toMatch(
      /^nein, Karte zu groß \(\d+ von 4000 Zeichen\); die KI arbeitet ohne Namensliste$/,
    );
    expect(large.out).not.toContain('Testgericht');
  });

  it('refuses a menu with errors without naming a value', async () => {
    const items = bytesOf(
      templateText('gerichte.csv').replace('8,50 €;10,50 €', 'achtfuffzig;zehnfuffzig'),
    );
    const run = await measure(['--dir', DIR], async () => folder({ 'gerichte.csv': items }));
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).not.toBe('');
    expect(run.err).not.toContain('fuffzig');
    expectNoNameOrPath(run);
  });

  it('refuses a folder without the menu', async () => {
    const run = await measure(['--dir', DIR], async () =>
      folder({}, { 'kategorien.csv': MISSING, 'gerichte.csv': MISSING }),
    );
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).not.toBe('');
    expectNoNameOrPath(run);
  });

  it('refuses a missing folder without naming it', async () => {
    const run = await measure(['--dir', DIR], async () => ({ kind: 'dir_missing' }));
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).not.toBe('');
    expectNoNameOrPath(run);
  });

  it('refuses a menu file it cannot read', async () => {
    const run = await measure(['--dir', DIR], async () =>
      folder({}, { 'gerichte.csv': { kind: 'too_large' } }),
    );
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).not.toBe('');
    expectNoNameOrPath(run);
  });

  it.each([
    ['no switch', []],
    ['no folder', ['--dir']],
    ['an empty folder', ['--dir', '']],
    ['the folder twice', ['--dir', DIR, '--dir', DIR]],
    ['an unknown switch', ['--dir', DIR, '--tenant', 'x']],
    ['a leftover argument', ['--dir', DIR, 'mehr']],
  ])('shows the usage for %s and reads nothing', async (_label, argv) => {
    const run = await measure(argv);
    expect(run.code).toBe(2);
    expect(run.dirs).toEqual([]);
    expect(run.out).toBe('');
    expect(run.err).toContain('voice:measure-menu');
    expect(run.err).not.toContain('geheimordner');
  });
});
