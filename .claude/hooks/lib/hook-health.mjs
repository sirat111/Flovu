// Meldet eingetragene Hooks, die fehlen oder sich nicht laden lassen. Claude Code übergeht einen gescheiterten Hook und
// führt den Befehl aus, den er sperren sollte.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const SETTINGS = '.claude/settings.json';
const LOAD_CHECK = join(dirname(fileURLToPath(import.meta.url)), 'load-check.mjs');
// Kürzer als die Frist dieses Teils in session-start.mjs, damit der genauere Grund ankommt.
const LOAD_CHECK_LIMIT_MS = 3_000;
// Die Form, in der dieses Repo seine Hooks einträgt.
const OWN_SCRIPT = /^node "\$CLAUDE_PROJECT_DIR\/([^"$]+\.mjs)"$/;

/**
 * Alle eingetragenen Befehle, jeder einmal.
 * @typedef {Record<string, { hooks: { type?: string, command?: string }[] }[]>} HookSettings
 * @param {string} root
 */
function registeredCommands(root) {
  /** @type {{ hooks?: HookSettings }} */
  const { hooks = {} } = JSON.parse(readFileSync(join(root, SETTINGS), 'utf8'));
  const commands = Object.values(hooks).flatMap((groups) =>
    groups.flatMap((group) => group.hooks.map((hook) => hook.command ?? `(Art ${hook.type})`)),
  );
  return [...new Set(commands)];
}

/**
 * Grund je Datei, die sich nicht laden lässt. In einem eigenen Prozess, damit der Stand auf der Platte zählt.
 * @param {string} root
 * @param {string[]} files
 * @returns {Promise<Record<string, string>>}
 */
async function loadErrors(root, files) {
  if (files.length === 0) return {};
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [LOAD_CHECK, ...files], {
      cwd: root,
      windowsHide: true,
      timeout: LOAD_CHECK_LIMIT_MS,
    });
    return JSON.parse(stdout);
  } catch (error) {
    const detail = /** @type {string} */ (
      String(error.stderr || error.message)
        .trim()
        .split(/\r?\n/)
        .at(-1)
    );
    throw new Error(`Ladeprüfung gescheitert (${detail.slice(0, 200)})`, { cause: error });
  }
}

/** @param {{ root: string }} session */
export async function report({ root }) {
  let commands;
  try {
    commands = registeredCommands(root);
  } catch (error) {
    return [
      '## ACHTUNG: Hooks ausgefallen',
      `- ${SETTINGS} ist nicht lesbar: ${error.message}`,
      'Sirat melden.',
    ];
  }
  const scripts = commands.map((command) => OWN_SCRIPT.exec(command)?.[1]);
  const files = scripts.filter((file) => file !== undefined);
  const missing = files.filter((file) => !existsSync(join(root, file)));
  const errors = await loadErrors(
    root,
    files.filter((file) => !missing.includes(file)),
  );

  const broken = [
    ...missing.map((file) => `- ${file}: Datei fehlt`),
    ...Object.entries(errors).map(([file, reason]) => `- ${file}: ${reason}`),
  ];
  const unknown = commands
    .filter((_, index) => scripts[index] === undefined)
    .map((command) => `Hook nicht geprüft: ${command.slice(0, 120)}`);
  if (broken.length === 0)
    return [
      ...unknown,
      ...(unknown.length === 0 ? ['Hooks: alle eingetragenen lassen sich laden.'] : []),
    ];
  return [
    '## ACHTUNG: Hooks ausgefallen',
    ...broken,
    ...unknown,
    'Was sie sperren oder melden sollten, geht gerade ungeprüft durch. Sofort Sirat melden und bis zur Klärung nichts einchecken.',
  ];
}
