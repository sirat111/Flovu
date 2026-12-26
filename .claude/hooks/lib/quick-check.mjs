// Was der Hook vor dem Hochladen (pre-push-check.mjs) und die Kurzprüfung (tools/quick-check) voneinander wissen
// müssen: Ort, Endcodes und Zeitgrenzen. Der Hook läuft in der Fassung des Hauptordners, die Kurzprüfung in der des
// geprüften Zweigs. Deshalb bleiben Aufruf (`--push <commit> …`) und Endcodes, wie sie sind.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPT = 'tools/quick-check/cli.mjs';
const OWN_SCRIPT = fileURLToPath(new URL(`../../../${SCRIPT}`, import.meta.url));

/** Jeder andere Code heißt: Die Kurzprüfung ist abgestürzt. 1 bleibt frei, damit endet Node nach einem Fehler. */
export const EXIT = Object.freeze({ green: 0, findings: 2, incomplete: 3 });

/** Danach beendet die Kurzprüfung, was noch läuft, und meldet es. */
export const LIMIT_MS = 110_000;
/** Danach beendet der Hook eine Kurzprüfung, die sich nicht selbst beendet hat. */
export const HARD_LIMIT_MS = 125_000;

/** @type {Map<number | null, string>} */
const OUTCOMES = new Map([
  [EXIT.green, 'green'],
  [EXIT.findings, 'findings'],
  [EXIT.incomplete, 'incomplete'],
]);

// Mit allen Kindern, sonst rechnen Typprüfung und Lint nach dem Abbruch weiter.
/** @param {import('node:child_process').ChildProcess} child */
function killTree(child) {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-(/** @type {number} */ (child.pid)), 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/**
 * Lässt die Kurzprüfung des Ordners `root` über `tips` laufen. `outcome`: `green`, `findings`, `incomplete`, `crashed`
 * oder `hung` (hat ihre eigene Zeitgrenze nicht eingehalten). Hat ein älterer Zweig sie noch nicht, sucht die Fassung
 * neben dieser Datei nur nach verbotenen Inhalten (`contentsOnly`).
 * @param {{ root: string, tips: string[], limitMs?: number }} options
 * @returns {Promise<{ outcome: string, contentsOnly: boolean, text: string }>}
 */
export function runQuickCheck({ root, tips, limitMs = HARD_LIMIT_MS }) {
  const contentsOnly = !existsSync(join(root, SCRIPT));
  const args = contentsOnly ? [OWN_SCRIPT, '--contents'] : [SCRIPT, '--push'];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...args, ...tips], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // Unter Linux eine eigene Prozessgruppe, damit `killTree` sie als Ganzes trifft.
      detached: process.platform !== 'win32',
    });
    let text = '';
    let hung = false;
    const timer = setTimeout(() => {
      hung = true;
      killTree(child);
    }, limitMs);
    child.stdout.setEncoding('utf8').on('data', (chunk) => (text += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (text += chunk));
    /** @param {string} outcome */
    const finish = (outcome) => {
      clearTimeout(timer);
      resolve({ outcome, contentsOnly, text: text.trim() });
    };
    child.on('error', (error) => {
      text += `\n${error.message}`;
      finish('crashed');
    });
    child.on('close', (code) => finish(hung ? 'hung' : (OUTCOMES.get(code) ?? 'crashed')));
  });
}
