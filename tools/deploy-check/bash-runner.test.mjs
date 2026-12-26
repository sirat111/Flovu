import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findBash, posix } from './bash.mjs';
import { bashRunner } from './bash-runner.test-support.mjs';

describe('bashRunner', () => {
  const scripts = bashRunner(findBash());
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'flovu-bash-runner-'));
  });
  afterEach(() => scripts.cleanUp(dir));

  const run = (lines, env = {}) => {
    const file = join(dir, 'script.sh');
    writeFileSync(file, `${lines.join('\n')}\n`);
    return scripts.run([posix(file)], { cwd: dir, env: { ...process.env, ...env } });
  };

  // Eine Warnung auf stderr vor der letzten Zeile auf stdout: Über zwei Leitungen käme sie manchmal danach an.
  it('keeps the order in which a script writes to stderr and stdout, as on a terminal', async () => {
    const { code, output } = await run([
      'for i in {1..300}; do echo "warn $i" >&2; echo "line $i"; done',
      'exit 3',
    ]);

    expect(code).toBe(3);
    const expected = Array.from({ length: 300 }, (_, index) => [
      `warn ${index + 1}`,
      `line ${index + 1}`,
    ]).flat();
    expect(output.trimEnd().split('\n')).toEqual(expected);
  });

  it('leaves the programs a script starts alone: what they send to stderr stays out of a captured value', async () => {
    const { output } = await run([
      'value="$(bash -c \'echo hidden >&2; echo seen\' 2>/dev/null)"',
      'echo "[$value]"',
    ]);
    expect(output).toBe('[seen]\n');
  });
});
