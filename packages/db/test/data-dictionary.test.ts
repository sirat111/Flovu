import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

// Jede gebaute Tabelle braucht im Datenwoerterbuch einen Eintrag mit Datenklasse und Loeschregel (ADR 0016 Punkt 4).
// Sonst bleibt beim Loeschen und bei der Auskunft unbemerkt, was sie traegt. Gebaut ist, was das Schema-Abbild der
// neuesten Migration nennt; so zaehlen auch geloeschte und umbenannte Tabellen richtig. Ohne Datenbank.

const META = new URL('../migrations/meta/', import.meta.url);
const DICTIONARY = new URL('../../../docs/konzept/vertraege/datenwoerterbuch.md', import.meta.url);

const JournalSchema = z.object({ entries: z.array(z.object({ idx: z.number().int() })).min(1) });
const SnapshotSchema = z.object({ tables: z.record(z.string(), z.object({ name: z.string() })) });

const readJson = (name: string): unknown => JSON.parse(readFileSync(new URL(name, META), 'utf8'));

function builtTables(): string[] {
  const { entries } = JournalSchema.parse(readJson('_journal.json'));
  const newest = Math.max(...entries.map(({ idx }) => idx));
  const snapshot = readJson(`${String(newest).padStart(4, '0')}_snapshot.json`);
  return Object.values(SnapshotSchema.parse(snapshot).tables).map(({ name }) => name);
}

interface Row {
  readonly label: string;
  // `tabelle.spalte` beschreibt nur eine Spalte und nennt deshalb keine Tabelle.
  readonly tables: string[];
  readonly dataClass: string;
  readonly rule: string;
}

function documentedRows(text: string): Row[] {
  const section = /^## Gebaute Tabellen.*?(?=^#{2,3} |$(?![\s\S]))/ms.exec(text)?.[0] ?? '';
  return section
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => {
      const [names = '', dataClass = '', ...rest] = line
        .replace(/^\| |\s*\|\s*$/g, '')
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim());
      const tables = [...names.matchAll(/`(\w+)`/g)].flatMap(([, name]) =>
        name === undefined ? [] : [name],
      );
      return { label: names, tables, dataClass, rule: rest.join(' ') };
    });
}

const built = builtTables();
const dictionary = readFileSync(DICTIONARY, 'utf8');
const rows = documentedRows(dictionary);
const documented = rows.flatMap(({ tables }) => tables);

describe('data dictionary', () => {
  it('has an entry for every built table', () => {
    expect(built.length).toBeGreaterThan(0);
    expect(built.filter((name) => !documented.includes(name))).toEqual([]);
  });

  it('lists no table as built that does not exist, and none twice', () => {
    expect(documented.filter((name) => !built.includes(name))).toEqual([]);
    expect(documented.filter((name, index) => documented.indexOf(name) !== index)).toEqual([]);
  });

  it('gives every entry a data class and a rule', () => {
    const incomplete = rows.filter(({ dataClass, rule }) => dataClass === '' || rule === '');
    expect(incomplete.map(({ label }) => label)).toEqual([]);
  });

  it('describes no built table among the ones not built yet', () => {
    const planned = [...dictionary.matchAll(/^### `(\w+)`/gm)].map(([, name]) => name);
    expect(planned.filter((name) => name !== undefined && built.includes(name))).toEqual([]);
  });

  it('reads several tables from one row, but none from a row about one column', () => {
    const text = [
      '## Gebaute Tabellen (Schema maßgeblich)',
      '| Tabelle | Klasse | Nur hier |',
      '|---|---|---|',
      '| `a_one` · `a_two` | c | `x` \\| `y`, siehe `not_this` |',
      '| `a_three.column` | a |  |',
      '### Lesewege',
      '| `not_here` | b | … |',
    ].join('\n');
    expect(documentedRows(text)).toEqual([
      {
        label: '`a_one` · `a_two`',
        tables: ['a_one', 'a_two'],
        dataClass: 'c',
        rule: '`x` \\| `y`, siehe `not_this`',
      },
      { label: '`a_three.column`', tables: [], dataClass: 'a', rule: '' },
    ]);
  });
});
