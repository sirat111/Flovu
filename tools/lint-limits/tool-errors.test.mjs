import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)) });

async function rulesHit(filePath, text) {
  const [result] = await eslint.lintText(text, { filePath });
  return (result?.messages ?? []).map(({ ruleId }) => ruleId);
}

describe('Werkzeuge und Hooks haben keine Typprüfung, ESLint fängt dort die groben Fehler', () => {
  it.each(['tools/x/cli.mjs', '.claude/hooks/x.mjs', '.claude/hooks/lib/x.mjs', '.claude/skills/x/y.mjs'])('%s', async (filePath) => {
    expect(await rulesHit(filePath, 'missing();\n')).toEqual(['no-undef']);
    expect(await rulesHit(filePath, 'export const a = { b: 1, b: 2 };\n')).toEqual(['no-dupe-keys']);
    expect(await rulesHit(filePath, "import { join } from 'node:path';\nprocess.stdout.write(join('a', 'b'));\n")).toEqual([]);
  });

  it('andere Arbeitsordner unter .claude/worktrees bleiben draußen', async () => {
    expect(await eslint.isPathIgnored('.claude/worktrees/x/tools/x.mjs')).toBe(true);
  });
});
