import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from './run.mjs';

// Echte Kindprozesse (Node selbst), kein Docker: Verhalten an der Prozessgrenze.
const node = (script) => ({ command: process.execPath, args: ['-e', script] });

describe('run', () => {
  it('passes text through stdin and collects stdout', async () => {
    const result = await run(node('process.stdin.pipe(process.stdout)'), { input: 'hallo' });
    expect(result).toEqual({ code: 0, stdout: 'hallo', stderr: '' });
  });

  it('reports exit code and stderr of a child that stops reading its input early', async () => {
    const big = Readable.from(
      (function* () {
        for (let i = 0; i < 2000; i += 1) yield Buffer.alloc(64 * 1024, 120);
      })(),
    );
    const result = await run(node("process.stderr.write('kaputt'); process.exit(3)"), {
      input: big,
    });
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('kaputt');
  });
});
