// Bash-Skripte der Aufstellung als eigene Prozesse. Eine eigene Frist hat ein Lauf nicht: Es zählt allein die Grenze
// des Tests. Zwei Uhren hießen, dass auf einem vollen Rechner die kürzere einen gesunden Lauf abbricht und der Test
// einen Exit-Code `null` meldet statt „zu langsam“. Läuft der Test in seine Grenze, baut Vitest die Attrappe ab, und
// `cleanUp` beendet, was dann noch läuft.
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { posix } from './bash.mjs';

const ONE_OUTPUT = posix(fileURLToPath(new URL('one-output.sh', import.meta.url)));

export function bashRunner(bash) {
  const running = new Set();
  return {
    /**
     * Liefert { code, output } mit stdout und stderr in der Reihenfolge, in der das Skript sie schreibt; `stdin` fehlt:
     * die Eingabe ist leer.
     */
    run(args, { cwd, env, stdin = '' }) {
      return new Promise((resolve, reject) => {
        const child = spawn(bash, args, {
          cwd,
          env: { ...env, BASH_ENV: ONE_OUTPUT },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        running.add(child);
        let output = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        child.on('error', reject);
        child.on('close', (code) => {
          running.delete(child);
          resolve({ code, output });
        });
        // Bricht das Skript vor dem Lesen ab, ist die Leitung schon zu; das ist kein Testfehler.
        child.stdin.on('error', () => {});
        child.stdin.end(stdin);
      });
    },
    // Nach einem Signal hält Windows den Arbeitsordner des beendeten Prozesses noch einen Moment; `rmSync` wiederholt bei
    // dieser Meldung nicht.
    async cleanUp(dir) {
      for (const child of running) child.kill();
      await rm(dir, { recursive: true, force: true, maxRetries: 10 });
    },
  };
}
