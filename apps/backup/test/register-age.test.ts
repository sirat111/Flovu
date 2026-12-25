import { describe, expect, it } from 'vitest';
import type { Command } from '../src/pipeline.ts';
import { runAgeBytes } from '../src/register/age.ts';

// age für kleine Mengen (ADR 0066 Abschnitt 7): eine Zeile des Löschregisters verschließen oder ein Register-Objekt
// öffnen. Die Eingabe geht nur über stdin, das Ergebnis kommt nur über stdout; was age auf stderr sagt, wird verworfen.
// Statt age laufen kurze Node-Skripte als Ersatz.

function childEnv(): Record<string, string> {
  const root = process.env.SystemRoot;
  return root === undefined ? {} : { SystemRoot: root };
}
const node = (script: string): Command => ({
  command: process.execPath,
  args: ['-e', script],
  env: childEnv(),
});

// Kippt jedes Byte der Eingabe; mit Argument hängt es dessen Text an, damit zu sehen ist, dass Argumente ankommen.
const FLIP = `
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const data = Buffer.concat(chunks);
  for (let i = 0; i < data.length; i++) data[i] ^= 0x5a;
  process.stdout.write(Buffer.concat([data, Buffer.from(process.argv.slice(1).join(','))]));
});`;
const FAILS = `
process.stdin.resume();
process.stdin.on('end', () => { process.stderr.write('Error: secret input leaked here'); process.exitCode = 1; });`;
const HANGS = `process.stdin.resume(); setInterval(() => {}, 60000);`;
const FLOODS = `process.stdout.write(Buffer.alloc(4096, 1)); process.stdin.resume();`;

describe('runAgeBytes', () => {
  it('feeds the input through stdin and returns what came out', async () => {
    const out = await runAgeBytes({
      command: node(FLIP),
      args: ['/backups/x.age'],
      input: Buffer.from('hallo'),
      maxOutputBytes: 1024,
      timeoutMs: 10_000,
    });
    expect(out?.subarray(0, 5)).toEqual(Buffer.from('hallo').map((b) => b ^ 0x5a));
    expect(out?.subarray(5).toString()).toBe('/backups/x.age');
  });

  it('fails when the tool fails', async () => {
    expect(
      await runAgeBytes({
        command: node(FAILS),
        input: Buffer.from('x'),
        maxOutputBytes: 1024,
        timeoutMs: 10_000,
      }),
    ).toBeUndefined();
  });

  // Das Werkzeug endet nie von selbst: Hielte die Frist es nicht an, liefe der Test in seine Zeitgrenze.
  it('stops a tool that hangs', async () => {
    expect(
      await runAgeBytes({
        command: node(HANGS),
        input: Buffer.from('x'),
        maxOutputBytes: 1024,
        timeoutMs: 300,
      }),
    ).toBeUndefined();
  });

  it('stops a tool that writes more than allowed', async () => {
    expect(
      await runAgeBytes({
        command: node(FLOODS),
        input: Buffer.from('x'),
        maxOutputBytes: 1024,
        timeoutMs: 10_000,
      }),
    ).toBeUndefined();
  });

  it('fails when the tool cannot start', async () => {
    expect(
      await runAgeBytes({
        command: { command: 'fluvo-no-such-age-binary', args: [], env: childEnv() },
        input: Buffer.from('x'),
        maxOutputBytes: 1024,
        timeoutMs: 10_000,
      }),
    ).toBeUndefined();
  });
});
