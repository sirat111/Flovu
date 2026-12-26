// Ruft die GitHub-Kommandozeile auf. Fehler werfen mit der ersten Zeile der Meldung.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** @param {...string} args */
export async function gh(...args) {
  try {
    const { stdout } = await promisify(execFile)('gh', args, {
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    });
    return stdout;
  } catch (error) {
    const reason = error.killed
      ? 'gh: Zeitüberschreitung'
      : String(error.stderr || error.message)
          .trim()
          .split('\n')[0]
          .slice(0, 300);
    throw new Error(reason, { cause: error });
  }
}
