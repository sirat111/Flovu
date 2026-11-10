import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

// Das Journal der Migrationen ist die Reihenfolge, nach der der Drizzle-Migrator arbeitet. Auf einer bestehenden
// Datenbank wendet er nur Migrationen an, deren `when` groesser ist als das der zuletzt angewandten — eine Migration
// mit zu kleinem `when` (etwa nach Umbenennen oder parallel entstandenen Nummern) wuerde still uebersprungen. Deshalb:
// `idx` lueckenlos ab 0, `tag` beginnt mit der vierstelligen `idx`, jede SQL-Datei hat genau einen Eintrag, und `when`
// steigt streng. Rein, ohne Datenbank.

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const JournalSchema = z.object({
  entries: z.array(z.object({ idx: z.number().int(), when: z.number().int(), tag: z.string() })),
});
type Journal = z.infer<typeof JournalSchema>;

function journalProblems(journal: Journal, sqlFiles: readonly string[]): string[] {
  const problems: string[] = [];
  journal.entries.forEach((entry, position) => {
    if (entry.idx !== position) problems.push(`idx ${entry.idx} an Stelle ${position}`);
    if (!entry.tag.startsWith(`${String(entry.idx).padStart(4, '0')}_`)) {
      problems.push(`tag ${entry.tag} passt nicht zu idx ${entry.idx}`);
    }
    const before = journal.entries[position - 1];
    if (before !== undefined && entry.when <= before.when) {
      problems.push(`when von ${entry.tag} steigt nicht gegenueber ${before.tag}`);
    }
  });
  const tags = journal.entries.map((entry) => entry.tag);
  for (const file of sqlFiles) {
    const count = tags.filter((tag) => `${tag}.sql` === file).length;
    if (count !== 1) problems.push(`${file} hat ${count} Eintraege`);
  }
  for (const tag of tags) {
    if (!sqlFiles.includes(`${tag}.sql`)) problems.push(`${tag} ohne SQL-Datei`);
  }
  return problems;
}

describe('migration journal', () => {
  it('lists every migration once, in order, with a strictly rising `when`', () => {
    const journal = JournalSchema.parse(
      JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')),
    );
    const sqlFiles = readdirSync(MIGRATIONS).filter((file) => file.endsWith('.sql'));
    expect(journal.entries.length).toBeGreaterThan(0);
    expect(journalProblems(journal, sqlFiles)).toEqual([]);
  });

  // Die Pruefung selbst an einer Testkopie, nie an der echten Datei.
  const sample: Journal = {
    entries: [
      { idx: 0, when: 100, tag: '0000_first' },
      { idx: 1, when: 200, tag: '0001_second' },
      { idx: 2, when: 300, tag: '0002_third' },
    ],
  };
  const files = ['0000_first.sql', '0001_second.sql', '0002_third.sql'];

  it('accepts a well-formed copy', () => {
    expect(journalProblems(sample, files)).toEqual([]);
  });

  it('notices a swapped or repeated `when`', () => {
    const swapped: Journal = {
      entries: [
        { idx: 0, when: 100, tag: '0000_first' },
        { idx: 1, when: 300, tag: '0001_second' },
        { idx: 2, when: 200, tag: '0002_third' },
      ],
    };
    expect(journalProblems(swapped, files)).toEqual([
      'when von 0002_third steigt nicht gegenueber 0001_second',
    ]);
    const repeated: Journal = {
      entries: sample.entries.map((entry) => (entry.idx === 2 ? { ...entry, when: 200 } : entry)),
    };
    expect(journalProblems(repeated, files)).toEqual([
      'when von 0002_third steigt nicht gegenueber 0001_second',
    ]);
  });

  it('notices a gap, a tag beside its idx and a parallel SQL file of the same number without entry', () => {
    const broken: Journal = {
      entries: [
        { idx: 0, when: 100, tag: '0000_first' },
        { idx: 2, when: 200, tag: '0001_second' },
      ],
    };
    expect(journalProblems(broken, [...files, '0002_parallel.sql'])).toEqual([
      'idx 2 an Stelle 1',
      'tag 0001_second passt nicht zu idx 2',
      '0002_third.sql hat 0 Eintraege',
      '0002_parallel.sql hat 0 Eintraege',
    ]);
  });
});
