// Git lesen für den Start-Hook.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** Englische Meldungen zum Auswerten; nie nach Zugangsdaten fragen, auch nicht in einem Fenster. */
export const GIT_ENV = {
  LC_ALL: 'C',
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
  GIT_ASKPASS: '',
};

/**
 * Ausgabe eines lesenden Git-Befehls oder null, wenn er scheitert. Nimmt keine Sperre: Unter Windows endet Git mit dem
 * Hook, und eine Sperrdatei bliebe dann im Ordner liegen.
 * @param {string} folder
 * @param {...string} args
 */
export async function readGit(folder, ...args) {
  try {
    const { stdout } = await promisify(execFile)('git', ['--no-optional-locks', ...args], {
      cwd: folder,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, ...GIT_ENV },
    });
    return stdout.trim();
  } catch {
    return null;
  }
}
