import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import {
  COMPLEXITY_LIMIT,
  MAX_FILE_LINES_LIMIT,
  MAX_LINES_LIMIT,
  frozenLimitsFromResults,
  frozenOverrides,
  renderFrozenLimits,
} from './lint-limits.mjs';

// Gegenprobe zur Größenbremse: ESLint läuft mit der echten eslint.config.mjs des Repos über
// erzeugten Quelltext. Die Dateien gibt es nicht auf der Platte — der Pfad entscheidet nur, welche
// Regeln gelten (`__fixtures__` ist vom Lint ausgenommen und taugt deshalb nicht als Ablageort).

const root = fileURLToPath(new URL('../..', import.meta.url));
const SIZE_RULES = ['complexity', 'max-lines-per-function', 'max-lines'];
// Das Laden der Konfiguration samt Plugins dauert beim ersten Aufruf einige Sekunden.
const LINT_TIMEOUT_MS = 60_000;
// Die Probe-Dateien gehören zu keinem tsconfig; der typbasierte Parser würde sie ablehnen. Die
// Größenregeln brauchen keine Typen, also läuft der Parser hier ohne Projektdienst.
const WITHOUT_TYPE_INFORMATION = {
  files: ['**/*.{ts,tsx}'],
  languageOptions: { parserOptions: { projectService: false } },
};

// Eine Funktion mit genau `complexity` Pfaden: 1 für die Funktion plus 1 je `if`.
function functionWithComplexity(complexity) {
  const branches = Array.from(
    { length: complexity - 1 },
    (_, i) => `  if (n === ${i}) total += ${i};`,
  );
  return [
    'export function probe(n: number): number {',
    '  let total = 0;',
    ...branches,
    '  return total;',
    '}',
    '',
  ].join('\n');
}

// Eine Funktion mit genau `lines` Zeilen (Kopf und schließende Klammer zählen mit), ohne Verzweigung.
function functionWithLines(lines) {
  const body = Array.from({ length: lines - 4 }, (_, i) => `  total += ${i};`);
  return [
    'export function probe(): number {',
    '  let total = 0;',
    ...body,
    '  return total;',
    '}',
    '',
  ].join('\n');
}

function describeWithLines(lines) {
  const body = Array.from({ length: lines - 2 }, (_, i) => `  it('case ${i}', () => {});`);
  return [
    "import { describe, it } from 'vitest';",
    "describe('probe', () => {",
    ...body,
    '});',
    '',
  ].join('\n');
}

async function sizeFindings(relativePath, text, overrideConfig = []) {
  const eslint = new ESLint({
    cwd: root,
    // Nur die Größenregeln auswerten: der Test prüft die Bremse, nicht die übrigen Regeln.
    ruleFilter: ({ ruleId }) => SIZE_RULES.includes(ruleId),
    overrideConfig: [WITHOUT_TYPE_INFORMATION, ...overrideConfig],
  });
  const results = await eslint.lintText(text, { filePath: join(root, relativePath) });
  const messages = results.flatMap((result) => result.messages);
  // Ein Parserfehler oder eine ignorierte Datei wäre kein Beleg für „nicht gemeldet“.
  expect(messages.filter((message) => message.ruleId === null)).toEqual([]);
  return messages.map((message) => message.ruleId);
}

describe('size limits in the repository lint configuration', () => {
  it(
    'reports a source function above the complexity limit',
    async () => {
      const findings = await sizeFindings(
        'packages/core/src/size-probe.ts',
        functionWithComplexity(COMPLEXITY_LIMIT + 1),
      );
      expect(findings).toEqual(['complexity']);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'reports a source function above the length limit',
    async () => {
      const findings = await sizeFindings(
        'packages/core/src/size-probe.ts',
        functionWithLines(MAX_LINES_LIMIT + 1),
      );
      expect(findings).toEqual(['max-lines-per-function']);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'reports an oversized component in the staff app',
    async () => {
      const findings = await sizeFindings(
        'apps/web-staff/src/size-probe.tsx',
        functionWithLines(MAX_LINES_LIMIT + 1),
      );
      expect(findings).toEqual(['max-lines-per-function']);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'accepts a source function exactly at both limits',
    async () => {
      const atComplexityLimit = await sizeFindings(
        'packages/core/src/size-probe.ts',
        functionWithComplexity(COMPLEXITY_LIMIT),
      );
      const atLengthLimit = await sizeFindings(
        'packages/core/src/size-probe.ts',
        functionWithLines(MAX_LINES_LIMIT),
      );
      expect([...atComplexityLimit, ...atLengthLimit]).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'does not report a long describe block in a test file',
    async () => {
      const findings = await sizeFindings(
        'packages/core/src/size-probe.test.ts',
        describeWithLines(MAX_LINES_LIMIT * 3),
      );
      expect(findings).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );
});

// Eine Datei mit genau `lines` Zeilen, ohne Funktion: Leerzeilen und Kommentare zählen mit.
function fileWithLines(lines) {
  return [
    '// Probe',
    '',
    ...Array.from({ length: lines - 2 }, (_, i) => `export const probe${i} = ${i};`),
    '',
  ].join('\n');
}

describe('file length limit in the repository lint configuration', () => {
  it.each([
    'packages/core/src/size-probe.ts',
    'apps/web-staff/src/size-probe.tsx',
    'tools/size-probe/size-probe.mjs',
    '.claude/hooks/size-probe.mjs',
  ])(
    'reports %s one line above the limit, not at the limit',
    async (file) => {
      expect(await sizeFindings(file, fileWithLines(MAX_FILE_LINES_LIMIT))).toEqual([]);
      expect(await sizeFindings(file, fileWithLines(MAX_FILE_LINES_LIMIT + 1))).toEqual([
        'max-lines',
      ]);
    },
    LINT_TIMEOUT_MS,
  );

  it.each([
    'packages/core/test/size-probe.test.ts',
    'tools/size-probe/size-probe.test.mjs',
    'apps/api/demo/size-probe.ts',
  ])(
    'does not limit %s',
    async (file) => {
      expect(await sizeFindings(file, fileWithLines(MAX_FILE_LINES_LIMIT * 2))).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'keeps a frozen file at its frozen length',
    async () => {
      const file = 'packages/core/src/size-probe-frozen.ts';
      const overrides = frozenOverrides({ [file]: { maxFileLines: MAX_FILE_LINES_LIMIT + 200 } });
      const at = await sizeFindings(file, fileWithLines(MAX_FILE_LINES_LIMIT + 200), overrides);
      const above = await sizeFindings(file, fileWithLines(MAX_FILE_LINES_LIMIT + 201), overrides);
      expect([at, above]).toEqual([[], ['max-lines']]);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'freezing the length of a tool script does not switch on the limits per function',
    async () => {
      const file = 'tools/size-probe/size-probe-frozen.mjs';
      const overrides = frozenOverrides({ [file]: { maxFileLines: MAX_FILE_LINES_LIMIT + 200 } });
      const text = functionWithComplexity(COMPLEXITY_LIMIT + 1).replaceAll(': number', '');
      expect(await sizeFindings(file, text, overrides)).toEqual([]);
      expect(() => frozenOverrides({ [file]: { complexity: COMPLEXITY_LIMIT + 5 } })).toThrow(
        /complexity/,
      );
    },
    LINT_TIMEOUT_MS,
  );

  it('rejects an entry at the general limit, so it goes once the file is split', () => {
    expect(() =>
      frozenOverrides({ 'apps/api/src/a.ts': { maxFileLines: MAX_FILE_LINES_LIMIT } }),
    ).toThrow(/apps\/api\/src\/a\.ts/);
  });

  it('measures the length and renders it into the list', async () => {
    const text = 'File has too many lines (1240). Maximum allowed is 1000.';
    const results = [
      {
        filePath: join(root, 'apps', 'api', 'src', 'a.ts'),
        messages: [{ ruleId: 'max-lines', message: text }],
      },
    ];
    const frozen = frozenLimitsFromResults(results, root);
    expect(frozen).toEqual({ 'apps/api/src/a.ts': { maxFileLines: 1240 } });
    const source = renderFrozenLimits(frozen);
    const loaded = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    expect(loaded.FROZEN_LIMITS).toEqual(frozen);
  });
});

describe('frozen limits of a single file', () => {
  const frozenFile = 'packages/core/src/size-probe-frozen.ts';
  const frozen = {
    [frozenFile]: { complexity: COMPLEXITY_LIMIT + 5, maxLines: MAX_LINES_LIMIT + 30 },
  };

  it(
    'accepts the frozen file exactly at its frozen values',
    async () => {
      const overrides = frozenOverrides(frozen);
      const complexity = await sizeFindings(
        frozenFile,
        functionWithComplexity(COMPLEXITY_LIMIT + 5),
        overrides,
      );
      const length = await sizeFindings(
        frozenFile,
        functionWithLines(MAX_LINES_LIMIT + 30),
        overrides,
      );
      expect([...complexity, ...length]).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'reports the frozen file as soon as it grows beyond its frozen values',
    async () => {
      const overrides = frozenOverrides(frozen);
      const complexity = await sizeFindings(
        frozenFile,
        functionWithComplexity(COMPLEXITY_LIMIT + 6),
        overrides,
      );
      const length = await sizeFindings(
        frozenFile,
        functionWithLines(MAX_LINES_LIMIT + 31),
        overrides,
      );
      expect([...complexity, ...length]).toEqual(['complexity', 'max-lines-per-function']);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    'keeps the general limit for every file that is not frozen',
    async () => {
      const findings = await sizeFindings(
        'packages/core/src/size-probe.ts',
        functionWithComplexity(COMPLEXITY_LIMIT + 1),
        frozenOverrides(frozen),
      );
      expect(findings).toEqual(['complexity']);
    },
    LINT_TIMEOUT_MS,
  );

  it('keeps the general limit for the rule a frozen file does not list', () => {
    const [override] = frozenOverrides({ 'apps/api/src/long.ts': { maxLines: 200 } });
    expect(override.files).toEqual(['apps/api/src/long.ts']);
    expect(override.rules.complexity).toEqual(['error', COMPLEXITY_LIMIT]);
    expect(override.rules['max-lines-per-function']).toEqual([
      'error',
      { max: 200, skipBlankLines: true, skipComments: true },
    ]);
  });

  it('rejects an entry that does not exceed the general limit, so it gets removed instead of kept', () => {
    expect(() =>
      frozenOverrides({ 'apps/api/src/a.ts': { complexity: COMPLEXITY_LIMIT } }),
    ).toThrow(/apps\/api\/src\/a\.ts/);
    expect(() => frozenOverrides({ 'apps/api/src/a.ts': { maxLines: MAX_LINES_LIMIT } })).toThrow();
    expect(() => frozenOverrides({ 'apps/api/src/a.ts': {} })).toThrow();
  });

  it('rejects an unknown key, so a typo cannot switch a limit off', () => {
    expect(() => frozenOverrides({ 'apps/api/src/a.ts': { complexty: 30 } })).toThrow(/complexty/);
  });
});

describe('measuring the frozen limits from a lint run', () => {
  const message = (ruleId, text) => ({ ruleId, message: text });
  const results = [
    {
      filePath: join(root, 'packages', 'core', 'src', 'b.ts'),
      messages: [
        message('complexity', "Function 'a' has a complexity of 23. Maximum allowed is 20."),
        message('complexity', 'Arrow function has a complexity of 31. Maximum allowed is 20.'),
        message('@typescript-eslint/no-explicit-any', 'Unexpected any.'),
      ],
    },
    {
      filePath: join(root, 'apps', 'api', 'src', 'a.ts'),
      messages: [
        message(
          'max-lines-per-function',
          "Function 'x' has too many lines (212). Maximum allowed is 150.",
        ),
        message(
          'max-lines-per-function',
          "Function 'y' has too many lines (180). Maximum allowed is 150.",
        ),
      ],
    },
    { filePath: join(root, 'apps', 'api', 'src', 'clean.ts'), messages: [] },
  ];

  it('keeps the highest value per file and rule, sorted by path with forward slashes', () => {
    const frozen = frozenLimitsFromResults(results, root);
    expect(frozen).toEqual({
      'apps/api/src/a.ts': { maxLines: 212 },
      'packages/core/src/b.ts': { complexity: 31 },
    });
    expect(Object.keys(frozen)).toEqual(['apps/api/src/a.ts', 'packages/core/src/b.ts']);
  });

  it('fails loudly on a message it cannot read instead of dropping the file', () => {
    const unreadable = [
      { filePath: join(root, 'a.ts'), messages: [message('complexity', 'something else')] },
    ];
    expect(() => frozenLimitsFromResults(unreadable, root)).toThrow(/a\.ts/);
  });

  it('renders a list that loads back to the same limits', async () => {
    const frozen = frozenLimitsFromResults(results, root);
    const source = renderFrozenLimits(frozen);
    const loaded = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    expect(loaded.FROZEN_LIMITS).toEqual(frozen);
  });
});
