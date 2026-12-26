// Führt die geplanten Prüfungen nebeneinander aus, alle bis zum Ende und unter einer gemeinsamen Zeitgrenze.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Mehr nebeneinander bringt nichts: Die größte Typprüfung bestimmt die Dauer, und der Arbeitsspeicher ist geteilt.
const PARALLEL = 4;
// Darüber endet ein Prozess durch ein Signal oder einen Absturz (134 = Speicher voll), nicht durch einen Fund.
const CRASH_CODE = 128;

/**
 * @typedef {{ name: string, state: 'green' | 'red' | 'incomplete', reason: string, output: string, ms: number }} Result
 * @param {import('./plan.mjs').Job} job
 * @param {string} root
 * @param {AbortSignal} signal
 * @param {number} limitMs
 * @returns {Promise<Result>}
 */
function runOne({ name, entry, args }, root, signal, limitMs) {
  const begin = performance.now();
  /**
   * @param {Result['state']} state
   * @param {string} reason
   * @param {string} [output]
   * @returns {Result}
   */
  const result = (state, reason, output = '') => ({
    name,
    state,
    reason,
    output,
    ms: Math.round(performance.now() - begin),
  });
  const timedOut = `Zeitgrenze von ${Math.round(limitMs / 1000)} s erreicht`;
  if (signal.aborted) return Promise.resolve(result('incomplete', timedOut));
  if (!existsSync(join(root, entry))) {
    return Promise.resolve(result('red', '', `${entry} fehlt. Zuerst: pnpm install`));
  }
  return new Promise((resolve) => {
    // Ohne Shell: Dateinamen bleiben Argumente, gleich welche Zeichen sie enthalten.
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      signal,
      killSignal: 'SIGKILL',
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.on('error', (error) => {
      if (error.name !== 'AbortError')
        resolve(result('incomplete', `nicht gestartet (${error.message})`, output));
    });
    child.on('close', (code, killedBy) => {
      if (code === 0) resolve(result('green', '', output));
      else if (signal.aborted) resolve(result('incomplete', timedOut, output));
      else if (killedBy !== null || /** @type {number} */ (code) >= CRASH_CODE)
        resolve(result('incomplete', `abgestürzt (${killedBy ?? `Code ${code}`})`, output));
      else resolve(result('red', '', output));
    });
  });
}

/**
 * Ergebnisse in der Reihenfolge der `jobs`. `state`: `green`, `red` (Fund) oder `incomplete` (abgestürzt oder
 * Zeitgrenze, `reason` nennt es).
 * @param {import('./plan.mjs').Job[]} jobs
 * @param {{ root: string, limitMs: number }} options
 * @returns {Promise<Result[]>}
 */
export async function runJobs(jobs, { root, limitMs }) {
  const signal = AbortSignal.timeout(limitMs);
  /** @type {Result[]} */
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next;
      next += 1;
      results[index] = await runOne(jobs[index], root, signal, limitMs);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return results;
}
