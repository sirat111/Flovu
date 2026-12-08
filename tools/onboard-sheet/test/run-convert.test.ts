import { describe, expect, it } from 'vitest';
import type { ConvertedFile } from '../src/convert.js';
import { runConvert, type ConvertPorts, type SourceFile } from '../src/run-convert.js';
import { SAMPLE_RESTAURANT } from '../src/sample-restaurant.js';
import { filledWorkbook, templateWorkbook } from '../src/sheets.js';

// Ablauf von `pnpm onboard:convert` ohne Dateisystem. Pfade und Zelleninhalte sind erfunden und dürfen in keiner
// Ausgabe stehen: Der Pfad trägt oft den Namen des Kunden.

const FILE = 'C:/kunden/geheimkunde/erfassung.xlsx';
const DIR = 'C:/kunden/geheimkunde';

interface Written {
  readonly dir: string;
  readonly files: readonly string[];
  readonly remove: readonly string[];
}

function harness(
  source: SourceFile,
  options: {
    insideRepo?: (path: string) => boolean;
    write?: Awaited<ReturnType<ConvertPorts['writeFolder']>>;
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const written: Written[] = [];
  const ports: ConvertPorts = {
    readFile: () => Promise.resolve(source),
    isInsideRepo: (path: string) => options.insideRepo?.(path) ?? false,
    writeFolder: (dir: string, files: readonly ConvertedFile[], remove: readonly string[]) => {
      written.push({ dir, files: files.map((f) => f.file), remove });
      return Promise.resolve(options.write ?? { kind: 'ok', removed: [], leftovers: 0 });
    },
  };
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
  return { ports, io, out, err, written };
}

const sample = (): SourceFile => ({ kind: 'ok', bytes: filledWorkbook(SAMPLE_RESTAURANT) });

function noSecrets(lines: readonly string[]): void {
  const all = lines.join('\n');
  for (const secret of ['geheimkunde', 'Probe-Imbiss', 'Probeweg', 'Musterstadt'])
    expect(all).not.toContain(secret);
}

describe('runConvert', () => {
  it('converts the sample and writes all seven files into the folder', async () => {
    const h = harness(sample());
    expect(await runConvert(['--file', FILE, '--dir', DIR], h.ports, h.io)).toBe(0);
    expect(h.written).toEqual([
      {
        dir: DIR,
        files: [
          'restaurant.csv',
          'kategorien.csv',
          'gerichte.csv',
          'extras.csv',
          'pflichtauswahl.csv',
          'lieferzonen.csv',
          'oeffnungszeiten.csv',
        ],
        remove: [],
      },
    ]);
    expect(h.out.join('\n')).toContain('gerichte.csv');
    expect(h.out.join('\n')).toContain('pnpm --silent onboard --dir');
    noSecrets([...h.out, ...h.err]);
  });

  it('removes an old file of a sheet that is now empty, and says so', async () => {
    const h = harness(
      { kind: 'ok', bytes: filledWorkbook({ ...SAMPLE_RESTAURANT, Lieferzonen: [] }) },
      { write: { kind: 'ok', removed: ['lieferzonen.csv'], leftovers: 0 } },
    );
    expect(await runConvert(['--file', FILE, '--dir', DIR], h.ports, h.io)).toBe(0);
    expect(h.written[0]?.remove).toEqual(['lieferzonen.csv']);
    expect(h.out.find((l) => l.includes('lieferzonen.csv'))).toContain('alte Datei entfernt');
    expect(h.out.find((l) => l.includes('pflichtauswahl.csv'))).not.toContain('entfernt');
  });

  it('writes nothing while a sheet has errors, and lists them all', async () => {
    const h = harness({ kind: 'ok', bytes: templateWorkbook() });
    expect(await runConvert(['--file', FILE, '--dir', DIR], h.ports, h.io)).toBe(1);
    expect(h.written).toEqual([]);
    const errors = h.err.filter((l) => l.startsWith('Fehler'));
    expect(errors.length).toBeGreaterThan(5);
    expect(errors[0]).toMatch(/^Fehler {2}Blatt \S+ · Zelle [A-Z]+\d+ · /);
    expect(h.err.join('\n')).toContain('Nichts geschrieben');
  });

  it('refuses a folder inside the repository: customer data never goes into Git', async () => {
    for (const inside of [DIR, FILE]) {
      const h = harness(sample(), { insideRepo: (path) => path === inside });
      expect(await runConvert(['--file', FILE, '--dir', DIR], h.ports, h.io)).toBe(1);
      expect(h.written).toEqual([]);
      expect(h.err.join('\n')).toContain('Repo');
      noSecrets(h.err);
    }
  });

  it('refuses unknown, missing and doubled switches', async () => {
    for (const argv of [
      [],
      ['--file', FILE],
      ['--dir', DIR],
      ['--file', FILE, '--dir', DIR, '--apply'],
      ['--file', FILE, '--file', FILE, '--dir', DIR],
      ['--file', FILE, '--dir', DIR, 'rest'],
      ['--file', '', '--dir', DIR],
    ]) {
      const h = harness(sample());
      expect(await runConvert(argv, h.ports, h.io), argv.join(' ')).toBe(2);
      expect(h.written).toEqual([]);
      expect(h.err.join('\n')).toContain('Aufruf: pnpm --silent onboard:convert');
      noSecrets(h.err);
    }
  });

  it('says what is wrong with the file without naming it', async () => {
    for (const [source, text] of [
      [{ kind: 'missing' }, 'nicht gefunden'],
      [{ kind: 'too_large' }, 'zu groß'],
      [{ kind: 'unreadable' }, 'nicht lesbar'],
      [{ kind: 'open_in_excel' }, 'in Excel geöffnet'],
    ] as const) {
      const h = harness(source);
      expect(await runConvert(['--file', FILE, '--dir', DIR], h.ports, h.io)).toBe(1);
      expect(h.err.join('\n')).toContain(text);
      noSecrets(h.err);
    }
  });

  it('reports a folder that is missing or a file that could not be written', async () => {
    const missing = harness(sample(), { write: { kind: 'dir_missing' } });
    expect(await runConvert(['--file', FILE, '--dir', DIR], missing.ports, missing.io)).toBe(1);
    expect(missing.err.join('\n')).toContain('Kunden-Ordner');
    const locked = harness(sample(), { write: { kind: 'failed', file: 'gerichte.csv' } });
    expect(await runConvert(['--file', FILE, '--dir', DIR], locked.ports, locked.io)).toBe(1);
    expect(locked.err.join('\n')).toContain('gerichte.csv');
    expect(locked.err.join('\n')).toContain('Nichts geändert');
    const broken = harness(sample(), { write: { kind: 'inconsistent', file: 'gerichte.csv' } });
    expect(await runConvert(['--file', FILE, '--dir', DIR], broken.ports, broken.io)).toBe(1);
    expect(broken.err.join('\n')).toContain('nicht mit pnpm onboard einlesen');
    const leftover = harness(sample(), { write: { kind: 'ok', removed: [], leftovers: 2 } });
    expect(await runConvert(['--file', FILE, '--dir', DIR], leftover.ports, leftover.io)).toBe(0);
    expect(leftover.err.join('\n')).toContain('2 alte Zwischendateien');
    noSecrets([...missing.err, ...locked.err, ...broken.err, ...leftover.err]);
  });
});
