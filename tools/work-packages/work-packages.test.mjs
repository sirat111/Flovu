import { describe, expect, it } from 'vitest';
import {
  byRank,
  headerProblems,
  isOpen,
  misnamedFiles,
  parseWorkPackage,
  renderTable,
  tableRow,
  tableRows,
} from './work-packages.mjs';

const header = {
  Status: 'in Arbeit',
  Angelegt: '2026-12-01 · **Zuletzt geändert:** 2026-12-24',
  Herkunft: 'Auftrag',
  'Roadmap-Schritt': '3',
  Phase: 'Bauen',
  Rang: '2.95 — Risiko: der Bon fehlt',
  Epic: '—',
};

function file({
  id = 'AP-101',
  title = 'Beispiel',
  code = 'ja — Sirat 2026-12-01',
  body = '',
  ...fields
} = {}) {
  const lines = Object.entries({ ...header, ...fields })
    .filter(([, value]) => value !== null)
    .map(([name, value]) => `- **${name}:** ${value}`);
  if (code !== null) lines.splice(3, 0, `- **Entsteht Code?** ${code}`);
  return `# ${id} · ${title}\n\n${lines.join('\n')}\n\n## Ziel\n\n${body}\n`;
}

const parse = (options = {}) =>
  parseWorkPackage(`${options.id ?? 'AP-101'}-beispiel.md`, file(options));

describe('parseWorkPackage', () => {
  it('reads the header fields the overview shows', () => {
    expect(parse()).toEqual({
      id: 'AP-101',
      file: 'AP-101-beispiel.md',
      title: 'Beispiel',
      titleId: 'AP-101',
      status: 'in Arbeit',
      rank: '2.95',
      reason: 'Risiko: der Bon fehlt',
      roadmap: '3',
      code: 'ja — Sirat 2026-12-01',
      changed: '2026-12-24',
    });
  });

  it('keeps an addition to the status', () => {
    expect(parse({ Status: 'in Arbeit (Epic, belegt keinen WIP-Platz)' }).status).toBe(
      'in Arbeit (Epic, belegt keinen WIP-Platz)',
    );
  });

  it('ignores lines of the same shape below the header', () => {
    expect(parse({ body: '- **Status:** verworfen\n- **Rang:** 1 — alt' })).toMatchObject({
      status: 'in Arbeit',
      rank: '2.95',
    });
  });

  it('reads a file with Windows line endings', () => {
    const text = file().replaceAll('\n', '\r\n');
    expect(parseWorkPackage('AP-101-beispiel.md', text)).toEqual(parse());
  });

  it('knows a package without a rank', () => {
    expect(parse({ Rang: '— (fertig)' })).toMatchObject({ rank: '—', reason: '(fertig)' });
  });

  it('leaves missing fields empty instead of failing', () => {
    expect(parseWorkPackage('AP-101-beispiel.md', 'kaputt')).toMatchObject({
      id: 'AP-101',
      title: '',
      status: '',
      rank: '',
      changed: '',
    });
  });
});

describe('byRank', () => {
  const ranked = (id, rank) => ({ id, rank });

  it('sorts by the value of the rank, not by its text', () => {
    const packages = [
      ranked('AP-1', '10'),
      ranked('AP-2', '9'),
      ranked('AP-3', '2.9541'),
      ranked('AP-4', '2.954'),
    ];
    expect(packages.toSorted(byRank).map((p) => p.id)).toEqual(['AP-4', 'AP-3', 'AP-2', 'AP-1']);
  });

  it('puts equal ranks in order of their number and packages without a rank last', () => {
    const packages = [
      ranked('AP-7', '—'),
      ranked('AP-8', ''),
      ranked('AP-1001', '3'),
      ranked('AP-999', '3'),
    ];
    expect(packages.toSorted(byRank).map((p) => p.id)).toEqual([
      'AP-999',
      'AP-1001',
      'AP-7',
      'AP-8',
    ]);
  });
});

describe('isOpen', () => {
  it.each([
    ['vorgeschlagen', true],
    ['in Arbeit (Epic)', true],
    ['blockiert', true],
    ['fertig (geprüft)', false],
    ['verworfen', false],
    ['', true],
  ])('%s → %s', (status, open) => {
    expect(isOpen({ status })).toBe(open);
  });
});

describe('table', () => {
  it('has the columns of the overview and a link to the file', () => {
    expect(tableRow(parse())).toBe(
      '| 2.95 | [AP-101](AP-101-beispiel.md) | Beispiel | in Arbeit | 3 | ja — Sirat 2026-12-01 | Risiko: der Bon fehlt | 2026-12-24 |',
    );
  });

  it('does not break when a field contains a vertical bar', () => {
    expect(tableRow(parse({ title: 'a | b' }))).toContain('| a \\| b |');
  });

  it('is sorted by rank', () => {
    const rows = tableRows(renderTable([parse({ id: 'AP-102', Rang: '3 — x' }), parse()]));
    expect(rows.map((row) => row.match(/AP-\d+/)[0])).toEqual(['AP-101', 'AP-102']);
  });
});

describe('tableRows', () => {
  it('finds rows with and without a rank column, and no prose', () => {
    const readme =
      '# Arbeitspakete\n\nSiehe [AP-001](x.md).\n\n| Rang | AP |\n|---|---|\n| 1 | [AP-001](x.md) |\n| AP-002 | y |\n| — | [AP-003](x.md) |\n';
    expect(tableRows(readme)).toEqual([
      '| 1 | [AP-001](x.md) |',
      '| AP-002 | y |',
      '| — | [AP-003](x.md) |',
    ]);
  });
});

describe('misnamedFiles', () => {
  it('names every document the overview would silently leave out', () => {
    const wrong = [
      'AP-900.md',
      'AP-901_titel.md',
      'ap-902-klein.md',
      'AP-903a-titel.md',
      '904-titel.md',
    ];
    expect(misnamedFiles(['AP-001-titel.md', ...wrong])).toEqual(wrong);
  });

  it('accepts the readme, the template, companions of a package and other file types', () => {
    const fine = [
      'README.md',
      '_vorlage.md',
      'entwurf-AP-133-drossel.md',
      'testprotokoll-AP-001-x.md',
      'bild.png',
    ];
    expect(misnamedFiles(fine)).toEqual([]);
  });
});

describe('headerProblems', () => {
  it('accepts a complete header, also without a rank value or a roadmap step', () => {
    expect(headerProblems(parse())).toEqual([]);
    expect(headerProblems(parse({ Rang: '— (fertig)', 'Roadmap-Schritt': '—' }))).toEqual([]);
  });

  it.each([
    ['Status', { Status: null }],
    ['Status', { Status: 'fast fertig' }],
    ['Rang', { Rang: null }],
    ['Rang', { Rang: 'hoch' }],
    ['Roadmap-Schritt', { 'Roadmap-Schritt': null }],
    ['Entsteht Code', { code: null }],
    ['Zuletzt geändert', { Angelegt: '2026-12-01' }],
    ['Überschrift', { title: '' }],
  ])('names the missing or unreadable field %s', (field, change) => {
    const problems = headerProblems(parse(change));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('AP-101-beispiel.md');
    expect(problems[0]).toContain(field);
  });

  it('notices a file that was renumbered without its heading', () => {
    const problems = headerProblems(parseWorkPackage('AP-102-beispiel.md', file({ id: 'AP-101' })));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('AP-101');
  });
});
