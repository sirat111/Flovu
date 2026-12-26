import { describe, expect, it } from 'vitest';
import { commitFindings, contentFindings } from './content.mjs';

// Zur Laufzeit zusammengesetzt, damit diese Datei selbst kein Geheimnis-Muster enthält.
const FAKE_TOKEN = 'ghp_' + 'A'.repeat(36);
const RLS_OFF = ['alter table orders', 'disable', 'row level security;'].join(' ');

/** Eine geänderte Datei; ohne `added` sind alle Zeilen neu. */
function changed(path, text, { added, isNew = added === undefined } = {}) {
  const lines = text.split('\n');
  return { path, lines, isNew, added: new Set(added ?? lines.map((_, i) => i + 1)) };
}

describe('verbotene Inhalte', () => {
  it.each([
    [
      'Import eines fremden Moduls',
      'packages/modules/voice/src/x.ts',
      "import { a } from '@fluvo/module-printing';",
      'importiert Modul "printing"',
    ],
    [
      'Import über mehrere Zeilen',
      'packages/modules/voice/src/x.ts',
      "import {\n  a,\n} from '@fluvo/module-printing';",
      'importiert Modul "printing"',
    ],
    [
      'abgeschalteter Zeilen-Schutz',
      'packages/db/migrations/0099_x.sql',
      RLS_OFF,
      'RLS wird abgeschaltet',
    ],
    [
      'Personendaten im Log',
      'apps/api/src/x.ts',
      'logger.info({ phone }, "read");',
      'apps/api/src/x.ts:1 — Log/Fehler enthält',
    ],
    ['Schlüssel in der Doku', 'docs/notiz.md', `token: ${FAKE_TOKEN}`, 'GitHub-Token'],
    [
      'Schlüssel im Betriebssystem der Agenten',
      '.claude/agents/x.md',
      `token: ${FAKE_TOKEN}`,
      'GitHub-Token',
    ],
    ['Umgebungsdatei', 'apps/api/.env.local', 'A=1', '.env-Dateien'],
    ['Tonaufnahme', 'docs/anruf.wav', '', 'Audiodateien'],
    ['Schlüsselspeicher', 'docs/zugang.kdbx', '', 'Schlüsselspeicher'],
    [
      'Tabelle ohne Mandanten-Spalte',
      'packages/db/migrations/0099_x.sql',
      'create table things (id uuid);',
      'tenant_id',
    ],
  ])('%s', (_name, path, text, expected) => {
    expect(contentFindings([changed(path, text)]).join('\n')).toContain(expected);
  });

  it('nennt den Pfad, aber nie den Schlüssel selbst', () => {
    const [finding] = contentFindings([changed('docs/notiz.md', `token: ${FAKE_TOKEN}`)]);
    expect(finding).toMatch(/^docs\/notiz\.md — /);
    expect(finding).not.toContain(FAKE_TOKEN);
  });

  it('meldet alle Funde aller Dateien', () => {
    const findings = contentFindings([
      changed(
        'packages/modules/voice/src/x.ts',
        "import { a } from '@fluvo/module-printing';\nlogger.info({ phone }, 'x');",
      ),
      changed('docs/notiz.md', `token: ${FAKE_TOKEN}`),
    ]);
    expect(findings).toHaveLength(3);
  });
});

describe('nur neue Zeilen zählen', () => {
  const log = ['logger.info(', '  {', '    order_id,', '    phone,', '  },', ');'].join('\n');

  it('lässt alte Stellen in Ruhe', () => {
    expect(
      contentFindings([changed('apps/api/src/x.ts', `${log}\nconst fresh = 1;`, { added: [7] })]),
    ).toEqual([]);
    expect(
      contentFindings([
        changed(
          'packages/modules/voice/src/x.ts',
          "import { a } from '@fluvo/module-printing';\nconst b = 1;",
          { added: [2] },
        ),
      ]),
    ).toEqual([]);
  });

  it('meldet einen alten Aufruf, in den ein neues Feld gekommen ist', () => {
    const [finding] = contentFindings([changed('apps/api/src/x.ts', log, { added: [4] })]);
    expect(finding).toContain('apps/api/src/x.ts:1 ');
  });

  it('verlangt bei einer geänderten Migration nicht die ganze Tabelle', () => {
    const text = 'create table things (id uuid);\nselect 1;';
    expect(
      contentFindings([changed('packages/db/migrations/0001_x.sql', text, { added: [1] })]),
    ).toEqual([]);
  });
});

describe('kein Fehlalarm', () => {
  it.each([
    ['Doku darf Regeln erklären', 'docs/x.md', RLS_OFF],
    [
      'eigenes Modul',
      'packages/modules/voice/src/x.ts',
      "import { a } from '@fluvo/module-voice/x';\nimport { b } from '@fluvo/core';",
    ],
    [
      'begründete Ausnahme',
      'apps/api/src/x.ts',
      'logger.info({ phone }, "x"); // fluvo-pii-ok: Test',
    ],
    ['Vorlage der Umgebungsdatei', '.env.example', 'FLOVU_APP_PASSWORD='],
    [
      'Befehl für Entwickler schreibt auf die Konsole',
      'tools/x/cli.mjs',
      'console.log(`${count} Dateien`);',
    ],
    ['Test mit erfundener Rufnummer', 'apps/api/test/helpers/x.ts', 'logger.info({ phone }, "x");'],
    ['Browser-Test', 'e2e/x.spec.ts', 'throw new Error(phone);'],
    [
      'Tabelle in einer Probe-Datenbank',
      'packages/db/__fixtures__/x/0000_create.sql',
      'create table things (id uuid);',
    ],
  ])('%s', (_name, path, text) => expect(contentFindings([changed(path, text)])).toEqual([]));
});

describe('Schlüssel in einzelnen Commits', () => {
  it('nennt Commit, Datei und den Weg, nie den Schlüssel', () => {
    const findings = commitFindings([
      { commit: 'abc1234', path: 'docs/x.md', text: `token: ${FAKE_TOKEN}` },
      { commit: 'def5678', path: 'docs/x.md', text: 'clean' },
      { commit: 'def5678', path: '.env', text: 'A=1' },
    ]);
    expect(findings).toHaveLength(2);
    expect(findings[0]).toContain('docs/x.md im Commit abc1234 — GitHub-Token');
    expect(findings[0]).not.toContain(FAKE_TOKEN);
    expect(findings[1]).toContain('.env im Commit def5678');
  });
});
