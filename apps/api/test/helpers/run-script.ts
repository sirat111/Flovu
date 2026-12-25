import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

// Grenze eines Tests, der ein Skript startet: Der Prozess lädt seine Module über den TypeScript-Lader. Allein sind das
// ein bis zwei Sekunden, neben den übrigen Tests ein Vielfaches davon.
export const SCRIPT_TEST_TIMEOUT_MS = 60_000;

export interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Startet `node --import enable-ts.mjs …args` im Repo-Ordner und wartet auf das Ende. Eine eigene Frist gibt es nicht:
 * `signal` kommt vom Test, der Prozess endet also mit dessen Zeitgrenze und nie davor. Von der Umgebung des Testlaufs
 * kommt nur das Nötigste mit, keine Zugangsdaten.
 */
export function runScript(
  args: readonly string[],
  options: { readonly env: NodeJS.ProcessEnv; readonly signal: AbortSignal },
): Promise<ScriptResult> {
  const env = { ...options.env };
  for (const name of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', './apps/api/demo/enable-ts.mjs', ...args], {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: options.signal,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
