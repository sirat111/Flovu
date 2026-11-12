// Startet ein Werkzeug ohne Shell. `input`: Text oder Lese-Stream für stdin; `output`: Schreib-Stream
// für stdout (Binärdaten), sonst wird stdout als Text gesammelt. Liefert Exit-Code, stdout und stderr.
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';

export async function run({ command, args }, { input, output } = {}) {
  const child = spawn(command, args, {
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
  });

  const outputDone = output === undefined ? Promise.resolve() : pipeline(child.stdout, output);
  if (output === undefined) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
  }

  // Bricht das Werkzeug ab, bevor es seine Eingabe gelesen hat, scheitert das Schreiben (EPIPE). Das
  // ist dann nur die Folge; maßgeblich sind Exit-Code und stderr des Werkzeugs.
  let inputError;
  let inputDone = Promise.resolve();
  if (typeof input === 'string') {
    child.stdin.on('error', (error) => {
      inputError = error;
    });
    child.stdin.end(input);
  } else if (input !== undefined) {
    inputDone = pipeline(input, child.stdin).catch((error) => {
      inputError = error;
    });
  }

  const [code] = await Promise.all([exited, outputDone, inputDone]);
  if (code === 0 && inputError !== undefined) throw inputError;
  return { code, stdout, stderr };
}
