// age für kleine Mengen (ADR 0066 Abschnitt 7): eine Zeile des Löschregisters verschließen oder ein Register-Objekt
// öffnen. Die Eingabe (Zeile bzw. privater Schlüssel) geht nur über stdin, das Ergebnis kommt nur über stdout in den
// Arbeitsspeicher. Was age auf stderr sagt, wird verworfen: Es kann Eingaben wiederholen. Ein Werkzeug, das hängt oder
// mehr ausgibt als erlaubt, wird beendet; das Ergebnis ist dann `undefined`, nie ein halbes.
import { spawn as nodeSpawn } from 'node:child_process';
import type { Command, Spawn } from '../pipeline.ts';

export async function runAgeBytes(o: {
  command: Command;
  /** Hinter die Argumente des Befehls, etwa die Datei beim Öffnen. */
  args?: readonly string[];
  input: Buffer;
  maxOutputBytes: number;
  timeoutMs: number;
  spawn?: Spawn;
}): Promise<Buffer | undefined> {
  const spawn = o.spawn ?? nodeSpawn;
  let child: ReturnType<Spawn>;
  try {
    child = spawn(o.command.command, [...o.command.args, ...(o.args ?? [])], {
      env: { ...o.command.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch {
    // Startet gar nicht: kein Ergebnis.
    return undefined;
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const stop = (): void => {
      failed = true;
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    };
    const timer = setTimeout(stop, o.timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > o.maxOutputBytes) stop();
      else chunks.push(chunk);
    });
    child.stderr?.resume();
    // Endet age, bevor es die Eingabe liest, scheitert das Schreiben; maßgeblich ist sein Exit-Code.
    child.stdin?.on('error', () => {});
    child.on('error', () => {
      stop();
      clearTimeout(timer);
      resolve(undefined);
    });
    child.once('close', () => {
      clearTimeout(timer);
      resolve(!failed && child.exitCode === 0 ? Buffer.concat(chunks) : undefined);
    });
    child.stdin?.end(o.input);
  });
}
