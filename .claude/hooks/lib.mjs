// Gemeinsame Helfer für die flovu-Hooks. Keine Abhängigkeiten außer Node.
import { readFileSync, existsSync, appendFileSync, mkdirSync, statSync, renameSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * @typedef {{
 *   command?: string, file_path?: string, notebook_path?: string, path?: string, glob?: string, pattern?: string,
 *   content?: unknown, edits?: { new_string?: string }[], new_string?: string, description?: string,
 *   subagent_type?: string, skill?: string
 * }} ToolInput
 * @typedef {{
 *   hook_event_name?: string, session_id?: string, agent_type?: string, agent_id?: string, cwd?: string,
 *   source?: string, reason?: string, tool_name?: string, tool_input?: ToolInput,
 *   tool_response?: string | { stdout?: string, stderr?: string }
 * }} HookInput
 * @type {HookInput}
 */
let lastInput = {};

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @returns {HookInput} Leer, wenn die Eingabe nicht lesbar ist; Sperren nehmen `readGuardInput`. */
export function readInput() {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    lastInput = isRecord(input) ? input : {};
  } catch {
    lastInput = {};
  }
  return lastInput;
}

const UNCHECKED = 'Der Aufruf ist ungeprüft. Einmal wiederholen; kommt es wieder, Sirat melden.';

/**
 * Eingabe für eine Sperre (PreToolUse). Eine Sperre, die nicht prüfen kann, hält an: bei unlesbarer Eingabe und wenn sie
 * danach abstürzt. Jeder andere Ausgang als Exit 2 ließe den Aufruf ohne ein Wort durch.
 * @param {'command' | 'file_path'} [required] Angabe, ohne die es nichts zu beurteilen gibt
 * @returns {HookInput & { tool_input: ToolInput }}
 */
export function readGuardInput(required) {
  process.once('uncaughtException', (error) =>
    reject('Angehalten: Die Sperre selbst ist abgestürzt', [
      UNCHECKED,
      String(error?.stack ?? error),
    ]),
  );
  const input = readInput();
  const { tool_input: toolInput } = input;
  if (!isRecord(toolInput) || (required && typeof toolInput[required] !== 'string'))
    reject('Angehalten: Die Eingabe der Sperre ist nicht lesbar', [UNCHECKED]);
  return { ...input, tool_input: toolInput };
}

// Ereignis-Log für das Cockpit: eine JSON-Zeile je Ereignis in .claude/state/events.jsonl (nicht im Git).
// Enthält nur Metadaten (wer, was, welche Datei) — keine Prompts, keine Dateiinhalte.
/**
 * @param {HookInput} input
 * @param {Record<string, unknown>} event
 */
export function logEvent(input, event) {
  try {
    const dir = join(projectDir(input), '.claude', 'state');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'events.jsonl');
    if (existsSync(file) && statSync(file).size > 5 * 1024 * 1024)
      renameSync(file, join(dir, 'events.1.jsonl'));
    const base = {
      ts: new Date().toISOString(),
      session: String(input.session_id || '').slice(0, 8),
      agent: input.agent_type || 'jarvis',
      agentId: input.agent_id ? String(input.agent_id).slice(0, 12) : undefined,
    };
    appendFileSync(file, JSON.stringify({ ...base, ...event }) + '\n', 'utf8');
  } catch {
    // Das Log darf nie die Arbeit blockieren.
  }
}

/** @param {HookInput} input */
export function projectDir(input) {
  return resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
}

// Pfad relativ zum Projekt, immer mit "/" — damit Muster auf Windows und Unix gleich greifen.
/**
 * @param {HookInput} input
 * @param {string | undefined} filePath
 */
export function relPath(input, filePath) {
  const root = projectDir(input);
  const abs = resolve(root, filePath || '');
  const rel = abs.startsWith(root + sep) ? abs.slice(root.length + 1) : abs;
  return rel.split(sep).join('/');
}

// Arbeitsordner liegen unter .claude/worktrees/ im Hauptordner, die Hooks laufen aus dem Hauptordner. Für die
// Regeln zählt der Pfad im jeweiligen Arbeitsordner, sonst gälte dort jede Datei als Teil von .claude/.
/**
 * @param {HookInput} input
 * @param {string | undefined} filePath
 */
export function checkoutFile(input, filePath) {
  const file = relPath(input, filePath);
  const [worktree] = /^\.claude\/worktrees\/[^/]+\//.exec(file) ?? [''];
  return { root: join(projectDir(input), worktree), file: file.slice(worktree.length) };
}

// Umgebungsdateien liest und schreibt nur Sirat; erlaubt ist die Vorlage mit Namen ohne Werte.
/** @param {string | undefined} path */
export function isEnvFile(path) {
  // Windows unterscheidet Groß- und Kleinschreibung nicht: .ENV ist dieselbe Datei.
  const name = /** @type {string} */ (
    String(path || '')
      .split(/[\\/]/)
      .at(-1)
  ).toLowerCase();
  return /^\.env(?:\*|(?:\.[\w*-]+)+)?$/.test(name) && name !== '.env.example';
}
export const ENV_ONLY_SIRAT =
  '.env-Dateien enthalten Zugangsdaten und gehören Sirat; was ein Agent liest, geht an den KI-Anbieter. Namen stehen in .env.example, laden darf sie nur das Programm selbst (node --env-file).';

// Der Text, der durch Write/Edit/MultiEdit neu in die Datei kommt.
/** @param {HookInput} input */
export function newText(input) {
  const t = input.tool_input || {};
  if (typeof t.content === 'string') return t.content;
  if (Array.isArray(t.edits)) return t.edits.map((e) => e.new_string || '').join('\n');
  return t.new_string || '';
}

/** @param {HookInput} input */
export function isFullWrite(input) {
  return typeof (input.tool_input || {}).content === 'string';
}

// Blockiert den Werkzeugaufruf (PreToolUse) bzw. meldet an das Modell zurück (PostToolUse).
/**
 * @param {string} title
 * @param {string[]} findings
 * @returns {never}
 */
export function reject(title, findings) {
  const blocked = (lastInput.hook_event_name || 'PreToolUse') === 'PreToolUse';
  logEvent(lastInput, {
    event: blocked ? 'blocked' : 'warning',
    tool: lastInput.tool_name,
    title,
    findings: findings.map((f) => String(f).split('\n')[0].slice(0, 200)),
  });
  process.stderr.write(
    `flovu-Hook: ${title}\n` + findings.map((f) => `  - ${f}`).join('\n') + '\n',
  );
  process.exit(2);
}

// Echte Restaurantdaten liegen in der Pilot-Kopie (Ordner und Docker-Projekt `fluvo-pilot`,
// Datenbank `fluvo_pilot`) und in ihren Sicherungen (Ordner `fluvo-sicherung`, Dateien `*.dump`,
// `*.dump.partial`), siehe docs/entwicklung.md §9. Was ein Agent liest, geht an den KI-Anbieter —
// deshalb weder lesen noch schreiben noch löschen. Sirat arbeitet dort selbst im Terminal.
// Der Name des Sicherungsordners ist nicht fest; erkannt wird nur der empfohlene Name.
export const PILOT_NAME = /fluvo[-_]pilot/i;
export const BACKUP_DIR_NAME = /fluvo-sicherung/i;
// `.dump` als Dateiendung, nicht als Methode (`json.dump(`) oder Namensteil (`x.dump.ts`).
// Verschlüsselte Sicherungen tragen zusätzlich `.age` (ADR 0062).
export const DUMP_FILE = /\.dump(?:\.age)?(?:\.partial)?(?![\w(.-])/i;
export const PILOT_ONLY_SIRAT =
  'Echte Pilot-Daten (Pilot-Kopie, Sicherungen): Zugriff nur durch Sirat selbst im Terminal. Agenten lesen, schreiben und löschen dort nichts — was ein Agent liest, geht an den KI-Anbieter.';

// Pfade unter Windows ohne Rücksicht auf Groß/Klein und mit `/` wie `\`.
/** @param {string | undefined} path */
export function isPilotDataPath(path) {
  const p = String(path || '').replace(/\\/g, '/');
  return PILOT_NAME.test(p) || BACKUP_DIR_NAME.test(p) || DUMP_FILE.test(p);
}

// Läuft die Sitzung selbst in der Pilot-Kopie, ist jeder Zugriff einer auf echte Daten.
/** @param {HookInput} input */
export function sessionInPilotCopy(input) {
  return [input.cwd, projectDir(input)].some(
    (dir) => typeof dir === 'string' && PILOT_NAME.test(dir),
  );
}

/**
 * @param {string} startDir
 * @param {string} fileName
 * @param {string} stopDir
 */
export function findUp(startDir, fileName, stopDir) {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, fileName))) return dir;
    const parent = dirname(dir);
    if (parent === dir || dir === stopDir) return null;
    dir = parent;
  }
}

/** @type {[RegExp, string][]} */
export const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'privater Schlüssel'],
  [/\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/, 'Stripe-Schlüssel'],
  [/\bwhsec_[A-Za-z0-9]{16,}/, 'Stripe-Webhook-Geheimnis'],
  [/\b(live|test)_[A-Za-z0-9]{30,}\b/, 'Mollie-Schlüssel'],
  [/\bkey_[a-f0-9]{24,}\b/, 'Retell-Schlüssel'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, 'Anthropic-Schlüssel'],
  [/\bsk-[A-Za-z0-9]{32,}\b/, 'API-Schlüssel (sk-…)'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub-Token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS-Schlüssel'],
  [
    /postgres(?:ql)?:\/\/[^:\s/]+:[^@\s${}<>]{6,}@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/])/i,
    'Datenbank-URL mit Passwort',
  ],
  [
    /\b(?:api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*['"][A-Za-z0-9+/_\-]{24,}['"]/i,
    'fest eingetragenes Geheimnis',
  ],
];

/** @param {string} text */
export function findSecrets(text) {
  return SECRET_PATTERNS.filter(([re]) => re.test(text)).map(([, name]) => name);
}
