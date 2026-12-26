// SessionStart: bringt den Hauptordner auf den Stand von main und gibt dem Agenten den aktuellen Stand mit. Die Ausgabe
// (stdout) landet im Kontext der Sitzung. Bewusst kurz gehalten.
//
// Fest eingebunden sind hier nur Bausteine von Node: Ist eine eigene Datei kaputt, soll der Start-Text das melden statt
// auszufallen. Jeder Teil wird erst geladen, wenn er dran ist, also nach dem Nachziehen schon in der neuen Fassung.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Fristen in Sekunden, zusammen unter der Zeitgrenze des Hooks (15, .claude/settings.json): Wird sie überschritten,
// verwirft Claude Code den ganzen Text. Kein Teil darf dafür die Ereignisschleife blockieren (kein `spawnSync`).
/**
 * @typedef {[name: string, file: string, seconds: number]} Part
 * @type {Part}
 */
const MAIN_FOLDER = ['Der Stand des Hauptordners', './lib/main-folder.mjs', 9];
/** @type {Part} */
const HOOKS = ['Der Zustand der Hooks', './lib/hook-health.mjs', 4];
/** @type {Part} */
const STATE = ['Der Stand des Repos', './lib/session-state.mjs', 4];

/** @returns {import('./lib.mjs').HookInput} */
function sessionInput() {
  try {
    return JSON.parse(readFileSync(0, 'utf8')) ?? {};
  } catch {
    // Ohne lesbare Eingabe gilt der Projektordner.
    return {};
  }
}

const input = sessionInput();
const root = resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
const session = { root, cwd: resolve(input.cwd || root), source: input.source };

/**
 * @param {string} file
 * @param {number} seconds
 * @returns {Promise<string[]>}
 */
async function reportOf(file, seconds) {
  const { report } = await import(file);
  return report({ ...session, limitMs: seconds * 1000 });
}

/**
 * @param {number} seconds
 * @returns {Promise<never>}
 */
async function tooLate(seconds) {
  await sleep(seconds * 1000);
  throw new Error(`nach ${seconds} Sekunden nicht fertig`);
}

/** @param {Part} part */
async function linesOf([name, file, seconds]) {
  try {
    return [...(await Promise.race([reportOf(file, seconds), tooLate(seconds)])), ''];
  } catch (error) {
    const reason = String(error?.message ?? error)
      .split(/\r?\n/)[0]
      .slice(0, 300);
    return [`## ACHTUNG: ${name} fehlt`, `${file} ist gescheitert: ${reason}. Sirat melden.`, ''];
  }
}

const out = ['# flovu — Stand zu Sitzungsbeginn', ''];
// Zuerst allein: Die anderen beiden sollen schon den nachgezogenen Ordner sehen.
out.push(...(await linesOf(MAIN_FOLDER)));
out.push(...(await Promise.all([linesOf(HOOKS), linesOf(STATE)])).flat());
out.push(
  'Quelle der Wahrheit: docs/briefing.md. [FEST] nicht neu diskutieren. Sitzung mit /handoff abschließen.',
);
// Ein Teil, der seine Frist überschritten hat, hielte den Hook sonst weiter am Leben. Git läuft auch danach zu Ende.
process.stdout.write(out.join('\n') + '\n', () => process.exit(0));
